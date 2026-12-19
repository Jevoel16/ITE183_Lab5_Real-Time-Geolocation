'use strict';

// Browser side of the geocache game: the setup form, host lobby and board, the player's
// clue and code form, and the station circles on the map. app.js owns the socket and map
// and hands them over through GameUI.init. Logic that can be tested lives in game-core.js.
(() => {
    const {
        REQUEST, RADIUS_CHOICES, MAX_STATIONS, requestTransition, screenFor, normalizeCode, isValidCode,
        stationProblems, eventProblems, stationPayload, rankPlayers, formatElapsed,
    } = window.GameCore;
    const { distanceToCircle, formatDistance } = window.LiveCore;

    const $ = (id) => document.getElementById(id);
    const DEFAULT_RADIUS = 30;

    let ctx = null;
    let view = { role: 'none' };
    // Set while the host fills in a new event; never sent until Create
    let draft = null;
    let linkOpen = false;
    const requests = { create: { status: REQUEST.IDLE }, join: { status: REQUEST.IDLE }, found: { status: REQUEST.IDLE } };
    let layer = null;
    let lastClueKey = '';
    // Promise of the screen wake lock while it's held or being asked for
    let wakeLock = null;
    let clearedTimer = null;
    const CLEARED_SHOW_MS = 6000;

    function init(context) {
        ctx = context;
        layer = L.layerGroup().addTo(ctx.map);
        ctx.map.on('click', (e) => {
            if (draft) addStation(e.latlng.lat, e.latlng.lng);
        });

        $('join-form').addEventListener('submit', onJoin);
        $('join-code').addEventListener('input', () => setRequest('join', { type: 'edit' }));
        $('host-new').addEventListener('click', startSetup);
        $('setup-form').addEventListener('submit', onCreate);
        $('setup-cancel').addEventListener('click', () => {
            draft = null;
            setRequest('create', { type: 'edit' });
            render();
        });
        $('event-name').addEventListener('input', (e) => {
            draft.name = e.target.value;
            setRequest('create', { type: 'edit' });
        });
        $('add-here').addEventListener('click', () => {
            const fix = ctx.getFix();
            if (fix) addStation(fix.lat, fix.lng);
        });
        $('found-form').addEventListener('submit', onFound);
        // The browser drops the lock when the tab hides; ask again when it's back
        document.addEventListener('visibilitychange', () => keepAwake(screenFor(view) === 'player-playing'));
        $('found-code').addEventListener('input', () => setRequest('found', { type: 'edit' }));
        $('host-primary').addEventListener('click', () => hostButton('primary'));
        $('host-secondary').addEventListener('click', () => hostButton('secondary'));
        $('player-leave').addEventListener('click', () => ctx.send('game:leave', {}));
        render();
    }

    // ── Messages from the server ──

    function handle(type, data) {
        switch (type) {
            case 'game:state':
                view = data;
                if (view.role !== 'none') {
                    draft = null;
                    $('closed-note').textContent = '';
                }
                render();
                ctx.onView();
                break;
            // Comes just before the game:state that sends a player back to the start
            case 'game:closed':
                $('closed-note').textContent = data.message;
                break;
            case 'game:done':
                if (data.action === 'found') onCleared();
                if (requests[data.action]) setRequest(data.action, { type: 'done' });
                break;
            case 'game:error':
                if (requests[data.action]) setRequest(data.action, { type: 'fail', message: data.message });
                else showError(view.role === 'host' ? 'host-error' : 'player-error', data.message);
                break;
            default:
                break;
        }
    }

    // view still holds the clue just solved; the new game:state arrives right after
    function onCleared() {
        $('found-code').value = '';
        if ('vibrate' in navigator) navigator.vibrate(200);
        const clue = view.clue;
        // The last one switches to the "You found them all" screen instead
        if (!clue || clue.final) return;
        $('cleared').textContent = `Station ${clue.number} cleared. Here's the next hint.`;
        clearTimeout(clearedTimer);
        clearedTimer = setTimeout(() => {
            $('cleared').textContent = '';
        }, CLEARED_SHOW_MS);
    }

    // The socket dropped: nothing in flight will be answered
    function onLink(open) {
        linkOpen = open;
        if (!open) {
            for (const name of Object.keys(requests)) {
                setRequest(name, { type: 'fail', message: 'Lost the connection. Try again once it says Live.' });
            }
        }
        render();
    }

    function setRequest(name, event) {
        const before = requests[name];
        requests[name] = requestTransition(before, event);
        if (requests[name] !== before) renderRequests();
    }

    function showError(id, message) {
        $(id).textContent = message;
        $(id).hidden = !message;
    }

    // A field error: text tied to the field only while it shows
    function setFieldError(input, errorEl, message) {
        errorEl.textContent = message || '';
        errorEl.hidden = !message;
        input.setAttribute('aria-invalid', message ? 'true' : 'false');
        if (message) input.setAttribute('aria-describedby', errorEl.id);
        else input.removeAttribute('aria-describedby');
    }

    // ── Joining and finding ──

    function onJoin(e) {
        e.preventDefault();
        const input = $('join-code');
        const code = normalizeCode(input.value);
        if (!isValidCode(code)) {
            setFieldError(input, $('join-error'), 'Type the code the host gave you.');
            input.focus();
            return;
        }
        setFieldError(input, $('join-error'), '');
        setRequest('join', { type: 'send' });
        ctx.send('game:join', { code });
    }

    function onFound(e) {
        e.preventDefault();
        const input = $('found-code');
        const code = normalizeCode(input.value);
        if (!isValidCode(code)) {
            setFieldError(input, $('found-error'), 'Type the code written on the item.');
            input.focus();
            return;
        }
        if (!ctx.getFix()) {
            setFieldError(input, $('found-error'), 'Share your location first, so the station can check you\'re there.');
            return;
        }
        setFieldError(input, $('found-error'), '');
        setRequest('found', { type: 'send' });
        ctx.send('game:found', { code });
    }

    // ── Setting up an event ──

    function startSetup() {
        draft = { name: '', stations: [] };
        $('closed-note').textContent = '';
        $('event-name').value = '';
        $('station-list').replaceChildren();
        setFieldError($('event-name'), $('event-name-error'), '');
        render();
        $('event-name').focus();
    }

    function addStation(lat, lng) {
        if (draft.stations.length >= MAX_STATIONS) {
            showStationsError(`Use at most ${MAX_STATIONS} stations.`);
            return;
        }
        draft.stations.push({ lat, lng, radius: DEFAULT_RADIUS, hint: '', code: '' });
        showStationsError('');
        renderStationList();
        renderMap();
        const rows = $('station-list').children;
        rows[rows.length - 1].querySelector('textarea').focus();
    }

    function removeStation(index) {
        draft.stations.splice(index, 1);
        renderStationList();
        renderMap();
    }

    function showStationsError(message) {
        $('stations-error').textContent = message;
        $('stations-error').hidden = !message;
    }

    function renderStationList() {
        const template = $('station-template');
        const total = draft.stations.length;
        $('station-list').replaceChildren(...draft.stations.map((station, i) => {
            const item = template.content.cloneNode(true);
            const id = `st${i}`;
            item.querySelector('.station-name').textContent = i === total - 1 && total > 1 ? `Final station (${i + 1})` : `Station ${i + 1}`;
            const remove = item.querySelector('.remove');
            remove.setAttribute('aria-label', `Remove station ${i + 1}`);
            remove.addEventListener('click', () => removeStation(i));

            const hint = item.querySelector('.hint-input');
            const code = item.querySelector('.item-code');
            const radius = item.querySelector('.radius-input');
            hint.id = `${id}-hint`;
            code.id = `${id}-code`;
            radius.id = `${id}-radius`;
            item.querySelector('.hint-label').htmlFor = hint.id;
            item.querySelector('.code-label').htmlFor = code.id;
            item.querySelector('.radius-label').htmlFor = radius.id;
            item.querySelector('.hint-error').id = `${id}-hint-error`;
            item.querySelector('.code-error').id = `${id}-code-error`;

            hint.value = station.hint;
            code.value = station.code;
            for (const meters of RADIUS_CHOICES) radius.add(new Option(`${meters} m`, String(meters)));
            radius.value = String(station.radius);
            hint.addEventListener('input', () => { station.hint = hint.value; });
            code.addEventListener('input', () => { station.code = code.value; });
            radius.addEventListener('change', () => {
                station.radius = Number(radius.value);
                renderMap();
            });
            return item;
        }));
    }

    function onCreate(e) {
        e.preventDefault();
        const problems = eventProblems(draft);
        setFieldError($('event-name'), $('event-name-error'), problems.name);
        showStationsError(problems.stations || '');
        let firstBad = problems.name ? $('event-name') : null;
        if (!firstBad && problems.stations) firstBad = $('stations-error');

        const rows = $('station-list').children;
        draft.stations.forEach((station, i) => {
            const p = stationProblems(station);
            const hint = rows[i].querySelector('.hint-input');
            const code = rows[i].querySelector('.item-code');
            setFieldError(hint, rows[i].querySelector('.hint-error'), p.hint);
            setFieldError(code, rows[i].querySelector('.code-error'), p.code);
            if (!firstBad && p.hint) firstBad = hint;
            if (!firstBad && p.code) firstBad = code;
        });
        if (firstBad) {
            firstBad.focus();
            return;
        }
        setRequest('create', { type: 'send' });
        ctx.send('game:create', { name: draft.name.trim(), stations: draft.stations.map((s) => stationPayload(s)) });
    }

    // ── Host buttons: what they do depends on the event status ──

    function hostButton(which) {
        const status = view.event.status;
        const actions = {
            lobby: { primary: 'game:start', secondary: 'game:cancel' },
            running: { primary: 'game:end', secondary: null },
            finished: { primary: 'game:close', secondary: null },
        };
        const action = actions[status][which];
        if (!action) return;
        if (action === 'game:cancel' && !window.confirm('Cancel this event? Everyone in it goes back to the start.')) return;
        if (action === 'game:end' && !window.confirm('End the hunt for everyone now?')) return;
        showError('host-error', '');
        ctx.send(action, {});
    }

    // ── Rendering ──

    function showScreen(name) {
        for (const section of document.querySelectorAll('#game [data-screen]')) {
            section.hidden = section.dataset.screen !== name;
        }
    }

    function render() {
        if (!ctx) return;
        const screen = draft ? 'host-setup' : screenFor(view);
        switch (screen) {
            case 'start':
                showScreen('start');
                document.title = 'Geocache Hunt';
                break;
            case 'host-setup':
                showScreen('host-setup');
                $('add-here').disabled = !ctx.getFix();
                document.title = 'New event · Geocache Hunt';
                break;
            case 'host-lobby':
            case 'host-running':
            case 'host-finished':
                showScreen('host');
                renderHost();
                break;
            case 'player-requested':
            case 'player-approved':
            case 'player-declined':
            case 'player-playing':
            case 'player-finished':
            case 'player-over':
                showScreen('player');
                renderPlayer(screen);
                break;
            default:
                throw new Error(`Unknown game screen: ${screen}`);
        }
        renderRequests();
        renderMap();
        keepAwake(screen === 'player-playing');
    }

    // Phones stop sending GPS once the screen locks, which would fail every code check
    function keepAwake(on) {
        if (!('wakeLock' in navigator)) return;
        if (on && !wakeLock && document.visibilityState === 'visible') {
            const pending = navigator.wakeLock.request('screen').catch(() => null);
            wakeLock = pending;
            pending.then((lock) => {
                if (!lock) {
                    if (wakeLock === pending) wakeLock = null;
                    return;
                }
                lock.addEventListener('release', () => {
                    if (wakeLock === pending) wakeLock = null;
                });
            });
        } else if (!on && wakeLock) {
            wakeLock.then((lock) => lock?.release());
            wakeLock = null;
        }
    }

    function renderRequests() {
        const busy = (name) => requests[name].status === REQUEST.SENDING || !linkOpen;
        $('join-form').querySelector('button').disabled = busy('join');
        $('create').disabled = busy('create');
        $('found-submit').disabled = busy('found');
        $('found-submit').textContent = requests.found.status === REQUEST.SENDING ? 'Checking…' : 'I found it';
        showError('create-error', requests.create.status === REQUEST.FAILED ? requests.create.message : '');
        if (requests.join.status === REQUEST.FAILED) setFieldError($('join-code'), $('join-error'), requests.join.message);
        if (requests.found.status === REQUEST.FAILED) setFieldError($('found-code'), $('found-error'), requests.found.message);
    }

    function row(name, meta) {
        const item = $('row-template').content.cloneNode(true);
        item.querySelector('.row-name').textContent = name;
        item.querySelector('.row-meta').textContent = meta;
        return item;
    }

    function progress(player, total) {
        if (player.found === total) return formatElapsed(player.elapsedMs);
        return `${player.found} of ${total}`;
    }

    function boardRows(board, total, selfId) {
        return rankPlayers(board, total).map((p, i) => {
            const item = row(`${i + 1}. ${p.name}`, progress(p, total));
            if (p.id === selfId) item.querySelector('li').classList.add('is-me');
            return item;
        });
    }

    function renderHost() {
        const ev = view.event;
        document.title = `${ev.name} · Geocache Hunt`;
        $('host-title').textContent = ev.name;
        $('host-code').textContent = ev.code;
        $('host-code-row').hidden = ev.status === 'finished';

        const asking = ev.players.filter((p) => p.status === 'requested');
        const playing = ev.players.filter((p) => !['requested', 'declined', 'left'].includes(p.status));
        $('requests-block').hidden = ev.status === 'finished';
        $('requests').replaceChildren(...asking.map((p) => {
            const item = row(p.name, '');
            const actions = item.querySelector('.row-actions');
            for (const [label, event] of [['Let in', 'game:approve'], ['Decline', 'game:decline']]) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'quiet small';
                button.textContent = label;
                button.setAttribute('aria-label', `${label} ${p.name}`);
                button.addEventListener('click', () => ctx.send(event, { id: p.id }));
                actions.append(button);
            }
            return item;
        }));
        $('requests-count').textContent = asking.length ? `(${asking.length})` : '';
        $('requests-empty').hidden = asking.length > 0;

        if (ev.status === 'lobby') {
            $('host-board').replaceChildren(...playing.map((p) => row(p.name, 'Ready')));
        } else {
            $('host-board').replaceChildren(...boardRows(playing, ev.total));
        }
        $('players-count').textContent = playing.length ? `(${playing.length})` : '';
        $('host-board-empty').hidden = playing.length > 0;

        const primary = $('host-primary');
        const secondary = $('host-secondary');
        secondary.hidden = ev.status !== 'lobby';
        switch (ev.status) {
            case 'lobby':
                $('host-status').textContent = `${ev.total} stations. Let players in, then start the hunt.`;
                primary.textContent = 'Start the hunt';
                primary.disabled = playing.length === 0 || !linkOpen;
                secondary.textContent = 'Cancel event';
                break;
            case 'running':
                $('host-status').textContent = ev.winner ? `${ev.winner} found every item first.` : 'The hunt is on. Nobody has finished yet.';
                primary.textContent = 'End the hunt';
                primary.disabled = !linkOpen;
                break;
            case 'finished':
                $('host-status').textContent = ev.winner ? `Over. ${ev.winner} won.` : 'Over. Nobody found every item.';
                primary.textContent = 'Close event';
                primary.disabled = !linkOpen;
                break;
            default:
                throw new Error(`Unknown event status: ${ev.status}`);
        }
    }

    function renderPlayer(screen) {
        const ev = view.event;
        document.title = `${ev.name} · Geocache Hunt`;
        $('player-event').textContent = ev.name;
        const form = $('found-form');
        form.hidden = screen !== 'player-playing';
        $('player-board-block').hidden = !['player-playing', 'player-finished', 'player-over'].includes(screen);
        $('player-board').replaceChildren(...boardRows(view.board, ev.total, view.id));
        const leave = $('player-leave');
        leave.textContent = 'Leave event';

        switch (screen) {
            case 'player-requested':
                $('player-title').textContent = 'Waiting to be let in';
                $('player-status').textContent = `${ev.hostName} has your request.`;
                break;
            case 'player-approved':
                $('player-title').textContent = "You're in";
                $('player-status').textContent = `The hunt starts when ${ev.hostName} starts it. ${ev.total} stations.`;
                break;
            case 'player-declined':
                $('player-title').textContent = 'Not let in';
                $('player-status').textContent = `${ev.hostName} declined your request.`;
                leave.textContent = 'Back';
                break;
            case 'player-playing': {
                const clue = view.clue;
                $('player-title').textContent = clue.final ? 'Final station' : `Station ${clue.number} of ${ev.total}`;
                $('player-status').textContent = clueStatus(clue);
                $('clue-hint').textContent = clue.hint;
                break;
            }
            case 'player-finished':
                $('player-title').textContent = ev.winnerId === view.id ? 'You won' : 'You found them all';
                $('player-status').textContent = `All ${ev.total} items in ${formatElapsed(view.elapsedMs)}.`;
                break;
            case 'player-over':
                $('player-title').textContent = 'The hunt is over';
                $('player-status').textContent = ev.winner ? `${ev.winner} won.` : 'Nobody found every item.';
                break;
            default:
                throw new Error(`Unknown player screen: ${screen}`);
        }
    }

    // Draft stations, the host's real stations, or the player's current circle
    // Metres to the clue circle's edge, or null until the player shares a location
    function clueDistance(clue) {
        const fix = ctx.getFix();
        return fix ? distanceToCircle(fix, clue) : null;
    }

    function clueStatus(clue) {
        const away = clueDistance(clue);
        if (away === null) return 'The item is somewhere in the circle on the map. Share your location to see how far it is.';
        if (away === 0) return "You're inside the circle. The item is somewhere in it.";
        return `The circle is ${formatDistance(away)} away. The item is somewhere in it.`;
    }

    function clueLabel(clue) {
        const name = clue.final ? 'Final station' : `Station ${clue.number}`;
        const away = clueDistance(clue);
        if (away === null) return name;
        return `${name} · ${away === 0 ? "you're inside" : `${formatDistance(away)} away`}`;
    }

    function renderMap() {
        layer.clearLayers();
        let stations = [];
        if (draft) stations = draft.stations;
        else if (view.role === 'host') stations = view.event.stations;
        stations.forEach((s, i) => {
            const label = i === stations.length - 1 && stations.length > 1 ? `Final (${i + 1})` : String(i + 1);
            L.circle([s.lat, s.lng], { radius: s.radius, className: 'station-area', interactive: false }).addTo(layer);
            L.circleMarker([s.lat, s.lng], { radius: 7, className: 'station-pin', interactive: false })
                .bindTooltip(label, { permanent: true, direction: 'right', offset: [8, 0], className: 'name-tag' })
                .addTo(layer);
        });

        const clue = view.role === 'player' && view.clue;
        if (!clue) {
            lastClueKey = '';
            return;
        }
        const circle = L.circle([clue.lat, clue.lng], { radius: clue.radius, className: 'clue-area', interactive: false })
            .bindTooltip(clueLabel(clue), { permanent: true, direction: 'top', className: 'name-tag' })
            .addTo(layer);
        // Zoom to each new circle once, then leave the map to the player
        const key = `${clue.number}:${clue.lat}`;
        if (key !== lastClueKey) {
            lastClueKey = key;
            ctx.map.fitBounds(circle.getBounds(), { maxZoom: 18, padding: [40, 40] });
        }
    }

    window.GameUI = { init, handle, onLink, render, role: () => view.role };
})();

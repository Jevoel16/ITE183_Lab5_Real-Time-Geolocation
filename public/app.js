'use strict';

// Browser side of Geocache Hunt: sign-in screen, the Leaflet map, the live socket and location
// sharing. The game screens live in game.js; state machines and formatting in live-core.js.
(() => {
    const {
        SHARE, LINK, MAX_RETRIES, shareTransition, linkTransition, retryDelayMs,
        distanceMeters, formatDistance, formatAgo, formatCoords, signinMessage, fixFromPosition,
    } = window.LiveCore;

    const $ = (id) => document.getElementById(id);
    const SEND_EVERY_MS = 1000;
    const START_VIEW = { center: [12.88, 121.77], zoom: 6 };
    const PROVIDER_LABELS = { google: 'Continue with Google', github: 'Continue with GitHub' };
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

    let share = { status: SHARE.OFF };
    let link = { status: LINK.CONNECTING, attempt: 0 };
    let socket = null;
    let retryTimer = null;
    let watchId = null;
    let lastSentAt = 0;
    let sendTimer = null;
    // id -> {person, receivedAt, marker}
    const people = new Map();
    let map = null;
    let myMarker = null;
    let myCircle = null;
    let viewSet = false;

    // ── Boot ──

    async function boot() {
        const reason = new URLSearchParams(location.search).get('signin');
        if (reason) history.replaceState(null, '', '/');
        let me = null;
        let reachable = true;
        try {
            const res = await fetch('/api/me');
            if (res.ok) me = (await res.json()).user;
        } catch {
            reachable = false;
        }
        $('boot').hidden = true;
        if (me) startApp(me);
        else showSignin(reachable ? signinMessage(reason) : "Couldn't reach the server. Check that it's running, then reload.");
    }

    async function showSignin(message) {
        $('signin').hidden = false;
        document.title = 'Sign in · Geocache Hunt';
        if (message) {
            $('signin-error').textContent = message;
            $('signin-error').hidden = false;
        }
        let providers = [];
        try {
            providers = await (await fetch('/api/providers')).json();
        } catch {
            providers = [];
        }
        for (const name of providers) {
            if (!PROVIDER_LABELS[name]) continue;
            const a = document.createElement('a');
            a.href = `/login/${name}`;
            a.textContent = PROVIDER_LABELS[name];
            $('providers').append(a);
        }
        $('no-providers').hidden = providers.length > 0;
    }

    function startApp(me) {
        $('app').hidden = false;
        $('me-name').textContent = me.name;
        $('me-initial').textContent = me.name.slice(0, 1).toUpperCase();
        if (me.picture) {
            $('me-picture').src = me.picture;
            $('me-picture').hidden = false;
            $('me-initial').hidden = true;
        }

        map = L.map('map').setView(START_VIEW.center, START_VIEW.zoom);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map);

        $('share').addEventListener('click', onShareClick);
        $('logout').addEventListener('click', logout);
        $('reconnect').addEventListener('click', () => {
            setLink({ type: 'retry' });
            connect();
        });
        // Keeps the "updated 12 s ago" text current
        setInterval(renderPeople, 5000);

        window.GameUI.init({
            map,
            send,
            getFix: () => (share.status === SHARE.SHARING ? share.fix : null),
            onView: () => {
                renderShare();
                renderPeople();
            },
        });
        renderShare();
        renderLink();
        renderPeople();
        connect();
    }

    async function logout() {
        try {
            await fetch('/logout', { method: 'POST' });
        } finally {
            location.href = '/';
        }
    }

    // ── Live socket ──

    function connect() {
        clearTimeout(retryTimer);
        const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
        socket = new WebSocket(`${scheme}//${location.host}/live`);
        socket.addEventListener('message', onMessage);
        socket.addEventListener('close', onClose);
    }

    function send(event, data) {
        if (socket && socket.readyState === WebSocket.OPEN && link.status === LINK.OPEN) {
            socket.send(JSON.stringify({ t: event, d: data }));
        }
    }

    function onClose() {
        socket = null;
        for (const id of [...people.keys()]) removePerson(id);
        renderPeople();
        setLink({ type: 'dropped' });
    }

    function setLink(event) {
        const before = link;
        link = linkTransition(link, event);
        if (link === before) return;
        renderLink();
        window.GameUI.onLink(link.status === LINK.OPEN);
        if (link.status === LINK.RETRYING) {
            retryTimer = setTimeout(() => {
                setLink({ type: 'retry' });
                connect();
            }, retryDelayMs(link.attempt));
        }
        if (link.status === LINK.OFFLINE) checkStillSignedIn();
    }

    // The server closes the socket of an expired session, so check before blaming the network
    async function checkStillSignedIn() {
        try {
            const res = await fetch('/api/me');
            if (res.status === 401) location.href = '/?signin=expired';
        } catch {
            // Server unreachable: the Try again button covers it
        }
    }

    function onMessage(event) {
        let message;
        try {
            message = JSON.parse(event.data);
        } catch {
            return;
        }
        const data = message.d;
        switch (message.t) {
            case 'live:hello': {
                // The server's clock is its uptime, so ages are measured against its own "time"
                for (const person of data.people) upsertPerson(person, Date.now() - (data.time - person.at));
                setLink({ type: 'opened' });
                if (share.status === SHARE.SHARING) sendFix(share.fix, true);
                fitToPeopleOnce();
                break;
            }
            // Sent whenever who I may see changes, e.g. after joining or leaving an event
            case 'people:list':
                for (const id of [...people.keys()]) removePerson(id);
                for (const person of data.people) upsertPerson(person, Date.now() - (data.time - person.at));
                fitToPeopleOnce();
                break;
            case 'game:state':
            case 'game:closed':
            case 'game:done':
            case 'game:error':
                window.GameUI.handle(message.t, data);
                break;
            case 'person:moved':
                upsertPerson(data, Date.now());
                break;
            case 'person:left':
                removePerson(data.id);
                break;
            case 'live:error':
                showShareError(data.message);
                break;
            default:
                return;
        }
        renderPeople();
    }

    // ── People on the map ──

    function nameTag(text) {
        const span = document.createElement('span');
        span.textContent = text;
        return span;
    }

    function upsertPerson(person, receivedAt) {
        const entry = people.get(person.id);
        const latLng = [person.lat, person.lng];
        if (entry) {
            entry.marker.setLatLng(latLng);
            entry.person = person;
            entry.receivedAt = receivedAt;
            return;
        }
        const marker = L.circleMarker(latLng, { radius: 8, className: 'pin pin-other' })
            .bindTooltip(nameTag(person.name), { permanent: true, direction: 'top', offset: [0, -10], className: 'name-tag' })
            .addTo(map);
        people.set(person.id, { person, receivedAt, marker });
    }

    function removePerson(id) {
        const entry = people.get(id);
        if (!entry) return;
        entry.marker.remove();
        people.delete(id);
    }

    function fitToPeopleOnce() {
        if (viewSet || people.size === 0) return;
        viewSet = true;
        const bounds = L.latLngBounds([...people.values()].map((e) => [e.person.lat, e.person.lng]));
        map.fitBounds(bounds, { maxZoom: 16, padding: [40, 40] });
    }

    function flyTo(latLng) {
        const zoom = Math.max(map.getZoom(), 16);
        if (reducedMotion.matches) map.setView(latLng, zoom);
        else map.flyTo(latLng, zoom, { duration: 0.8 });
    }

    function renderPeople() {
        const mine = share.status === SHARE.SHARING ? share.fix : null;
        const entries = [...people.values()];
        if (mine) entries.sort((a, b) => distanceMeters(mine, a.person) - distanceMeters(mine, b.person));
        else entries.sort((a, b) => a.person.name.localeCompare(b.person.name));

        const list = $('people');
        const template = $('person-template');
        list.replaceChildren(...entries.map(({ person, receivedAt }) => {
            const item = template.content.cloneNode(true);
            const button = item.querySelector('button');
            item.querySelector('.person-name').textContent = person.name;
            item.querySelector('.person-distance').textContent = mine ? formatDistance(distanceMeters(mine, person)) : '';
            item.querySelector('.person-meta').textContent =
                `${formatCoords(person.lat, person.lng)} · ±${Math.round(person.accuracy)} m · ${formatAgo(Date.now() - receivedAt)}`;
            button.setAttribute('aria-label', `Show ${person.name} on the map`);
            button.addEventListener('click', () => flyTo([person.lat, person.lng]));
            return item;
        }));
        $('people-count').textContent = entries.length ? `(${entries.length})` : '';
        $('people-empty').hidden = entries.length > 0;
        $('people-empty').textContent = window.GameUI.role() === 'none'
            ? 'Join or host an event to see the people in it here.'
            : 'Nobody else in your event is sharing yet.';
    }

    // ── Sharing my location ──

    function setShare(event) {
        const before = share;
        share = shareTransition(share, event);
        if (share === before) return;
        renderShare();
        renderPeople();
        window.GameUI.render();
    }

    function onShareClick() {
        if (share.status === SHARE.LOCATING || share.status === SHARE.SHARING) endSharing({ type: 'stop' });
        else startSharing();
    }

    function startSharing() {
        setShare({ type: 'start' });
        if (!('geolocation' in navigator)) {
            setShare({ type: 'fail', message: "This browser can't share its location." });
            return;
        }
        watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, {
            enableHighAccuracy: true,
            maximumAge: 5000,
        });
    }

    function onPosition(position) {
        const fix = fixFromPosition(position);
        if (!fix) return;
        setShare({ type: 'fix', fix });
        drawMe(fix);
        sendFix(fix, false);
    }

    function onPositionError(error) {
        if (error.code === error.PERMISSION_DENIED) {
            endSharing({ type: 'deny' });
        } else if (error.code === error.POSITION_UNAVAILABLE) {
            endSharing({ type: 'fail', message: "Your device couldn't find where it is. Check that location is turned on, then try again." });
        } else {
            endSharing({ type: 'fail', message: 'Finding your location took too long. Try again.' });
        }
    }

    // Stop, deny and fail all end the watch and take my pin off everyone's map
    function endSharing(event) {
        if (watchId !== null) navigator.geolocation.clearWatch(watchId);
        watchId = null;
        clearTimeout(sendTimer);
        sendTimer = null;
        send('location:stop', {});
        if (myMarker) myMarker.remove();
        if (myCircle) myCircle.remove();
        myMarker = null;
        myCircle = null;
        setShare(event);
    }

    // At most one update a second; the newest fix always goes out
    function sendFix(fix, now) {
        const wait = SEND_EVERY_MS - (Date.now() - lastSentAt);
        if (now || wait <= 0) {
            clearTimeout(sendTimer);
            sendTimer = null;
            lastSentAt = Date.now();
            send('location:update', fix);
        } else if (!sendTimer) {
            sendTimer = setTimeout(() => {
                sendTimer = null;
                if (share.status === SHARE.SHARING) sendFix(share.fix, true);
            }, wait);
        }
    }

    function drawMe(fix) {
        const latLng = [fix.lat, fix.lng];
        if (!myMarker) {
            myCircle = L.circle(latLng, { radius: fix.accuracy, className: 'accuracy' }).addTo(map);
            myMarker = L.circleMarker(latLng, { radius: 9, className: 'pin pin-me' })
                .bindTooltip(nameTag('You'), { permanent: true, direction: 'top', offset: [0, -10], className: 'name-tag' })
                .addTo(map);
            viewSet = true;
            map.setView(latLng, 16);
        } else {
            myMarker.setLatLng(latLng);
            myCircle.setLatLng(latLng).setRadius(fix.accuracy);
        }
    }

    function showShareError(text) {
        const status = $('share-status');
        status.textContent = text;
        status.classList.add('is-error');
    }

    function renderShare() {
        const button = $('share');
        const status = $('share-status');
        const coords = $('my-coords');
        status.classList.remove('is-error');
        button.classList.toggle('is-on', share.status === SHARE.LOCATING || share.status === SHARE.SHARING);
        coords.hidden = true;
        switch (share.status) {
            case SHARE.OFF:
                button.textContent = 'Share my location';
                status.textContent = window.GameUI.role() === 'none'
                    ? "You're not sharing. Nobody can see you on the map."
                    : "You're not sharing, so nobody in your event can see you.";
                break;
            case SHARE.LOCATING:
                button.textContent = 'Cancel';
                status.textContent = 'Finding you…';
                break;
            case SHARE.SHARING:
                button.textContent = 'Stop sharing';
                status.textContent = window.GameUI.role() === 'none'
                    ? "Nobody sees you until you're in an event."
                    : 'The people in your event can see you.';
                coords.textContent = `${formatCoords(share.fix.lat, share.fix.lng)} · ±${Math.round(share.fix.accuracy)} m`;
                coords.hidden = false;
                break;
            case SHARE.BLOCKED:
                button.textContent = 'Share my location';
                showShareError('Location is blocked for this site. Allow it from the icon in the address bar, then try again.');
                break;
            case SHARE.FAILED:
                button.textContent = 'Try again';
                showShareError(share.message);
                break;
            default:
                throw new Error(`Unknown share state: ${share.status}`);
        }
    }

    function renderLink() {
        const box = $('link');
        const text = $('link-text');
        box.classList.toggle('is-down', link.status === LINK.RETRYING || link.status === LINK.OFFLINE);
        $('reconnect').hidden = link.status !== LINK.OFFLINE;
        switch (link.status) {
            case LINK.CONNECTING:
                text.textContent = 'Connecting…';
                break;
            case LINK.OPEN:
                text.textContent = 'Live.';
                break;
            case LINK.RETRYING:
                text.textContent = `Connection lost. Retrying (${link.attempt} of ${MAX_RETRIES})…`;
                break;
            case LINK.OFFLINE:
                text.textContent = "Can't reach the server.";
                break;
            default:
                throw new Error(`Unknown link state: ${link.status}`);
        }
    }

    boot();
})();

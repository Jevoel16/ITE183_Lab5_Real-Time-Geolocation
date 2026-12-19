// Pure logic for the geocache game in the browser: the request state machine, the setup
// form checks, the offset hint circle and the leaderboard. No DOM, so Node can test it.
//
// Socket messages (server/game.bzg):
//   client -> server  game:create {name, stations[]}  game:join {code}  game:approve {id}
//                     game:decline {id}  game:start  game:end  game:cancel  game:close
//                     game:leave  game:found {code}
//   server -> client  game:state view  game:done {action}  game:error {action, message}
//                     people:list {people[], time}
'use strict';

(function (root) {
    const MIN_STATIONS = 2;
    const MAX_STATIONS = 10;
    const RADIUS_CHOICES = Object.freeze([15, 30, 50, 100]);
    const MAX_NAME = 60;
    const MAX_HINT = 280;
    const METERS_PER_DEG = 111320;

    // One request to the server at a time per form: create, join or found
    const REQUEST = Object.freeze({
        IDLE: 'idle',
        SENDING: 'sending',
        FAILED: 'failed',
    });

    const REQUEST_TABLE = Object.freeze({
        idle: { send: REQUEST.SENDING },
        sending: { done: REQUEST.IDLE, fail: REQUEST.FAILED },
        failed: { send: REQUEST.SENDING, edit: REQUEST.IDLE },
    });

    // event: {type: 'send'|'done'|'fail'|'edit', message?}
    function requestTransition(state, event) {
        const next = REQUEST_TABLE[state.status][event.type];
        if (!next) return state;
        if (next === REQUEST.FAILED) return { status: next, message: event.message };
        return { status: next };
    }

    // What the panel shows, from the server's game:state view
    function screenFor(view) {
        switch (view.role) {
            case 'none':
                return 'start';
            case 'host':
                return `host-${view.event.status}`;
            case 'player':
                if (view.event.status === 'finished' && view.status !== 'declined') return 'player-over';
                return `player-${view.status}`;
            default:
                throw new Error(`Unknown game role: ${view.role}`);
        }
    }

    // Item and join codes: what people type, uppercased with spaces and dashes dropped
    function normalizeCode(text) {
        return String(text).toUpperCase().replace(/[\s-]/g, '');
    }

    function isValidCode(code) {
        return /^[A-Z0-9]{3,12}$/.test(code);
    }

    // {field: message} for each problem in one station draft
    function stationProblems(station) {
        const problems = {};
        const hint = station.hint.trim();
        if (!hint) problems.hint = 'Write a hint for the item.';
        else if (hint.length > MAX_HINT) problems.hint = `Keep the hint under ${MAX_HINT} characters.`;
        if (!isValidCode(normalizeCode(station.code))) problems.code = 'Use 3 to 12 letters or digits.';
        return problems;
    }

    function eventProblems(draft) {
        const problems = {};
        const name = draft.name.trim();
        if (!name) problems.name = 'Give the event a name.';
        else if (name.length > MAX_NAME) problems.name = `Keep the name under ${MAX_NAME} characters.`;
        if (draft.stations.length < MIN_STATIONS) problems.stations = `Place at least ${MIN_STATIONS} stations on the map.`;
        if (draft.stations.length > MAX_STATIONS) problems.stations = `Use at most ${MAX_STATIONS} stations.`;
        return problems;
    }

    // Centre of the circle players see: up to half the radius away from the real spot,
    // so the circle still holds the item but its middle doesn't give it away.
    function hintCenter(station, random = Math.random) {
        const distance = (station.radius / 2) * Math.sqrt(random());
        const angle = 2 * Math.PI * random();
        const dLat = (distance * Math.cos(angle)) / METERS_PER_DEG;
        const dLng = (distance * Math.sin(angle)) / (METERS_PER_DEG * Math.cos((station.lat * Math.PI) / 180));
        return { lat: station.lat + dLat, lng: station.lng + dLng };
    }

    // The station as the server wants it
    function stationPayload(station, random = Math.random) {
        const center = hintCenter(station, random);
        return {
            lat: station.lat, lng: station.lng, radius: station.radius,
            hint: station.hint.trim(), code: normalizeCode(station.code),
            hintLat: center.lat, hintLng: center.lng,
        };
    }

    // Finished players by time, then the rest by stations found, then by name
    function rankPlayers(board, total) {
        return [...board].sort((a, b) => {
            const aDone = a.found === total;
            const bDone = b.found === total;
            if (aDone !== bDone) return aDone ? -1 : 1;
            if (aDone) return a.elapsedMs - b.elapsedMs;
            if (a.found !== b.found) return b.found - a.found;
            if (a.lastFoundAt !== b.lastFoundAt) return a.lastFoundAt - b.lastFoundAt;
            return a.name.localeCompare(b.name);
        });
    }

    // 4:05 or 1:02:09
    function formatElapsed(ms) {
        const total = Math.max(0, Math.floor(ms / 1000));
        const h = Math.floor(total / 3600);
        const m = Math.floor((total % 3600) / 60);
        const s = String(total % 60).padStart(2, '0');
        return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
    }

    const api = {
        MIN_STATIONS, MAX_STATIONS, RADIUS_CHOICES, MAX_NAME, MAX_HINT,
        REQUEST, requestTransition, screenFor, normalizeCode, isValidCode,
        stationProblems, eventProblems, hintCenter, stationPayload, rankPlayers, formatElapsed,
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.GameCore = api;
})(typeof window !== 'undefined' ? window : globalThis);

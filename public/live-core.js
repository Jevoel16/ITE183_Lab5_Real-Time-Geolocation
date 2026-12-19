// Pure logic for the browser: the two state machines, distances and display text.
// No DOM here, so test/live-core.test.js can run it under Node.
//
// Socket messages are JSON {t: event, d: payload} (server/live.bzg):
//   client -> server  location:update {lat, lng, accuracy}   location:stop {}
//   server -> client  live:hello {selfId, people[], time}   person:moved person
//                     person:left {id}                       live:error {message}
'use strict';

(function (root) {
    // Sharing my location. Data lives only in the state that has it.
    const SHARE = Object.freeze({
        OFF: 'off',
        LOCATING: 'locating',
        SHARING: 'sharing',
        BLOCKED: 'blocked',
        FAILED: 'failed',
    });

    const SHARE_TABLE = Object.freeze({
        off: { start: SHARE.LOCATING },
        locating: { fix: SHARE.SHARING, stop: SHARE.OFF, deny: SHARE.BLOCKED, fail: SHARE.FAILED },
        sharing: { fix: SHARE.SHARING, stop: SHARE.OFF, deny: SHARE.BLOCKED, fail: SHARE.FAILED },
        blocked: { start: SHARE.LOCATING },
        failed: { start: SHARE.LOCATING },
    });

    // event: {type: 'start'|'fix'|'stop'|'deny'|'fail', fix?, message?}
    // Returns the next state, or the same object when the event isn't allowed.
    function shareTransition(state, event) {
        const next = SHARE_TABLE[state.status][event.type];
        if (!next) return state;
        if (next === SHARE.SHARING) return { status: next, fix: event.fix };
        if (next === SHARE.FAILED) return { status: next, message: event.message };
        return { status: next };
    }

    // The live socket. Gives up after MAX_RETRIES drops in a row.
    const LINK = Object.freeze({
        CONNECTING: 'connecting',
        OPEN: 'open',
        RETRYING: 'retrying',
        OFFLINE: 'offline',
    });
    const MAX_RETRIES = 5;

    const LINK_TABLE = Object.freeze({
        connecting: { opened: LINK.OPEN, dropped: LINK.RETRYING },
        open: { dropped: LINK.RETRYING },
        retrying: { retry: LINK.CONNECTING },
        offline: { retry: LINK.CONNECTING },
    });

    // event: {type: 'opened'|'dropped'|'retry'}
    // attempt counts drops since the socket was last open
    function linkTransition(state, event) {
        const next = LINK_TABLE[state.status][event.type];
        if (!next) return state;
        if (next === LINK.OPEN) return { status: next };
        if (next === LINK.CONNECTING) return { status: next, attempt: state.attempt || 0 };
        const attempt = (state.attempt || 0) + 1;
        if (attempt > MAX_RETRIES) return { status: LINK.OFFLINE };
        return { status: next, attempt };
    }

    // Seconds to wait before retry number n: 1, 2, 4, 8, 16
    function retryDelayMs(attempt) {
        return 1000 * 2 ** (attempt - 1);
    }

    const EARTH_RADIUS_M = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;

    // Great-circle (haversine) distance in metres
    function distanceMeters(a, b) {
        const dLat = toRad(b.lat - a.lat);
        const dLng = toRad(b.lng - a.lng);
        const h = Math.sin(dLat / 2) ** 2 +
            Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
        return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
    }

    // Metres from a point to the edge of a {lat, lng, radius} circle, 0 when inside it
    function distanceToCircle(point, circle) {
        return Math.max(0, distanceMeters(point, circle) - circle.radius);
    }

    function formatDistance(meters) {
        if (meters < 1000) return `${Math.round(meters)} m`;
        if (meters < 100000) return `${(meters / 1000).toFixed(1)} km`;
        return `${Math.round(meters / 1000)} km`;
    }

    function formatAgo(ms) {
        const s = Math.max(0, Math.floor(ms / 1000));
        if (s < 5) return 'just now';
        if (s < 60) return `${s} s ago`;
        if (s < 3600) return `${Math.floor(s / 60)} min ago`;
        return `${Math.floor(s / 3600)} h ago`;
    }

    function formatCoords(lat, lng) {
        const ns = lat >= 0 ? 'N' : 'S';
        const ew = lng >= 0 ? 'E' : 'W';
        return `${Math.abs(lat).toFixed(5)}° ${ns}, ${Math.abs(lng).toFixed(5)}° ${ew}`;
    }

    // The ?signin=<reason> the server redirects to when sign-in fails
    const SIGNIN_MESSAGES = Object.freeze({
        unavailable: "That sign-in option isn't set up on this server.",
        expired: 'The sign-in took too long. Try again.',
        denied: 'Sign-in was cancelled.',
        failed: "Couldn't sign you in. Try again in a moment.",
    });

    function signinMessage(reason) {
        return Object.hasOwn(SIGNIN_MESSAGES, reason) ? SIGNIN_MESSAGES[reason] : '';
    }

    // Keeps only finite, in-range numbers from a browser GeolocationPosition
    function fixFromPosition(position) {
        const { latitude, longitude, accuracy } = position.coords;
        if (![latitude, longitude, accuracy].every(Number.isFinite)) return null;
        if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy < 0) return null;
        return { lat: latitude, lng: longitude, accuracy: Math.min(accuracy, 100000) };
    }

    const api = {
        SHARE, shareTransition, LINK, MAX_RETRIES, linkTransition, retryDelayMs,
        distanceMeters, distanceToCircle, formatDistance, formatAgo, formatCoords, signinMessage, fixFromPosition,
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.LiveCore = api;
})(typeof window !== 'undefined' ? window : globalThis);

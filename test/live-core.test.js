'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../public/live-core');

const { SHARE, LINK, shareTransition, linkTransition } = core;
const fix = { lat: 8.2280, lng: 124.2452, accuracy: 12 };

test('sharing: every allowed transition', () => {
    const off = { status: SHARE.OFF };
    const locating = shareTransition(off, { type: 'start' });
    assert.deepEqual(locating, { status: SHARE.LOCATING });
    const sharing = shareTransition(locating, { type: 'fix', fix });
    assert.deepEqual(sharing, { status: SHARE.SHARING, fix });
    const moved = { ...fix, lat: 8.3 };
    assert.deepEqual(shareTransition(sharing, { type: 'fix', fix: moved }), { status: SHARE.SHARING, fix: moved });
    assert.deepEqual(shareTransition(sharing, { type: 'stop' }), off);
    assert.deepEqual(shareTransition(locating, { type: 'stop' }), off);
    assert.deepEqual(shareTransition(locating, { type: 'deny' }), { status: SHARE.BLOCKED });
    assert.deepEqual(shareTransition(sharing, { type: 'deny' }), { status: SHARE.BLOCKED });
    const failed = shareTransition(sharing, { type: 'fail', message: 'No GPS' });
    assert.deepEqual(failed, { status: SHARE.FAILED, message: 'No GPS' });
    assert.deepEqual(shareTransition(locating, { type: 'fail', message: 'x' }).status, SHARE.FAILED);
    assert.deepEqual(shareTransition(failed, { type: 'start' }), { status: SHARE.LOCATING });
    assert.deepEqual(shareTransition({ status: SHARE.BLOCKED }, { type: 'start' }), { status: SHARE.LOCATING });
});

test('sharing: rejected transitions keep the same state', () => {
    const off = { status: SHARE.OFF };
    assert.equal(shareTransition(off, { type: 'fix', fix }), off);
    assert.equal(shareTransition(off, { type: 'stop' }), off);
    const sharing = { status: SHARE.SHARING, fix };
    assert.equal(shareTransition(sharing, { type: 'start' }), sharing);
});

test('link: open, drop, retry and give up', () => {
    let s = { status: LINK.CONNECTING, attempt: 0 };
    s = linkTransition(s, { type: 'opened' });
    assert.deepEqual(s, { status: LINK.OPEN });
    s = linkTransition(s, { type: 'dropped' });
    assert.deepEqual(s, { status: LINK.RETRYING, attempt: 1 });
    s = linkTransition(s, { type: 'retry' });
    assert.deepEqual(s, { status: LINK.CONNECTING, attempt: 1 });
    for (let i = 2; i <= core.MAX_RETRIES; i++) {
        s = linkTransition(linkTransition(s, { type: 'dropped' }), { type: 'retry' });
        assert.deepEqual(s, { status: LINK.CONNECTING, attempt: i });
    }
    s = linkTransition(s, { type: 'dropped' });
    assert.deepEqual(s, { status: LINK.OFFLINE });
    s = linkTransition(s, { type: 'retry' });
    assert.deepEqual(s, { status: LINK.CONNECTING, attempt: 0 });
    assert.deepEqual(linkTransition(s, { type: 'opened' }), { status: LINK.OPEN });
});

test('link: an open socket resets the attempt count', () => {
    let s = { status: LINK.CONNECTING, attempt: 4 };
    s = linkTransition(s, { type: 'opened' });
    assert.deepEqual(linkTransition(s, { type: 'dropped' }), { status: LINK.RETRYING, attempt: 1 });
});

test('link: rejected transitions keep the same state', () => {
    const open = { status: LINK.OPEN };
    assert.equal(linkTransition(open, { type: 'retry' }), open);
    const offline = { status: LINK.OFFLINE };
    assert.equal(linkTransition(offline, { type: 'opened' }), offline);
});

test('retry delays double from one second', () => {
    assert.deepEqual([1, 2, 3, 4, 5].map(core.retryDelayMs), [1000, 2000, 4000, 8000, 16000]);
});

test('distanceMeters matches known distances', () => {
    assert.equal(core.distanceMeters(fix, fix), 0);
    // One degree of latitude is about 111.2 km
    const d = core.distanceMeters({ lat: 0, lng: 0 }, { lat: 1, lng: 0 });
    assert.ok(Math.abs(d - 111195) < 10, `got ${d}`);
    // Iligan to Manila, about 790 km
    const far = core.distanceMeters(fix, { lat: 14.5995, lng: 120.9842 });
    assert.ok(far > 770000 && far < 810000, `got ${far}`);
});

test('distanceToCircle measures to the edge and is 0 inside', () => {
    const circle = { lat: 8.2280, lng: 124.2452, radius: 30 };
    assert.equal(core.distanceToCircle({ lat: 8.2280, lng: 124.2452 }, circle), 0);
    assert.equal(core.distanceToCircle({ lat: 8.22815, lng: 124.2452 }, circle), 0);
    const away = core.distanceToCircle({ lat: 8.2290, lng: 124.2452 }, circle);
    assert.ok(away > 80 && away < 82, `expected about 81 m, got ${away}`);
});

test('formatDistance', () => {
    assert.equal(core.formatDistance(42.4), '42 m');
    assert.equal(core.formatDistance(2449), '2.4 km');
    assert.equal(core.formatDistance(791000), '791 km');
});

test('formatAgo', () => {
    assert.equal(core.formatAgo(-20), 'just now');
    assert.equal(core.formatAgo(4999), 'just now');
    assert.equal(core.formatAgo(12000), '12 s ago');
    assert.equal(core.formatAgo(185000), '3 min ago');
    assert.equal(core.formatAgo(7200000), '2 h ago');
});

test('formatCoords uses hemispheres', () => {
    assert.equal(core.formatCoords(8.228, 124.2452), '8.22800° N, 124.24520° E');
    assert.equal(core.formatCoords(-33.8688, -151.2093), '33.86880° S, 151.20930° W');
});

test('signinMessage knows the server reasons only', () => {
    assert.match(core.signinMessage('expired'), /took too long/);
    assert.equal(core.signinMessage('toString'), '');
    assert.equal(core.signinMessage(null), '');
});

test('fixFromPosition keeps valid numbers and caps accuracy', () => {
    const pos = (latitude, longitude, accuracy) => ({ coords: { latitude, longitude, accuracy } });
    assert.deepEqual(core.fixFromPosition(pos(8.228, 124.2452, 12)), { lat: 8.228, lng: 124.2452, accuracy: 12 });
    assert.equal(core.fixFromPosition(pos(91, 0, 5)), null);
    assert.equal(core.fixFromPosition(pos(NaN, 0, 5)), null);
    assert.equal(core.fixFromPosition(pos(0, 0, 500000)).accuracy, 100000);
});

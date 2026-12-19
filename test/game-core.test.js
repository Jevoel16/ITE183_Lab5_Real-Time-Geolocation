'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const game = require('../public/game-core');
const { distanceMeters } = require('../public/live-core');

const { REQUEST, requestTransition } = game;

test('request: every allowed transition', () => {
    const idle = { status: REQUEST.IDLE };
    const sending = requestTransition(idle, { type: 'send' });
    assert.deepEqual(sending, { status: REQUEST.SENDING });
    assert.deepEqual(requestTransition(sending, { type: 'done' }), idle);
    const failed = requestTransition(sending, { type: 'fail', message: 'Wrong code' });
    assert.deepEqual(failed, { status: REQUEST.FAILED, message: 'Wrong code' });
    assert.deepEqual(requestTransition(failed, { type: 'send' }), sending);
    assert.deepEqual(requestTransition(failed, { type: 'edit' }), idle);
});

test('request: rejected transitions keep the same state', () => {
    const idle = { status: REQUEST.IDLE };
    assert.equal(requestTransition(idle, { type: 'done' }), idle);
    const sending = { status: REQUEST.SENDING };
    assert.equal(requestTransition(sending, { type: 'send' }), sending);
    assert.equal(requestTransition(sending, { type: 'edit' }), sending);
});

test('screenFor covers every role and status', () => {
    assert.equal(game.screenFor({ role: 'none' }), 'start');
    assert.equal(game.screenFor({ role: 'host', event: { status: 'lobby' } }), 'host-lobby');
    assert.equal(game.screenFor({ role: 'host', event: { status: 'running' } }), 'host-running');
    for (const status of ['requested', 'approved', 'playing', 'finished', 'declined']) {
        assert.equal(game.screenFor({ role: 'player', status, event: { status: 'running' } }), `player-${status}`);
    }
    assert.equal(game.screenFor({ role: 'player', status: 'playing', event: { status: 'finished' } }), 'player-over');
    assert.equal(game.screenFor({ role: 'player', status: 'declined', event: { status: 'finished' } }), 'player-declined');
    assert.throws(() => game.screenFor({ role: 'judge' }));
});

test('codes are uppercased and checked', () => {
    assert.equal(game.normalizeCode(' k7-q2 '), 'K7Q2');
    assert.ok(game.isValidCode('K7Q2'));
    assert.ok(!game.isValidCode('K7'));
    assert.ok(!game.isValidCode('K7Q2!'));
    assert.ok(!game.isValidCode('ABCDEFGHIJKLM'));
});

test('station and event drafts report each problem', () => {
    assert.deepEqual(game.stationProblems({ hint: 'Under the bench', code: 'bench1' }), {});
    const bad = game.stationProblems({ hint: '  ', code: 'x' });
    assert.ok(bad.hint && bad.code);
    assert.ok(game.stationProblems({ hint: 'a'.repeat(281), code: 'ABC' }).hint);
    assert.deepEqual(game.eventProblems({ name: 'Hunt', stations: [{}, {}] }), {});
    const noStations = game.eventProblems({ name: '', stations: [{}] });
    assert.ok(noStations.name && noStations.stations);
});

test('hint circle centre stays within half the radius', () => {
    const station = { lat: 8.228, lng: 124.2452, radius: 50 };
    for (const r of [0, 0.25, 0.5, 0.999]) {
        const center = game.hintCenter(station, () => r);
        assert.ok(distanceMeters(station, center) <= 25.01);
    }
    const edge = game.hintCenter(station, () => 0.999);
    assert.ok(distanceMeters(station, edge) > 20);
});

test('stationPayload trims and uppercases', () => {
    const payload = game.stationPayload({ lat: 1, lng: 2, radius: 30, hint: ' Bench ', code: 'ab-12' }, () => 0);
    assert.deepEqual(payload, { lat: 1, lng: 2, radius: 30, hint: 'Bench', code: 'AB12', hintLat: 1, hintLng: 2 });
});

test('rankPlayers puts finishers first by time', () => {
    const board = [
        { name: 'Cara', found: 1, elapsedMs: 0 },
        { name: 'Ben', found: 3, elapsedMs: 900000 },
        { name: 'Ana', found: 3, elapsedMs: 600000 },
        { name: 'Dan', found: 2, elapsedMs: 0 },
        { name: 'Abe', found: 1, elapsedMs: 0 },
    ];
    assert.deepEqual(game.rankPlayers(board, 3).map((p) => p.name), ['Ana', 'Ben', 'Dan', 'Abe', 'Cara']);
});

test('rankPlayers breaks a tie on the same station by who got there first', () => {
    const board = [
        { name: 'Ana', found: 2, elapsedMs: 0, lastFoundAt: 90000 },
        { name: 'Ben', found: 2, elapsedMs: 0, lastFoundAt: 60000 },
        { name: 'Cara', found: 0, elapsedMs: 0, lastFoundAt: 0 },
        { name: 'Abe', found: 0, elapsedMs: 0, lastFoundAt: 0 },
    ];
    assert.deepEqual(game.rankPlayers(board, 3).map((p) => p.name), ['Ben', 'Ana', 'Abe', 'Cara']);
});

test('formatElapsed', () => {
    assert.equal(game.formatElapsed(0), '0:00');
    assert.equal(game.formatElapsed(245000), '4:05');
    assert.equal(game.formatElapsed(3729000), '1:02:09');
});

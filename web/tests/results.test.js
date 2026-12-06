const test = require('node:test');
const assert = require('node:assert/strict');
const { validateResult } = require('../backend/results.js');

function sample() {
  return { raceId: '12345678-1234-4234-8234-123456789abc', trackId: 'lab-loop-v1', rulesVersion: 2,
    winner: 1, elapsedTime: 93, players: [
      { id: 1, name: 'Player 1', completedLaps: 3, finishTime: 63, bestLapTime: 20, lapTimes: [21, 22, 20] },
      { id: 2, name: 'Player 2', completedLaps: 2, finishTime: null, bestLapTime: 24, lapTimes: [24, 25] },
    ] };
}

function bothFinished() {
  const r = sample();
  r.elapsedTime = 74;
  Object.assign(r.players[1], { completedLaps: 3, finishTime: 74, lapTimes: [24, 25, 25] });
  return r;
}

test('valid result normalizes names and IDs, including an unfinished player', () => {
  const result = sample();
  result.raceId = result.raceId.toUpperCase();
  result.players[0].name = ' Alice ';
  result.untrustedExtra = true;
  const value = validateResult(result);
  assert.equal(value.players[0].name, 'Alice');
  assert.equal(value.raceId, sample().raceId);
  assert.equal(value.players[1].finishTime, null);
  assert.equal(value.untrustedExtra, undefined);
});

test('version 1 ends at the winner and leaves the other player unfinished', () => {
  const result = { ...sample(), rulesVersion: 1, elapsedTime: 63 };
  assert.deepEqual(validateResult(result), result);
  assert.throws(() => validateResult({ ...result, elapsedTime: 93 }), /Invalid race result/);
  assert.throws(() => validateResult({ ...bothFinished(), rulesVersion: 1 }), /Invalid race result/);
});

for (const [name, change] of [
  ['bad race id', (r) => { r.raceId = 'not-a-uuid'; }],
  ['other track', (r) => { r.trackId = 'another-track'; }],
  ['other rules', (r) => { r.rulesVersion = 3; }],
  ['missing winner', (r) => { r.winner = null; }],
  ['wrong winner', (r) => { r.winner = 2; }],
  ['infinite time', (r) => { r.elapsedTime = Infinity; }],
  ['numeric string', (r) => { r.elapsedTime = '63'; }],
  ['missing player', (r) => { r.players.pop(); }],
  ['duplicate player', (r) => { r.players[1].id = 1; }],
  ['empty name', (r) => { r.players[0].name = ' '; }],
  ['long name', (r) => { r.players[0].name = 'a'.repeat(41); }],
  ['control character', (r) => { r.players[0].name = 'a\nb'; }],
  ['short winner laps', (r) => { r.players[0].completedLaps = 2; }],
  ['negative lap', (r) => { r.players[0].lapTimes[0] = -1; }],
  ['wrong best lap', (r) => { r.players[0].bestLapTime = 1; }],
  ['wrong finish time', (r) => { r.players[0].finishTime = 62; }],
  ['unfinished finish time', (r) => { r.players[1].finishTime = 49; }],
  ['extra lap time', (r) => { r.players[1].lapTimes.push(1); }],
  ['laps exceed race time', (r) => { r.players[1].lapTimes = [24, 70]; }],
  ['unfinished race ending before the finish window', (r) => { r.elapsedTime = 92; }],
  ['unfinished race ending after the finish window', (r) => { r.elapsedTime = 94; }],
]) {
  test(`rejects result with ${name}`, () => {
    const r = sample(); change(r);
    assert.throws(() => validateResult(r), /Invalid race result/);
  });
}
test('zero-lap unfinished player has null best and finish times', () => {
  const r = sample();
  Object.assign(r.players[1], { completedLaps: 0, lapTimes: [], bestLapTime: null });
  assert.doesNotThrow(() => validateResult(r));
  r.players[1].bestLapTime = 1;
  assert.throws(() => validateResult(r));
});

test('accepts both finish times and ends the race at the second finish', () => {
  const r = bothFinished();
  assert.deepEqual(validateResult(r), r);
  r.elapsedTime = 75;
  assert.throws(() => validateResult(r), /Invalid race result/);
});

test('accepts a second finish exactly at the end of the window', () => {
  const r = bothFinished();
  r.elapsedTime = 93;
  Object.assign(r.players[1], { lapTimes: [24, 25, 44], finishTime: 93 });
  assert.deepEqual(validateResult(r), r);
  r.elapsedTime = 94;
  Object.assign(r.players[1], { lapTimes: [24, 25, 45], finishTime: 94 });
  assert.throws(() => validateResult(r), /Invalid race result/);
});

test('rejects a second finish time that disagrees with the lap sum', () => {
  const r = bothFinished();
  r.players[1].finishTime = 73;
  r.elapsedTime = 73;
  r.players[1].lapTimes = [24, 25, 23];
  r.players[1].bestLapTime = 23;
  assert.throws(() => validateResult(r), /Invalid race result/);
});

test('uses finish order for close times and lower player ID for an exact tie', () => {
  const r = bothFinished();
  r.winner = 2;
  assert.throws(() => validateResult(r), /Invalid race result/);
  r.elapsedTime = 63;
  Object.assign(r.players[1], { finishTime: 62.9999999, lapTimes: [21, 22, 19.9999999], bestLapTime: 19.9999999 });
  assert.deepEqual(validateResult(r), r);
  Object.assign(r.players[1], { finishTime: 63, lapTimes: [21, 22, 20], bestLapTime: 20 });
  assert.throws(() => validateResult(r), /Invalid race result/);
  r.winner = 1;
  assert.deepEqual(validateResult(r), r);
});

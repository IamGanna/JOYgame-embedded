const test = require('node:test');
const assert = require('node:assert/strict');
const { validateResult } = require('../backend/results.js');

function sample() {
  return { raceId: '12345678-1234-4234-8234-123456789abc', trackId: 'lab-loop-v1', rulesVersion: 1,
    winner: 1, elapsedTime: 63, players: [
      { id: 1, name: 'Player 1', completedLaps: 3, finishTime: 63, bestLapTime: 20, lapTimes: [21, 22, 20] },
      { id: 2, name: 'Player 2', completedLaps: 2, finishTime: null, bestLapTime: 24, lapTimes: [24, 25] },
    ] };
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
for (const [name, change] of [
  ['bad race id', (r) => { r.raceId = 'not-a-uuid'; }],
  ['other track', (r) => { r.trackId = 'another-track'; }],
  ['other rules', (r) => { r.rulesVersion = 2; }],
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
  ['laps exceed race time', (r) => { r.players[1].lapTimes = [24, 50]; }],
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

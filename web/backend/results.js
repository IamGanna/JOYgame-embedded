// Server-side validation. These checks catch bad data, not fabricated browser scores.
const { TRACK } = require('../game/track.js');
const { RULES_VERSION } = require('../game/game.js');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validTime = (n) => Number.isFinite(n) && n > 0 && n <= 86400;
const close = (a, b) => Math.abs(a - b) < 0.000001;

function validateResult(value) {
  const bad = () => { throw new TypeError('Invalid race result'); };
  if (!value || typeof value !== 'object' || !UUID.test(value.raceId)
    || value.trackId !== TRACK.id || value.rulesVersion !== RULES_VERSION
    || ![1, 2].includes(value.winner) || !validTime(value.elapsedTime)
    || !Array.isArray(value.players) || value.players.length !== 2) bad();
  const players = value.players.map((p, i) => {
    if (!p || p.id !== i + 1 || typeof p.name !== 'string'
      || p.name.trim().length < 1 || p.name.trim().length > 40 || /[\p{Cc}\p{Cf}]/u.test(p.name)
      || !Number.isInteger(p.completedLaps) || p.completedLaps < 0 || p.completedLaps > 3
      || !Array.isArray(p.lapTimes) || p.lapTimes.length !== p.completedLaps
      || !p.lapTimes.every(validTime)) bad();
    const total = p.lapTimes.reduce((sum, time) => sum + time, 0);
    if (total > value.elapsedTime + 0.000001) bad();
    if (p.completedLaps === 0 ? p.bestLapTime !== null
      : !validTime(p.bestLapTime) || !close(p.bestLapTime, Math.min(...p.lapTimes))) bad();
    if (p.id === value.winner) {
      if (p.completedLaps !== 3 || !validTime(p.finishTime)
        || !close(p.finishTime, total) || !close(p.finishTime, value.elapsedTime)) bad();
    } else if (p.completedLaps === 3 || p.finishTime !== null) bad();
    return { id: p.id, name: p.name.trim(), completedLaps: p.completedLaps,
      finishTime: p.finishTime, bestLapTime: p.bestLapTime, lapTimes: [...p.lapTimes] };
  });
  // Fixed key order and normalized names/UUID make retries compare consistently.
  return { raceId: value.raceId.toLowerCase(), trackId: value.trackId, rulesVersion: RULES_VERSION,
    winner: value.winner, elapsedTime: value.elapsedTime, players };
}
module.exports = { validateResult };

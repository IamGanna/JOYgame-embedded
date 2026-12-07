const test = require('node:test');
const assert = require('node:assert/strict');
const { createGame, PHYSICS, hardwareCommand } = require('../game/game.js');
const { TRACK, onRoad, crossing } = require('../game/track.js');
const raceId = '12345678-1234-4234-8234-123456789abc';

function advance(game, seconds, inputs = [], hz = 120) {
  for (let i = 0; i < Math.round(seconds * hz); i++) game.updateGame(1 / hz, inputs);
  return game.getGameState();
}
function playing(options) {
  const game = createGame(options);
  game.startGame();
  advance(game, 6); // The countdown lasts 6 seconds.
  assert.equal(game.getGameState().phase, 'PLAYING');
  return game;
}

// Drive the actual simulation around the shared temporary track. No teleporting.
const route = [[610, 120], [680, 210], [680, 390], [610, 480],
  [190, 480], [120, 390], [120, 210], [190, 120]];
function pilot(p, target) {
  const angle = Math.atan2(target[1] - p.y, target[0] - p.x) - p.angle;
  const error = Math.atan2(Math.sin(angle), Math.cos(angle));
  return { throttle: p.speed < 125 ? 1 : 0, brake: 0, steer: Math.max(-1, Math.min(1, error * 2)) };
}
function runRace(game, activePlayers = [true, false], stopAtWinner = false) {
  const next = [0, 0];
  let state = game.getGameState();
  for (let frame = 0; frame < 60 * 100 && state.phase !== 'FINISHED'; frame++) {
    const inputs = state.players.map((p, i) => {
      if (!activePlayers[i]) return {};
      if (Math.hypot(p.x - route[next[i]][0], p.y - route[next[i]][1]) < 65) next[i] = (next[i] + 1) % route.length;
      return pilot(p, route[next[i]]);
    });
    state = game.updateGame(1 / 60, inputs);
    if (stopAtWinner && state.winner) break;
  }
  return state;
}

test('ready, countdown of two seconds per number, and no movement before playing', () => {
  const game = createGame();
  assert.equal(hardwareCommand(game.getGameState()), 'READY');
  advance(game, 1, [{ throttle: 1 }]);
  assert.equal(game.getGameState().elapsedTime, 0);
  game.startGame();
  assert.equal(hardwareCommand(game.getGameState(), raceId), `RACE:${raceId}:3`);
  assert.equal(hardwareCommand(advance(game, 1.9), raceId), `RACE:${raceId}:3`);
  assert.equal(hardwareCommand(advance(game, 0.2), raceId), `RACE:${raceId}:2`);
  advance(game, 2, [{ throttle: 1 }]);
  const state = game.getGameState();
  assert.equal(state.phase, 'COUNTDOWN');
  assert.equal(state.players[0].x, TRACK.starts[0].x);
  assert.equal(hardwareCommand(state, raceId), `RACE:${raceId}:1`);
  game.startGame();
  advance(game, 1.8);
  assert.equal(game.getGameState().phase, 'COUNTDOWN');
  advance(game, 0.1);
  assert.equal(game.getGameState().phase, 'PLAYING');
  assert.equal(hardwareCommand(game.getGameState(), raceId), `RACE:${raceId}:GO`);
});

test('acceleration moves only the controlled car and friction slows it', () => {
  const game = playing();
  let state = advance(game, 1, [{ throttle: 1 }]);
  assert.ok(state.players[0].x > TRACK.starts[0].x + 50);
  assert.ok(state.players[0].speed > 100);
  assert.equal(state.players[1].x, TRACK.starts[1].x);
  const speed = state.players[0].speed;
  state = advance(game, 0.5);
  assert.ok(state.players[0].speed < speed);
});

test('brakes stop a car, then reverse; steering changes heading only while moving', () => {
  const game = playing();
  advance(game, 0.5, [{ throttle: 1 }]);
  const before = game.getGameState().players[0].speed;
  advance(game, 0.1, [{ brake: 1 }]);
  assert.ok(game.getGameState().players[0].speed < before);
  advance(game, 0.5, [{ brake: 1, steer: -1 }]);
  assert.ok(game.getGameState().players[0].speed < 0);
  assert.ok(game.getGameState().players[0].angle > 0);
  const stopped = playing();
  advance(stopped, 0.2, [{ steer: 1 }]);
  assert.equal(stopped.getGameState().players[0].angle, 0);
  advance(stopped, 0.4, [{ throttle: 1, steer: -1 }, { throttle: 1, steer: 1 }]);
  const [a, b] = stopped.getGameState().players;
  assert.ok(a.angle < 0 && b.angle > 0);
});

test('maximum forward and reverse speeds are bounded', () => {
  // Long straight test road keeps walls out of the speed test.
  const track = { ...TRACK, outer: [[-10000, -10000], [10000, -10000], [10000, 10000], [-10000, 10000]],
    inner: [[-9000, -9000], [-8900, -9000], [-8900, -8900], [-9000, -8900]] };
  const game = playing({ track });
  let p = advance(game, 6, [{ throttle: 1 }]).players[0];
  assert.equal(p.speed, PHYSICS.maxSpeed);
  p = advance(game, 6, [{ brake: 1 }]).players[0];
  assert.equal(p.speed, -PHYSICS.reverseSpeed);
});

test('movement and timers agree at 30, 60 and 144 frames per second', () => {
  const states = [30, 60, 144].map((hz) => {
    const game = playing();
    return advance(game, 1, [{ throttle: 1 }], hz);
  });
  for (const s of states.slice(1)) {
    assert.ok(Math.abs(s.players[0].x - states[0].players[0].x) < 1e-8);
    assert.ok(Math.abs(s.elapsedTime - 1) < 1e-8);
  }
});

test('outer and inner walls contain cars and report collisions', () => {
  for (const start of [{ x: 740, y: 300, angle: 0 }, { x: 620, y: 300, angle: Math.PI }]) {
    const game = playing({ track: { ...TRACK, starts: [start, TRACK.starts[1]] } });
    let collided = false;
    for (let i = 0; i < 240; i++) {
      const p = game.updateGame(1 / 120, [{ throttle: 1 }]).players[0];
      collided ||= p.collided;
      assert.ok(onRoad(TRACK, p.x, p.y, p.radius));
    }
    assert.ok(collided);
  }
});

test('head-on car collision keeps cars separate', () => {
  const game = playing({ track: { ...TRACK, starts: [
    { x: 340, y: 100, angle: 0 }, { x: 400, y: 100, angle: Math.PI },
  ] } });
  let collided = false;
  for (let i = 0; i < 120; i++) {
    const [a, b] = game.updateGame(1 / 120, [{ throttle: 1 }, { throttle: 1 }]).players;
    collided ||= a.collided && b.collided;
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 2 * PHYSICS.radius - 1e-8);
  }
  assert.ok(collided);
});

test('gates reject reverse, off-segment and repeated stationary crossings', () => {
  const gate = TRACK.checkpoints[0];
  assert.equal(crossing({ x: 390, y: 100 }, { x: 410, y: 100 }, gate), 0.5);
  assert.equal(crossing({ x: 410, y: 100 }, { x: 390, y: 100 }, gate), null);
  assert.equal(crossing({ x: 390, y: 350 }, { x: 410, y: 350 }, gate), null);
  assert.equal(crossing({ x: 400, y: 100 }, { x: 400, y: 100 }, gate), null);
});

test('crossing the finish before the ordered checkpoints never earns a lap', () => {
  const game = playing();
  const p = advance(game, 1.2, [{ throttle: 1 }]).players[0];
  assert.ok(p.x > 400);
  assert.equal(p.completedLaps, 0);
  assert.equal(p.nextCheckpoint, 1);
  assert.equal(p.checkpointProgress, 0);
});

test('skipped checkpoint cannot be replaced by a later gate', () => {
  const gate = (x) => ({ a: [x, 40], b: [x, 200], normal: [1, 0] });
  const track = { ...TRACK, checkpoints: [gate(550), gate(450), gate(390), gate(500)] };
  const p = advance(playing({ track }), 2.2, [{ throttle: 1 }]).players[0];
  assert.ok(p.x > 550);
  assert.equal(p.nextCheckpoint, 2);
  assert.equal(p.checkpointProgress, 1);
  assert.equal(p.completedLaps, 0);
});

test('first finisher is declared immediately, then a stationary opponent has 30 seconds to finish', () => {
  const game = playing();
  const firstFinish = runRace(game, [true, false], true);
  assert.equal(firstFinish.phase, 'PLAYING');
  assert.equal(firstFinish.winner, 1);
  assert.ok(firstFinish.finishTimeRemaining > 29.98 && firstFinish.finishTimeRemaining <= 30);
  assert.equal(hardwareCommand(firstFinish, raceId), `RACE:${raceId}:WIN1`);
  assert.throws(() => game.getRaceResult(raceId));
  const waiting = advance(game, 29.9, [{ throttle: 1 }, { throttle: 1 }]);
  assert.equal(waiting.phase, 'PLAYING');
  assert.equal(waiting.players[0].x, firstFinish.players[0].x);
  assert.equal(waiting.players[0].y, firstFinish.players[0].y);
  assert.ok(waiting.players[1].x > firstFinish.players[1].x);
  const state = advance(game, 0.2);
  assert.equal(state.phase, 'FINISHED');
  assert.equal(state.winner, 1);
  const [a, b] = state.players;
  assert.equal(a.completedLaps, 3);
  assert.equal(a.lapTimes.length, 3);
  assert.equal(a.bestLapTime, Math.min(...a.lapTimes));
  assert.ok(a.lapTimes.every((time) => time > 10));
  assert.ok(Math.abs(a.lapTimes.reduce((a, b) => a + b, 0) - a.finishTime) < 1e-8);
  assert.equal(a.finishTime + 30, state.elapsedTime);
  assert.equal(b.finishTime, null);
  assert.equal(a.position, 1);
  assert.equal(hardwareCommand(state, raceId), `RACE:${raceId}:END1`);
  const result = game.getRaceResult(raceId, ['Alice', 'Bob']);
  assert.doesNotThrow(() => require('../backend/results.js').validateResult(result));
  assert.deepEqual(advance(game, 1, [{ throttle: 1 }]), state);
});

test('player two can win independently, and reset clears the whole race', () => {
  const game = playing();
  assert.equal(runRace(game, [false, true]).winner, 2);
  game.resetGame();
  assert.deepEqual(game.getGameState(), createGame().getGameState());
  assert.equal(hardwareCommand(game.getGameState()), 'READY');
});

function finishTestTrack(offset) {
  // A wider road lets both cars follow the same controls side by side.
  return { ...TRACK, id: 'finish-test',
    outer: [[-100, -100], [900, -100], [900, 700], [-100, 700]],
    inner: [[260, 240], [540, 240], [560, 260], [560, 340], [540, 360], [260, 360], [240, 340], [240, 260]],
    starts: [TRACK.starts[0], { ...TRACK.starts[1], x: 340 + offset }],
  };
}

test('the second driver can pass the parked winner to register a separate finish time', () => {
  const game = playing({ track: finishTestTrack(-15) });
  let state = game.getGameState(), next = 0, firstFinish;
  for (let frame = 0; frame < 120 * 60 && state.phase !== 'FINISHED'; frame++) {
    const p = state.players[0];
    if (Math.hypot(p.x - route[next][0], p.y - route[next][1]) < 65) next = (next + 1) % route.length;
    const input = pilot(p, route[next]);
    state = game.updateGame(1 / 120, [input, input]);
    if (state.winner && state.phase === 'PLAYING') firstFinish ??= state;
  }
  assert.ok(firstFinish);
  assert.equal(state.phase, 'FINISHED');
  const [first, second] = state.players;
  assert.equal(state.winner, 1);
  assert.equal(first.finishTime, firstFinish.players[0].finishTime);
  assert.equal(first.x, firstFinish.players[0].x);
  assert.equal(first.y, firstFinish.players[0].y);
  assert.ok(second.finishTime > first.finishTime);
  assert.equal(second.finishTime, state.elapsedTime);
});

for (const [offset, expectedWinner] of [[0, 1], [0.001, 2], [-0.001, 1]]) {
  test(`same-step finishes use crossing time, then player ID (player 2 offset ${offset})`, () => {
    const track = finishTestTrack(offset);
    const game = playing({ track });
    // Delay the reference finish so it supplies full-step positions even when
    // the tested race stops partway through that step. Do not duplicate physics.
    const reference = playing({ track: { ...track, checkpoints: [
      { ...track.checkpoints[0], a: [410, 40], b: [410, 200] }, ...track.checkpoints.slice(1),
    ] } });
    let state = game.getGameState(), previous, referenceState, lastInput, next = 0;
    for (let frame = 0; frame < 120 * 100 && state.phase !== 'FINISHED'; frame++) {
      const p = state.players[0];
      if (Math.hypot(p.x - route[next][0], p.y - route[next][1]) < 65) next = (next + 1) % route.length;
      lastInput = pilot(p, route[next]);
      previous = state;
      referenceState = reference.updateGame(1 / 120, [lastInput, lastInput]);
      state = game.updateGame(1 / 120, [lastInput, lastInput]);
      assert.ok(state.players.every((car) => !car.collided));
    }
    assert.equal(state.phase, 'FINISHED');
    assert.equal(referenceState.phase, 'PLAYING');
    // Verify that BOTH cars would cross in this full physics step, not just this frame.
    const fractions = previous.players.map((p, i) => {
      assert.equal(p.completedLaps, 2);
      assert.equal(p.nextCheckpoint, 0);
      return crossing(p, referenceState.players[i], track.checkpoints[0]);
    });
    assert.ok(fractions.every((fraction) => fraction !== null && fraction >= 0 && fraction <= 1));
    if (offset === 0) assert.equal(fractions[0], fractions[1]);
    else assert.ok(fractions[expectedWinner - 1] < fractions[2 - expectedWinner]);
    assert.equal(state.winner, expectedWinner);
    const winner = state.players[expectedWinner - 1], loser = state.players[2 - expectedWinner];
    assert.equal(loser.finishTime, state.elapsedTime);
    assert.ok(Math.abs(winner.finishTime - (previous.elapsedTime + fractions[expectedWinner - 1] / 120)) < 1e-8);
    assert.equal(winner.completedLaps, 3);
    assert.equal(loser.completedLaps, 3);
    assert.ok(Math.abs(loser.finishTime - (previous.elapsedTime + fractions[2 - expectedWinner] / 120)) < 1e-8);
    assert.equal(winner.position, 1);
    assert.equal(hardwareCommand(state, raceId), `RACE:${raceId}:END${expectedWinner}`);
    assert.deepEqual(game.updateGame(0.25, [lastInput, lastInput]), state);
  });
}

test('snapshots and custom track data cannot mutate a live game', () => {
  const track = JSON.parse(JSON.stringify(TRACK));
  const game = createGame({ track });
  assert.throws(() => game.getRaceResult('not-finished'));
  track.starts[0].x = -100;
  const state = game.getGameState();
  state.players[0].x = -100;
  assert.equal(game.getGameState().players[0].x, TRACK.starts[0].x);
  assert.throws(() => createGame({ track: { ...TRACK, starts: [] } }));
  for (const dt of [-1, Infinity, NaN, '0.1']) assert.throws(() => game.updateGame(dt));
});

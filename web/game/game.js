// Pure racing rules. No DOM, canvas, networking, or wall-clock reads.
(function (root) {
  'use strict';
  const { TRACK, onRoad, crossing } = typeof module !== 'undefined' && module.exports
    ? require('./track.js') : root.RacingTrack;
  const STEP = 1 / 120;
  const RULES_VERSION = 2;
  const FINISH_WINDOW_SECONDS = 30;
  const SECONDS_PER_COUNT = 2; // Each of the countdown numbers 3, 2, 1 lasts this long.
  const PHYSICS = Object.freeze({ radius: 12, acceleration: 110, braking: 220,
    friction: 24, maxSpeed: 220, reverseSpeed: 80, steering: 2.6 });
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

  function createGame({ track = TRACK } = {}) {
    track = copy(track);
    if (!track.id || track.starts?.length !== 2 || track.checkpoints?.length < 2
      || !track.starts.every((s) => [s.x, s.y, s.angle].every(Number.isFinite)
        && onRoad(track, s.x, s.y, PHYSICS.radius))
      || Math.hypot(track.starts[0].x - track.starts[1].x, track.starts[0].y - track.starts[1].y) < PHYSICS.radius * 2) {
      throw new Error('Track needs two separate road starts and ordered checkpoints');
    }
    let state, accumulator;

    function resetGame() {
      accumulator = 0;
      state = { phase: 'READY', trackId: track.id, rulesVersion: RULES_VERSION, lapsToWin: 3, countdown: 3 * SECONDS_PER_COUNT,
        elapsedTime: 0, winner: null, finishTimeRemaining: null, players: track.starts.map((start, i) => ({
          id: i + 1, ...start, speed: 0, radius: PHYSICS.radius, completedLaps: 0,
          currentLap: 1, lapTimes: [], bestLapTime: null, finishTime: null,
          lapStartedAt: 0, currentLapTime: 0, nextCheckpoint: 1,
          checkpointProgress: 0, position: i + 1, collided: false,
        })) };
      return getGameState();
    }

    function startGame() {
      if (state.phase === 'READY') state.phase = 'COUNTDOWN';
      return getGameState();
    }

    function rank() {
      const gates = track.checkpoints;
      const progress = (p) => {
        const gate = gates[p.nextCheckpoint];
        const target = { x: (gate.a[0] + gate.b[0]) / 2, y: (gate.a[1] + gate.b[1]) / 2 };
        return p.completedLaps * gates.length + p.checkpointProgress
          + 1 / (1 + Math.hypot(p.x - target.x, p.y - target.y));
      };
      [...state.players].sort((a, b) => {
        if (a.id === state.winner) return -1;
        if (b.id === state.winner) return 1;
        return progress(b) - progress(a) || a.id - b.id;
      }).forEach((p, i) => { p.position = i + 1; });
    }

    function drive(p, input) {
      const throttle = input?.throttle === 1 ? 1 : 0;
      const brake = input?.brake === 1 ? 1 : 0;
      const steer = Number.isFinite(input?.steer) ? clamp(input.steer, -1, 1) : 0;
      if (brake) {
        const wasForward = p.speed > 0;
        p.speed -= (wasForward ? PHYSICS.braking : PHYSICS.acceleration) * STEP;
        // Braking stops forward motion before reverse starts on a later step.
        if (wasForward && p.speed < 0) p.speed = 0;
      } else if (throttle) p.speed += PHYSICS.acceleration * STEP;
      else p.speed = Math.sign(p.speed) * Math.max(0, Math.abs(p.speed) - PHYSICS.friction * STEP);
      p.speed = clamp(p.speed, -PHYSICS.reverseSpeed, PHYSICS.maxSpeed);
      p.angle += steer * PHYSICS.steering * clamp(p.speed / 60, -1, 1) * STEP;
      p.angle = Math.atan2(Math.sin(p.angle), Math.cos(p.angle));
      p.x += Math.cos(p.angle) * p.speed * STEP;
      p.y += Math.sin(p.angle) * p.speed * STEP;
    }

    function walls(p, previous) {
      if (!onRoad(track, p.x, p.y, p.radius)) {
        p.x = previous.x; p.y = previous.y;
        p.speed *= 0.25;
        p.collided = true;
      }
    }

    function stopAt(p, previous, fraction) {
      p.x = previous.x + (p.x - previous.x) * fraction;
      p.y = previous.y + (p.y - previous.y) * fraction;
      p.speed = 0;
    }

    function tick(inputs) {
      if (state.phase === 'COUNTDOWN') {
        state.countdown = Math.max(0, state.countdown - STEP);
        if (state.countdown < 1e-9) { state.countdown = 0; state.phase = 'PLAYING'; }
        return;
      }
      const startedAt = state.elapsedTime;
      const winner = state.players.find((p) => p.id === state.winner);
      const deadline = winner ? winner.finishTime + FINISH_WINDOW_SECONDS : Infinity;
      let endsAt = Math.min(startedAt + STEP, deadline);
      const previous = state.players.map((p) => ({ x: p.x, y: p.y }));
      state.players.forEach((p, i) => {
        if (p.finishTime !== null) return;
        drive(p, inputs?.[i]); walls(p, previous[i]);
      });
      const [a, b] = state.players;
      const dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy);
      if (!winner && distance < a.radius + b.radius) {
        const nx = distance > 1e-9 ? dx / distance : 1;
        const ny = distance > 1e-9 ? dy / distance : 0;
        const push = (a.radius + b.radius - distance) / 2 + 0.001;
        a.x -= nx * push; a.y -= ny * push; b.x += nx * push; b.y += ny * push;
        a.speed *= 0.5; b.speed *= 0.5; a.collided = b.collided = true;
        walls(a, previous[0]); walls(b, previous[1]);
        // In a narrow gap, use the last valid separated positions.
        if (Math.hypot(b.x - a.x, b.y - a.y) < a.radius + b.radius) {
          state.players.forEach((p, i) => Object.assign(p, previous[i]));
        }
      }

      const events = [];
      state.players.forEach((p, i) => {
        if (p.finishTime !== null) return;
        const fraction = crossing(previous[i], p, track.checkpoints[p.nextCheckpoint]);
        if (fraction === null) return;
        const at = startedAt + fraction * STEP;
        if (at <= endsAt) events.push({ p, fraction, at });
      });
      // Earliest crossing wins. An exact same-step tie uses the lower player ID.
      events.sort((a, b) => a.at - b.at || a.p.id - b.p.id);
      for (const { p, fraction, at } of events) {
        if (p.nextCheckpoint === 0) {
          const lap = at - p.lapStartedAt;
          p.lapTimes.push(lap);
          p.bestLapTime = Math.min(...p.lapTimes);
          p.lapStartedAt = at;
          p.completedLaps++;
          p.currentLap = Math.min(3, p.completedLaps + 1);
          p.checkpointProgress = 0;
          p.nextCheckpoint = 1;
          if (p.completedLaps === 3) {
            p.finishTime = at;
            p.currentLapTime = lap;
            stopAt(p, previous[p.id - 1], fraction);
            if (state.winner === null) {
              state.winner = p.id;
            } else {
              state.phase = 'FINISHED';
              endsAt = at;
              break;
            }
          }
        } else {
          p.checkpointProgress++;
          p.nextCheckpoint = (p.nextCheckpoint + 1) % track.checkpoints.length;
        }
      }
      if (endsAt === deadline) state.phase = 'FINISHED';
      state.elapsedTime = endsAt;
      const first = state.players.find((p) => p.id === state.winner);
      state.finishTimeRemaining = first && state.phase === 'PLAYING'
        ? first.finishTime + FINISH_WINDOW_SECONDS - endsAt : null;
      state.players.forEach((p, i) => {
        if (p.finishTime !== null) return;
        p.currentLapTime = endsAt - p.lapStartedAt;
        if (state.phase === 'FINISHED') stopAt(p, previous[i], (endsAt - startedAt) / STEP);
      });
      rank();
    }

    function updateGame(deltaTime, inputs = []) {
      if (!Number.isFinite(deltaTime) || deltaTime < 0) throw new TypeError('deltaTime must be nonnegative seconds');
      state.players.forEach((p) => { p.collided = false; });
      if (state.phase === 'COUNTDOWN' || state.phase === 'PLAYING') {
        // Bound tab-suspension catch-up. Ordinary frame times are accumulated exactly.
        accumulator += Math.min(deltaTime, 0.25);
        while (accumulator + 1e-10 >= STEP && state.phase !== 'FINISHED') {
          tick(inputs);
          accumulator = Math.max(0, accumulator - STEP);
        }
      }
      return getGameState();
    }

    function getGameState() { return copy(state); }
    function getRaceResult(raceId, names = ['Player 1', 'Player 2']) {
      if (state.phase !== 'FINISHED') throw new Error('Only finished races have results');
      return { raceId, trackId: state.trackId, rulesVersion: state.rulesVersion,
        winner: state.winner, elapsedTime: state.elapsedTime,
        players: state.players.map((p, i) => ({ id: p.id, name: names[i],
          completedLaps: p.completedLaps, finishTime: p.finishTime,
          bestLapTime: p.bestLapTime, lapTimes: [...p.lapTimes] })) };
    }
    resetGame();
    return { startGame, updateGame, getGameState, resetGame, getRaceResult };
  }

  // The number shown during the countdown: 3, 2, then 1.
  function countdownNumber(state) {
    return Math.ceil(state.countdown / SECONDS_PER_COUNT - 1e-9);
  }

  function hardwareCommand(state, raceId) {
    if (state.phase === 'READY') return 'READY';
    if (state.phase === 'COUNTDOWN') return `RACE:${raceId}:${countdownNumber(state)}`;
    if (state.phase === 'FINISHED') return `RACE:${raceId}:END${state.winner}`;
    if (state.winner !== null) return `RACE:${raceId}:WIN${state.winner}`;
    return `RACE:${raceId}:GO`;
  }

  const api = { createGame, PHYSICS, RULES_VERSION, FINISH_WINDOW_SECONDS, hardwareCommand, countdownNumber };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RacingGame = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

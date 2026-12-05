// Racing page: render snapshots and forward input. Rules live in game.js.
(() => {
  'use strict';
  const { TRACK } = RacingTrack;
  const game = RacingGame.createGame();
  const controller = RacingController.createController();
  const byId = (id) => document.getElementById(id);
  const canvas = byId('track');
  const pen = canvas.getContext('2d');
  const names = [byId('name1'), byId('name2')];
  const rows = [0, 1].map(() => {
    const row = document.createElement('tr');
    const cells = Array.from({ length: 10 }, () => row.appendChild(document.createElement('td')));
    byId('players').appendChild(row);
    return cells;
  });
  let raceId, raceNames, lastFrame = null, lastCommand = null, lastReportAt = -Infinity, saving = false;

  function uuid() {
    // getRandomValues also works on a local LAN's plain HTTP test page.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map((n) => n.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  function start() {
    const phase = game.getGameState().phase;
    if (phase !== 'READY' && phase !== 'FINISHED') return;
    if (!names.every((input) => {
      const name = input.value.trim();
      const valid = name.length >= 1 && name.length <= 40 && !/[\p{Cc}\p{Cf}]/u.test(name);
      input.setCustomValidity(valid ? '' : 'Use 1 to 40 characters without invisible formatting or control characters.');
      return input.reportValidity() && valid;
    })) return;
    game.resetGame();
    raceId = uuid();
    raceNames = names.map((input) => input.value.trim());
    game.startGame();
    byId('result').textContent = 'Race started. A result becomes available after three valid laps.';
  }
  names.forEach((input) => input.addEventListener('input', () => input.setCustomValidity('')));
  byId('start').addEventListener('click', start);
  byId('reset').addEventListener('click', () => {
    game.resetGame(); controller.clearKeyboard();
    raceId = null; raceNames = null; lastFrame = null;
    byId('result').textContent = 'Race reset. No result submitted.';
  });
  byId('save').addEventListener('click', async () => {
    if (saving || game.getGameState().phase !== 'FINISHED') return;
    const payload = game.getRaceResult(raceId, raceNames);
    saving = true;
    byId('result').textContent = 'Saving result...';
    try {
      const response = await fetch('/results', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(7000) });
      const value = await response.json();
      if (raceId !== payload.raceId) return;
      if (!response.ok) throw new Error(value.error || 'SAVE_FAILED');
      byId('result').textContent = `${value.duplicate ? 'Already saved' : 'Saved'} race ${value.raceId}.`;
    } catch (error) {
      if (raceId === payload.raceId) byId('result').textContent =
        `Result not saved (${error.message}). Check Supabase configuration and try Save result again. Retries use the same race ID.`;
    } finally { saving = false; }
  });
  document.addEventListener('keydown', (event) => {
    if (event.target.matches('input, textarea, select')) return;
    if (event.target.matches('button') && ['Enter', 'Space'].includes(event.code)) return;
    if (controller.keyDown(event.code)) event.preventDefault();
  });
  document.addEventListener('keyup', (event) => controller.keyUp(event.code));
  window.addEventListener('blur', () => controller.clearKeyboard());
  document.addEventListener('visibilitychange', () => {
    controller.clearKeyboard(); controller.disconnect(); lastFrame = null;
    lastCommand = null; // Resync the board even if the race state did not change.
  });

  function polygon(points, fill) {
    pen.beginPath();
    points.forEach(([x, y], i) => i === 0 ? pen.moveTo(x, y) : pen.lineTo(x, y));
    pen.closePath(); pen.fillStyle = fill; pen.fill();
    pen.strokeStyle = '#161616'; pen.lineWidth = 2; pen.stroke();
  }
  const time = (n) => n === null ? '-' : n.toFixed(2);
  function draw(state) {
    pen.fillStyle = '#eee'; pen.fillRect(0, 0, TRACK.width, TRACK.height);
    polygon(TRACK.outer, '#fff'); polygon(TRACK.inner, '#eee');
    pen.font = '16px Arial';
    TRACK.checkpoints.forEach((gate, i) => {
      pen.beginPath(); pen.setLineDash(i === 0 ? [] : [8, 6]);
      pen.moveTo(...gate.a); pen.lineTo(...gate.b);
      pen.strokeStyle = i === 0 ? '#e4002b' : '#777'; pen.lineWidth = 2; pen.stroke();
      pen.setLineDash([]); pen.fillStyle = '#161616';
      pen.fillText(i === 0 ? 'FINISH >' : `Gate ${i}`, (gate.a[0] + gate.b[0]) / 2 + 8, (gate.a[1] + gate.b[1]) / 2 - 12);
    });
    state.players.forEach((p, i) => {
      // The circle is the exact collision shape; the short nose shows heading.
      pen.save(); pen.translate(p.x, p.y); pen.rotate(p.angle);
      pen.beginPath(); pen.arc(0, 0, p.radius, 0, Math.PI * 2);
      pen.fillStyle = i === 0 ? '#e4002b' : '#161616'; pen.fill();
      pen.beginPath(); pen.moveTo(0, 0); pen.lineTo(p.radius, 0);
      pen.strokeStyle = '#fff'; pen.lineWidth = 3; pen.stroke(); pen.restore();
      pen.fillStyle = '#161616'; pen.fillText(String(p.id), p.x - 4, p.y - 18);
      const values = [raceNames?.[i] || names[i].value, p.position, `${p.completedLaps}/3`,
        p.nextCheckpoint === 0 ? 'FINISH' : p.nextCheckpoint, p.speed.toFixed(1), time(state.elapsedTime),
        time(p.currentLapTime), time(p.bestLapTime), time(p.finishTime), p.collided ? 'Yes' : '-'];
      rows[i].forEach((cell, index) => { cell.textContent = values[index]; });
    });
    byId('phase').textContent = state.phase === 'COUNTDOWN' ? `COUNTDOWN ${Math.ceil(state.countdown)}`
      : state.phase === 'FINISHED' ? `FINISHED: Player ${state.winner} wins` : state.phase;
    byId('start').disabled = !['READY', 'FINISHED'].includes(state.phase);
    byId('start').textContent = state.phase === 'FINISHED' ? 'Restart race' : 'Start race';
    byId('save').disabled = state.phase !== 'FINISHED' || saving;
    names.forEach((input) => { input.disabled = state.phase !== 'READY'; });
  }

  function frame(now) {
    const inputs = controller.getInputs(performance.now()); // Use the same clock as the hardware poll.
    if (controller.consumeStart()) start();
    const delta = lastFrame === null ? 0 : (now - lastFrame) / 1000;
    lastFrame = now;
    draw(game.updateGame(document.hidden ? 0 : delta, inputs));
    requestAnimationFrame(frame);
  }

  async function pollHardware() {
    try {
      const response = await fetch('/state', { signal: AbortSignal.timeout(800) });
      if (!response.ok) throw new Error('STATE_FAILED');
      const accepted = controller.acceptHardware(await response.json(), performance.now());
      byId('connection').textContent = accepted ? 'Hardware connected (joystick 1 = player 1)' : 'Hardware disconnected or stale; keyboard is available';
    } catch {
      controller.disconnect();
      byId('connection').textContent = 'Server unavailable; hardware input cleared. Keyboard racing still works.';
    } finally {
      setTimeout(() => {
        pollHardware().catch((error) => console.error('Hardware polling failed:', error));
      }, 50);
    }
  }
  async function reportHardware() {
    try {
      if (document.hidden) return;
      const command = RacingGame.hardwareCommand(game.getGameState());
      const now = performance.now();
      // Keep requests serial; after a timeout, the next attempt uses the latest state.
      if (command !== lastCommand || now - lastReportAt > 1000) {
        // Record the attempt before awaiting so a visibility change can invalidate it.
        lastCommand = command;
        lastReportAt = now;
        try {
          const response = await fetch('/command', { method: 'POST', body: command, signal: AbortSignal.timeout(800) });
          if (!response.ok) lastCommand = null;
        } catch { lastCommand = null; }
      }
    } finally {
      setTimeout(() => {
        reportHardware().catch((error) => console.error('Hardware reporting failed:', error));
      }, 100);
    }
  }
  draw(game.getGameState());
  requestAnimationFrame(frame);
  pollHardware().catch((error) => console.error('Hardware polling failed:', error));
  reportHardware().catch((error) => console.error('Hardware reporting failed:', error));
})();

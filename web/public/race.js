// The browser draws the shared course and passes input to the simulation.
(() => {
  'use strict';
  const { TRACK } = RacingTrack;
  const game = RacingGame.createGame();
  const inputFreshnessMs = 1000;
  let controller = RacingController.createController({ staleAfterMs: inputFreshnessMs });
  const byId = (id) => document.getElementById(id);
  const canvas = byId('track');
  const pen = canvas.getContext('2d');
  const course = document.createElement('canvas');
  const names = [byId('name1'), byId('name2')];
  const menu = byId('race-menu');
  const openButton = byId('open-menu');
  const closeButton = byId('close-menu');
  const retryButton = byId('retry-result');
  const historyButton = byId('refresh-history');
  const resultStatus = byId('result');
  const historyStatus = byId('history-status');
  const historyList = byId('race-history');
  const raceCall = byId('race-call');
  const phase = byId('phase');
  const startButton = byId('start-race');
  const racePrompt = byId('race-prompt');
  const finishClock = byId('finish-clock');
  const raceClock = byId('race-time');
  const hud = [1, 2].map((id) => ({
    name: byId('driver' + id), rank: byId('position' + id), laps: byId('laps' + id),
    result: byId('result' + id), finish: byId('finish' + id),
  }));
  let scale, offsetX, offsetY;
  let raceId, raceNames, lastFrame = null, lastCommand = null, lastReportAt = -Infinity;
  let hardwareAt = -Infinity, boardConnected = false, visibilityVersion = 0;
  let submittedRaceId = null, historyRequest = 0;
  const pendingSaves = new Map();
  // Before the first race, the board learns who is player 1 and what each push of each joystick means.
  const PUSHES = ['UP', 'DOWN', 'LEFT', 'RIGHT'];
  const HOLD_MS = 200; // A push must last this long, so a short slip is not learned.
  const calibration = { done: false, joystickOf: null, meanings: [{}, {}], lastPresses: null,
    centered: false, held: null, heldSince: 0 };

  function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }

  function uuid() {
    // getRandomValues works on a local LAN's plain HTTP page too.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map((number) => number.toString(16).padStart(2, '0')).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' +
      hex.slice(16, 20) + '-' + hex.slice(20);
  }

  function nameError(input, index, message) {
    input.setCustomValidity(message);
    input.setAttribute('aria-invalid', String(Boolean(message)));
    const error = byId('name-error' + (index + 1));
    error.hidden = !message;
    setText(error, message);
  }

  function openMenu() {
    if (menu.open) return;
    controller.clearKeyboard();
    menu.showModal();
    openButton.setAttribute('aria-expanded', 'true');
    closeButton.focus();
  }

  function calibrating(phaseName) {
    return !calibration.done && boardConnected && phaseName === 'READY';
  }

  // The player being calibrated, and how many of their pushes are learned.
  function calibrationStep() {
    const player = Object.keys(calibration.meanings[0]).length < PUSHES.length ? 0 : 1;
    return { player, learned: Object.keys(calibration.meanings[player]).length };
  }

  function calibrationText() {
    if (!calibration.joystickOf) return 'Player 1: press your joystick';
    const { player, learned } = calibrationStep();
    return `Player ${player + 1}: ` + (calibration.centered ? `push ${PUSHES[learned]}` : 'let go of the joystick');
  }

  function calibrate(sample, now) {
    const c = calibration;
    if (!c.joystickOf) {
      const pressed = c.lastPresses ? sample.presses.findIndex((count, i) => count > c.lastPresses[i]) : -1;
      c.lastPresses = sample.presses;
      if (pressed !== -1) c.joystickOf = [pressed, 1 - pressed];
      return;
    }
    const { player, learned } = calibrationStep();
    const position = sample.positions[c.joystickOf[player]];
    if (position !== c.held) {
      c.held = position;
      c.heldSince = now;
    }
    if (now - c.heldSince < HOLD_MS) return;
    if (position === 'CENTER') {
      c.centered = true;
    } else if (c.centered && position !== 'PRESS' && !c.meanings[player][position]) {
      c.meanings[player][position] = PUSHES[learned];
      c.centered = false;
      if (Object.keys(c.meanings[1]).length === PUSHES.length) {
        c.done = true;
        controller = RacingController.createController({
          staleAfterMs: inputFreshnessMs, joystickOf: c.joystickOf, meanings: c.meanings });
      }
    }
  }

  function start() {
    if (!['READY', 'FINISHED'].includes(game.getGameState().phase)) return;
    if (!names.every((input, index) => {
      const name = input.value.trim();
      const valid = name.length >= 1 && name.length <= 40 && !/[\p{Cc}\p{Cf}]/u.test(name);
      nameError(input, index, valid ? '' : 'Use 1 to 40 characters without invisible formatting or control characters.');
      if (!valid) {
        openMenu();
        input.focus();
        input.reportValidity();
      }
      return valid;
    })) return;
    calibration.done = true; // Starting a race skips an unfinished calibration.
    game.resetGame();
    raceId = uuid();
    raceNames = names.map((input) => input.value.trim());
    draw(game.startGame());
  }

  names.forEach((input, index) => input.addEventListener('input', () => nameError(input, index, '')));
  startButton.addEventListener('click', start);
  openButton.addEventListener('click', openMenu);
  closeButton.addEventListener('click', () => menu.close());
  menu.addEventListener('close', () => {
    openButton.setAttribute('aria-expanded', 'false');
    openButton.focus({ preventScroll: true });
  });
  byId('reset').addEventListener('click', () => {
    controller.clearKeyboard();
    raceId = null;
    raceNames = null;
    lastFrame = null;
    draw(game.resetGame());
    if (menu.open) menu.close();
  });

  function updateSaveStatus() {
    const failed = [...pendingSaves.values()].filter((attempt) => attempt.status === 'failed').length;
    const state = failed ? 'failed' : pendingSaves.size ? 'saving' : 'saved';
    byId('save-result').dataset.state = state;
    if (failed) {
      const message = failed === 1 ? 'Could not save the race result. You can retry.'
        : `Could not save ${failed} race results. Retry to save the oldest first.`;
      setText(resultStatus, message);
    } else {
      setText(resultStatus, state === 'saving' ? 'Saving race result…' : 'Saved to race history.');
      if (document.activeElement === retryButton) resultStatus.focus({ preventScroll: true });
    }
    retryButton.setAttribute('aria-disabled', String(!failed));
    retryButton.hidden = !failed;
    byId('save-alert').hidden = !failed;
  }

  async function saveResult(attempt) {
    attempt.status = 'saving';
    updateSaveStatus();
    try {
      const response = await fetch('/results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: attempt.body,
        signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) throw new Error('SAVE_FAILED');
    } catch {
      attempt.status = 'failed';
      updateSaveStatus();
      return;
    }
    pendingSaves.delete(attempt.raceId);
    updateSaveStatus();
    await loadHistory();
  }

  retryButton.addEventListener('click', () => {
    const attempt = [...pendingSaves.values()].find((result) => result.status === 'failed');
    if (attempt) return saveResult(attempt);
  });

  function appendText(parent, tag, value) {
    const child = document.createElement(tag);
    child.textContent = value;
    parent.appendChild(child);
    return child;
  }

  const seconds = (time) => time.toFixed(2) + ' s';
  const finishTime = (time) => time === null ? 'Did not finish' : seconds(time);
  const historyDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  function historyRow(entry) {
    const row = document.createElement('li');
    const heading = document.createElement('div');
    heading.className = 'history-race';
    row.appendChild(heading);
    const winner = entry.players.find((player) => player.id === entry.winner);
    appendText(heading, 'strong', winner.name + ' won');
    const date = new Date(entry.completedAt);
    appendText(heading, 'time', historyDate.format(date)).dateTime = entry.completedAt;
    const results = document.createElement('dl');
    results.className = 'history-players';
    row.appendChild(results);
    for (const player of entry.players) {
      const line = document.createElement('div');
      results.appendChild(line);
      appendText(line, 'dt', player.name);
      appendText(line, 'dd', finishTime(player.finishTime));
    }
    return row;
  }

  async function loadHistory() {
    const request = ++historyRequest;
    historyButton.setAttribute('aria-disabled', 'true');
    historyList.setAttribute('aria-busy', 'true');
    setText(historyStatus, 'Loading race history…');
    try {
      const response = await fetch('/history?limit=20', { signal: AbortSignal.timeout(7000) });
      if (!response.ok) throw new Error('HISTORY_FAILED');
      const { entries } = await response.json();
      if (request !== historyRequest) return;
      historyList.replaceChildren(...entries.map(historyRow));
      setText(historyStatus, entries.length ? '' : 'No races saved yet.');
    } catch {
      if (request === historyRequest) setText(historyStatus, 'Could not load race history. Try Refresh history.');
    } finally {
      if (request === historyRequest) {
        historyButton.setAttribute('aria-disabled', 'false');
        historyList.setAttribute('aria-busy', 'false');
      }
    }
  }

  historyButton.addEventListener('click', () => {
    if (historyButton.getAttribute('aria-disabled') !== 'true') return loadHistory();
  });

  document.addEventListener('keydown', (event) => {
    if (menu.open) return;
    if (event.target.matches('input, textarea, select, summary')) return;
    if (event.target.matches('button') && ['Enter', 'Space'].includes(event.code)) return;
    if (event.code === 'Enter' && calibrating(game.getGameState().phase)) calibration.done = true; // Enter skips it.
    if (controller.keyDown(event.code)) event.preventDefault();
  });
  document.addEventListener('keyup', (event) => controller.keyUp(event.code));
  window.addEventListener('blur', () => controller.clearKeyboard());
  document.addEventListener('visibilitychange', () => {
    controller.clearKeyboard();
    controller.disconnect();
    hardwareAt = -Infinity;
    lastFrame = null;
    lastCommand = null;
    visibilityVersion++;
    updateConnection(performance.now());
  });

  function trace(context, points) {
    context.moveTo(...points[0]);
    for (const point of points.slice(1)) context.lineTo(...point);
    context.closePath();
  }

  function circle(context, x, y, radius, color) {
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
  }

  function paintCourse(context, view) {
    // A fixed seed keeps the texture identical each time the page opens.
    let seed = 9273;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const { width, height, outer, inner, starts, checkpoints } = TRACK;
    const grass = context.createLinearGradient(0, 0, width, height);
    grass.addColorStop(0, '#5f6940');
    grass.addColorStop(0.6, '#435536');
    grass.addColorStop(1, '#324630');
    context.fillStyle = grass;
    context.fillRect(view.left, view.top, view.width, view.height);
    for (let i = 0; i < 5000; i++) {
      const x = view.left + random() * view.width;
      const y = view.top + random() * view.height;
      context.fillStyle = i % 3 === 0 ? '#e4d19c15' : '#171f221b';
      context.fillRect(x, y, 1 + random() * 5, 1 + random() * 2);
    }

    context.save();
    context.beginPath();
    trace(context, outer);
    trace(context, inner);
    // The road mask follows exactly the boundaries used by the simulation.
    context.clip('evenodd');
    const dirt = context.createLinearGradient(40, 45, 730, 530);
    dirt.addColorStop(0, '#dab071');
    dirt.addColorStop(0.53, '#c19252');
    dirt.addColorStop(1, '#cda061');
    context.fillStyle = dirt;
    context.fillRect(0, 0, width, height);
    context.lineJoin = 'round';
    for (const [stroke, lineWidth] of [['#a2703c', 24], ['#b58249', 13], ['#60482f', 3]]) {
      context.strokeStyle = stroke;
      context.lineWidth = lineWidth;
      context.stroke();
    }
    for (const ratio of [0.37, 0.44, 0.56, 0.63]) {
      context.beginPath();
      trace(context, outer.map(([x, y], i) => [
        x + (inner[i][0] - x) * ratio, y + (inner[i][1] - y) * ratio,
      ]));
      context.setLineDash([26, 3, 51, 6, 118, 3, 49, 2]);
      context.strokeStyle = '#774c2a33';
      context.lineWidth = 2.6;
      context.stroke();
    }
    context.setLineDash([]);
    for (let i = 0; i < 5800; i++) {
      const x = random() * width;
      const y = random() * height;
      context.fillStyle = i % 4 === 0 ? '#fff0b965' : '#603c2a37';
      context.fillRect(x, y, 0.5 + random() * 3, 0.5 + random() * 1.4);
    }
    context.restore();

    // Place the tire barriers outside the drivable surface.
    for (const [points, side] of [[outer, -1], [inner, 1]]) {
      points.forEach(([x, y], index) => {
        const [nextX, nextY] = points[(index + 1) % points.length];
        const dx = nextX - x;
        const dy = nextY - y;
        const length = Math.hypot(dx, dy);
        const count = Math.min(7, Math.floor(length / 16));
        for (let i = 0; i < count; i++) {
          const distance = length * 0.5 + (i - (count - 1) / 2) * 12;
          const tx = x + (dx * distance - side * dy * 7) / length;
          const ty = y + (dy * distance + side * dx * 7) / length;
          circle(context, tx + 2, ty + 3, 6.4, '#19231884');
          circle(context, tx, ty, 5.8, '#222722');
          circle(context, tx, ty, 4.4, i % 3 === 0 ? '#78756a' : '#4b4c43');
          circle(context, tx + 0.4, ty + 0.3, 2.5, '#202320');
        }
      });
    }

    const trees = [
      [18, 26, 18], [42, 43, 23], [76, 27, 16], [100, 12, 13], [21, 76, 18],
      [139, 18, 15], [177, 16, 13], [214, 14, 16], [293, 14, 12], [500, 12, 17],
      [554, 16, 13], [618, 17, 16], [657, 15, 23], [706, 21, 19], [747, 17, 25],
      [779, 45, 22], [757, 68, 17], [781, 96, 23], [781, 149, 16], [778, 193, 12],
      [20, 134, 13], [13, 179, 16], [19, 230, 16], [15, 352, 19], [16, 429, 17],
      [23, 492, 21], [32, 531, 17], [16, 564, 24], [61, 554, 24], [77, 585, 17],
      [143, 585, 21], [210, 582, 15], [250, 580, 13], [530, 583, 15], [644, 584, 24],
      [681, 584, 22], [724, 572, 24], [752, 542, 18], [786, 553, 28], [785, 500, 24],
      [780, 456, 13], [785, 382, 15], [784, 258, 13],
      [231, 226, 18], [267, 222, 13], [223, 271, 14], [238, 314, 19], [232, 355, 17],
      [272, 375, 16], [300, 381, 15], [342, 383, 12], [437, 222, 13], [480, 225, 15],
      [520, 228, 17], [560, 234, 19], [578, 277, 14], [565, 327, 20], [570, 364, 13],
      [522, 377, 18], [448, 378, 13], [481, 382, 12],
    ];
    // Extend the landscape beyond the measured course on wider or taller screens.
    for (let y = Math.floor(view.top / 52) * 52; y < view.top + view.height; y += 52) {
      for (let x = Math.floor(view.left / 52) * 52; x < view.left + view.width; x += 52) {
        if (x > -52 && x < width && y > -52 && y < height) continue;
        trees.push([x + 10 + random() * 30, y + 10 + random() * 30, 12 + random() * 15]);
      }
    }
    for (const [x, y, radius] of trees) {
      circle(context, x + 5, y + 6, radius, '#17261b96');
      circle(context, x, y, radius, '#2a4931');
      for (let i = 0; i < 7; i++) {
        const angle = random() * Math.PI * 2;
        const offset = random() * radius * 0.55;
        circle(context, x + Math.cos(angle) * offset, y + Math.sin(angle) * offset,
          radius * (0.26 + random() * 0.21), ['#3d6037', '#55764a', '#65814c'][i % 3]);
      }
    }

    for (const { x, y } of starts) {
      context.strokeStyle = '#f8e4b48f';
      context.lineWidth = 2;
      context.strokeRect(x - 23, y - 14, 46, 28);
    }

    checkpoints.forEach(({ a, b }, index) => {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      context.save();
      context.translate(...a);
      context.rotate(Math.atan2(dy, dx));
      const length = Math.hypot(dx, dy);
      if (index === 0) {
        const squares = 20;
        for (let col = 0; col < squares; col++) {
          for (let row = 0; row < 3; row++) {
            context.fillStyle = (col + row) % 2 === 0 ? '#fff3da' : '#242821';
            context.fillRect(col * length / squares, row * 7 - 10.5, length / squares, 7);
          }
        }
      } else {
        context.strokeStyle = '#f0d397c4';
        context.lineWidth = 2;
        context.setLineDash([7, 9]);
        context.beginPath();
        context.moveTo(0, 0);
        context.lineTo(length, 0);
        context.stroke();
      }
      context.restore();
      const [labelX, labelY] = index === 0 ? [a[0], 24] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      context.fillStyle = '#3b3628';
      context.fillRect(labelX - (index === 0 ? 40 : 12), labelY - 10, index === 0 ? 80 : 24, 20);
      context.fillStyle = '#fff3da';
      context.font = 'bold 13px Arial, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(index === 0 ? 'FINISH' : String(index), labelX, labelY + 1);
    });
  }

  function resizeTrack() {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = course.width = Math.max(1, Math.round(canvas.clientWidth * density));
    canvas.height = course.height = Math.max(1, Math.round(canvas.clientHeight * density));
    scale = Math.min(course.width / TRACK.width, course.height / TRACK.height);
    offsetX = (course.width - TRACK.width * scale) / 2;
    offsetY = (course.height - TRACK.height * scale) / 2;
    const context = course.getContext('2d');
    context.setTransform(scale, 0, 0, scale, offsetX, offsetY);
    paintCourse(context, { left: -offsetX / scale, top: -offsetY / scale,
      width: course.width / scale, height: course.height / scale });
  }

  function paintCar(player, index) {
    pen.save();
    pen.translate(player.x, player.y);
    pen.rotate(player.angle);
    pen.fillStyle = '#26271fb3';
    pen.fillRect(-9, -5, 24, 15);
    pen.fillStyle = '#252723';
    for (const x of [-9, 5]) {
      pen.fillRect(x, -8, 5, 4);
      pen.fillRect(x, 4, 5, 4);
    }
    pen.beginPath();
    trace(pen, [[-11, -6], [6, -6], [11, -4], [12, 0], [11, 4], [6, 6], [-11, 6]]);
    pen.fillStyle = index === 0 ? '#c1372e' : '#323939';
    pen.fill();
    pen.strokeStyle = '#fff0c4';
    pen.lineWidth = 1.3;
    pen.stroke();
    pen.fillStyle = '#779096';
    pen.fillRect(3, -4, 3, 8);
    pen.fillRect(-8, -4, 2, 8);
    pen.fillStyle = '#f5e8cc';
    pen.fillRect(-5, -4, 7, 8);
    pen.fillStyle = '#272c27';
    pen.font = 'bold 7px Arial, sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(String(player.id), -1.5, 0.5);
    pen.restore();
  }

  function raceTime(elapsed) {
    const centiseconds = Math.floor(elapsed * 100 + 1e-8);
    const mins = Math.floor(centiseconds / 6000);
    const secs = Math.floor(centiseconds / 100) % 60;
    return String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0') + '.' +
      String(centiseconds % 100).padStart(2, '0');
  }

  function draw(state) {
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.drawImage(course, 0, 0);
    pen.setTransform(scale, 0, 0, scale, offsetX, offsetY);
    state.players.forEach((player, index) => {
      paintCar(player, index);
      const card = hud[index];
      const isResult = player.finishTime !== null || state.phase === 'FINISHED';
      setText(card.name, raceNames?.[index] || names[index].value.trim() || `Player ${player.id}`);
      setText(card.rank, player.position === 1 ? '1st' : '2nd');
      setText(card.laps, player.completedLaps + ' / ' + state.lapsToWin);
      card.result.hidden = !isResult;
      if (isResult) setText(card.finish, finishTime(player.finishTime));
    });

    const ongoing = state.phase === 'PLAYING';
    const winner = state.winner !== null;
    const canStart = state.phase === 'READY' || state.phase === 'FINISHED';
    let stage, title;
    if (state.phase === 'READY') {
      stage = 'ready';
      title = calibrating(state.phase) ? calibrationText() : 'Ready';
    } else if (state.phase === 'COUNTDOWN') {
      stage = title = String(RacingGame.countdownNumber(state));
    } else if (winner) {
      stage = ongoing ? 'winner' : 'finished';
      title = raceNames[state.winner - 1] + ' wins';
    } else if (state.elapsedTime < 0.9) {
      stage = 'go';
      title = 'GO';
    } else {
      stage = 'running';
      title = 'Racing';
    }
    if (raceCall.dataset.stage !== stage) raceCall.dataset.stage = stage;
    setText(phase, title);
    if (!canStart && document.activeElement === startButton) canvas.focus({ preventScroll: true });
    startButton.hidden = !canStart || calibrating(state.phase); // A joystick press is needed now.
    if (canStart) setText(startButton, state.phase === 'READY' ? 'Start race' : 'Race again');
    racePrompt.hidden = !canStart || !boardConnected || calibrating(state.phase);
    finishClock.hidden = !winner || !ongoing;
    if (winner && ongoing) setText(finishClock, Math.ceil(state.finishTimeRemaining) + ' s to finish');
    raceClock.hidden = state.phase === 'READY' || state.phase === 'COUNTDOWN';
    if (!raceClock.hidden) setText(raceClock, raceTime(state.elapsedTime));
    names.forEach((input) => { input.disabled = state.phase !== 'READY'; });
  }

  function updateConnection(now) {
    boardConnected = !document.hidden && now - hardwareAt < inputFreshnessMs;
    const status = boardConnected ? 'Connected' : 'Disconnected';
    const indicator = byId('board-status');
    if (indicator.dataset.connected !== String(boardConnected)) indicator.dataset.connected = String(boardConnected);
    setText(byId('connection'), status);
  }

  function frame(now) {
    if (!document.hidden) {
      const inputTime = performance.now(); // Match the clock used by the hardware poll.
      const inputs = controller.getInputs(inputTime);
      updateConnection(inputTime);
      // During calibration a joystick press chooses player 1 instead of starting.
      if (controller.consumeStart() && !menu.open && !calibrating(game.getGameState().phase)) start();
      const delta = lastFrame === null ? 0 : (now - lastFrame) / 1000;
      lastFrame = now;
      const state = game.updateGame(delta, inputs);
      draw(state);
      if (state.phase === 'FINISHED' && submittedRaceId !== raceId) {
        submittedRaceId = raceId;
        const attempt = { raceId, body: JSON.stringify(game.getRaceResult(raceId, raceNames)) };
        pendingSaves.set(raceId, attempt);
        void saveResult(attempt);
      }
    }
    requestAnimationFrame(frame);
  }

  async function pollHardware() {
    const version = visibilityVersion;
    try {
      if (document.hidden) return;
      const response = await fetch('/state', { signal: AbortSignal.timeout(800) });
      if (!response.ok) throw new Error('STATE_FAILED');
      const sample = await response.json();
      if (version !== visibilityVersion) return;
      const now = performance.now();
      const accepted = controller.acceptHardware(sample, now);
      hardwareAt = accepted ? now - sample.ageMs : -Infinity;
      updateConnection(now);
      if (accepted && calibrating(game.getGameState().phase)) calibrate(sample, now);
    } catch {
      if (version !== visibilityVersion) return;
      controller.disconnect();
      hardwareAt = -Infinity;
      updateConnection(performance.now());
    } finally {
      setTimeout(() => {
        pollHardware().catch((error) => console.error('Hardware polling failed:', error));
      }, 50);
    }
  }

  async function reportHardware() {
    try {
      if (document.hidden) return;
      const command = RacingGame.hardwareCommand(game.getGameState(), raceId);
      const now = performance.now();
      // Keep requests serial. When a request fails, send the latest state next.
      if (command !== lastCommand || now - lastReportAt > 1000) {
        lastCommand = command;
        lastReportAt = now;
        try {
          const response = await fetch('/command', { method: 'POST', body: command, signal: AbortSignal.timeout(800) });
          if (!response.ok) lastCommand = null;
        } catch {
          lastCommand = null;
        }
      }
    } finally {
      setTimeout(() => {
        reportHardware().catch((error) => console.error('Hardware reporting failed:', error));
      }, 100);
    }
  }

  new ResizeObserver(() => {
    resizeTrack();
    draw(game.getGameState());
  }).observe(canvas);
  resizeTrack();
  draw(game.getGameState());
  requestAnimationFrame(frame);
  pollHardware().catch((error) => console.error('Hardware polling failed:', error));
  reportHardware().catch((error) => console.error('Hardware reporting failed:', error));
  void loadHistory();
})();

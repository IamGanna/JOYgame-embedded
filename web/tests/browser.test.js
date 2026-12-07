// Execute the shipped browser scripts together without a DOM library dependency.
// This checks wiring and behavior; it is not a visual or real-browser test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const { validateResult } = require('../backend/results.js');

function harness({ reportFailures = 0, responses = [503, 201] } = {}) {
  const elements = new Map(), handlers = new Map(), timers = [];
  const noop = () => {};
  let activeElement;
  const gradient = { addColorStop: noop };
  const pen = new Proxy({}, {
    get: (_, property) => property.startsWith('create') ? () => gradient : noop,
    set: () => true,
  });
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: id === 'name1' ? 'Alice' : id === 'name2' ? 'Bob' : '', children: [], listeners: {},
      clientWidth: 1440, clientHeight: 900, open: false, disabled: false, hidden: false,
      attributes: {}, dataset: {}, textContent: '', validationMessage: '', matches: () => false,
      setCustomValidity(message) { this.validationMessage = message; },
      reportValidity() { return this.validationMessage === ''; },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      appendChild(child) { this.children.push(child); return child; },
      replaceChildren(...children) { this.children = children; },
      setAttribute(name, value) { this.attributes[name] = value; },
      getAttribute(name) { return this.attributes[name]; },
      focus() { activeElement = this; }, getContext: () => pen,
      showModal() { this.open = true; },
      close() { this.open = false; this.listeners.close?.(); },
    });
    return elements.get(id);
  }
  let now = 0, frame, liveGame, payload, hardwareState = { connected: false };
  let historyResponse = { entries: [] }, historyStatus = 200;
  const commands = [], savedBodies = [], backgroundErrors = [];
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const context = vm.createContext({ console: { ...console, error: (...args) => backgroundErrors.push(args) }, crypto: webcrypto, AbortSignal,
    ResizeObserver: class { observe() {} },
    performance: { now: () => now },
    requestAnimationFrame: (callback) => { frame = callback; },
    setTimeout: (callback) => { timers.push(callback); },
    document: { hidden: false, get activeElement() { return activeElement; },
      getElementById: element, createElement: () => element(`cell${elements.size}`),
      addEventListener: (name, callback) => handlers.set(name, callback) },
    window: { addEventListener: (name, callback) => handlers.set(name, callback) },
    fetch: async (url, options) => {
      if (url === '/state') return Response.json(hardwareState);
      if (url === '/command') { commands.push(options.body); return new Response('OK\n'); }
      if (url === '/history?limit=20') return Response.json(historyResponse, { status: historyStatus });
      assert.equal(url, '/results');
      payload = validateResult(JSON.parse(options.body));
      savedBodies.push(options.body);
      const status = responses.shift();
      return new Response(JSON.stringify(status === 503 ? { error: 'STORAGE_UNAVAILABLE' }
        : { raceId: payload.raceId, duplicate: status === 200 }), { status });
    },
  });
  for (const file of ['track.js', 'game.js', 'controller.js']) {
    const filename = path.join(__dirname, '../game', file);
    vm.runInContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  }
  const create = context.RacingGame.createGame;
  context.RacingGame.createGame = (...args) => { liveGame = create(...args); return liveGame; };
  const command = context.RacingGame.hardwareCommand;
  context.RacingGame.hardwareCommand = (...args) => {
    if (reportFailures > 0) { reportFailures--; throw new Error('Injected report failure'); }
    return command(...args);
  };
  const raceFile = path.join(__dirname, '../public/race.js');
  vm.runInContext(fs.readFileSync(raceFile, 'utf8'), context, { filename: raceFile });
  return { element, commands, savedBodies, handlers, backgroundErrors, settle,
    failNextReport() { reportFailures++; },
    get payload() { return payload; }, get game() { return liveGame; }, get activeElement() { return activeElement; },
    pressStart() {
      this.key('Enter'); this.tick(); this.key('Enter', false);
    },
    tick(frameDelay = 0) { now += 1000 / 60; frame(now - frameDelay); },
    advance(ms) { now += ms; },
    setHardware(state) { hardwareState = state; },
    setHistory(response, status = 200) { historyResponse = response; historyStatus = status; },
    setHidden(hidden) { context.document.hidden = hidden; handlers.get('visibilitychange')(); },
    key(code, down = true, target = element('track')) {
      handlers.get(down ? 'keydown' : 'keyup')({ code, target, preventDefault: noop });
    },
    async runTimers() {
      for (const callback of timers.splice(0)) await callback();
      await settle();
    },
  };
}

// Sends one board sample, then the same sample again after the calibration hold time.
async function hold(h, positions, presses = [0, 0]) {
  h.setHardware({ connected: true, ageMs: 0, positions, presses });
  await h.runTimers();
  h.advance(250);
  await h.runTimers();
  h.tick();
}

// Joystick 1 is player 1. Both joysticks send their directions as they are.
async function calibrate(h) {
  await hold(h, ['CENTER', 'CENTER']);
  await hold(h, ['PRESS', 'CENTER'], [1, 0]);
  await hold(h, ['CENTER', 'CENTER'], [1, 0]);
  for (const joystick of [0, 1]) {
    for (const push of ['UP', 'DOWN', 'LEFT', 'RIGHT']) {
      const positions = ['CENTER', 'CENTER'];
      positions[joystick] = push;
      await hold(h, positions, [1, 0]);
      await hold(h, ['CENTER', 'CENTER'], [1, 0]);
    }
  }
}

test('startup reporting failures are handled and retried without stopping the game', async () => {
  const h = harness({ reportFailures: 1 });
  // Allow startup promises to settle, including any unhandled rejection.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.backgroundErrors.length, 1);
  assert.equal(h.backgroundErrors[0][1].message, 'Injected report failure');
  h.pressStart();
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
  await h.runTimers();
  assert.match(h.commands.at(-1), /^RACE:[0-9a-f-]{36}:3$/);
});

test('reporting failures in later timer callbacks are handled and polling continues', async () => {
  const h = harness();
  await new Promise((resolve) => setImmediate(resolve));
  h.failNextReport();
  await h.runTimers();
  assert.equal(h.backgroundErrors.length, 1);
  assert.equal(h.backgroundErrors[0][1].message, 'Injected report failure');
  h.pressStart();
  await h.runTimers();
  assert.match(h.commands.at(-1), /^RACE:[0-9a-f-]{36}:3$/);
});

test('a fresh joystick press starts the race when the frame timestamp predates the poll', async () => {
  const h = harness();
  await new Promise((resolve) => setImmediate(resolve));
  await calibrate(h);
  h.advance(10);
  h.setHardware({ connected: true, ageMs: 0, positions: ['PRESS', 'CENTER'], presses: [2, 0] });
  await h.runTimers();
  h.tick(20);
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
});

test('hardware reports pause while hidden and resend the current state when visible', async () => {
  const h = harness();
  await new Promise((resolve) => setImmediate(resolve));
  h.pressStart();
  await h.runTimers();
  const countdown = h.commands[1];
  assert.match(countdown, /^RACE:[0-9a-f-]{36}:3$/);
  assert.deepEqual(h.commands, ['READY', countdown]);

  h.setHidden(true);
  h.advance(1100);
  await h.runTimers();
  assert.deepEqual(h.commands, ['READY', countdown]);

  h.setHidden(false);
  await h.runTimers();
  h.setHidden(true);
  h.setHidden(false);
  await h.runTimers();
  assert.deepEqual(h.commands, ['READY', countdown, countdown, countdown]);
});

test('a name rejected by the results API must be corrected before the countdown', () => {
  const h = harness();
  const name = h.element('name2');
  name.value = 'B\u200Bob';
  h.pressStart();
  assert.equal(h.game.getGameState().phase, 'READY');
  assert.ok(name.validationMessage);
  assert.equal(h.element('race-menu').open, true);
  assert.equal(h.activeElement, name);

  name.value = 'บ๊อบ';
  name.listeners.input();
  assert.equal(name.validationMessage, '');
  h.element('close-menu').listeners.click();
  h.pressStart();
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
});

test('keyboard start, two-player controls, blur and drawer reset work together', async () => {
  const h = harness();
  assert.equal(h.element('phase').textContent, 'Ready');
  h.key('Enter');
  for (const count of ['3', '2', '1', 'GO']) {
    h.tick();
    assert.equal(h.element('phase').textContent, count);
    if (count !== 'GO') assert.equal(h.element('race-call').dataset.stage, count);
    for (let i = 0; i < 119; i++) h.tick(); // Each number lasts 2 seconds.
  }
  h.key('Enter', false);
  h.key('KeyW');
  h.key('ArrowUp');
  for (let i = 0; i < 30; i++) h.tick();
  const [a, b] = h.game.getGameState().players;
  assert.ok(a.speed > 0 && b.speed > 0);
  h.handlers.get('blur')();
  for (let i = 0; i < 30; i++) h.tick();
  assert.ok(h.game.getGameState().players[0].speed < a.speed);
  h.element('open-menu').listeners.click();
  h.element('reset').listeners.click(); h.tick();
  assert.equal(h.element('phase').textContent, 'Ready');
  assert.equal(h.game.getGameState().elapsedTime, 0);
  await h.runTimers();
  assert.ok(h.commands.includes('READY'));
  assert.equal(h.backgroundErrors.length, 0);
});

test('the drawer traps start input, closes, and restores keyboard focus to its menu button', () => {
  const h = harness();
  const menu = h.element('race-menu');
  const trigger = h.element('open-menu');
  trigger.listeners.click();
  assert.equal(menu.open, true);
  assert.equal(trigger.attributes['aria-expanded'], 'true');
  assert.equal(h.activeElement, h.element('close-menu'));
  h.pressStart();
  assert.equal(h.game.getGameState().phase, 'READY');
  menu.close(); // The browser uses this close event for Escape as well.
  assert.equal(trigger.attributes['aria-expanded'], 'false');
  assert.equal(h.activeElement, trigger);
  h.pressStart();
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
});

test('the start button begins the countdown after the menu closes and moves focus to the track', () => {
  const h = harness();
  h.element('open-menu').listeners.click();
  h.element('close-menu').listeners.click();
  const start = h.element('start-race');
  assert.equal(start.hidden, false);
  start.focus();
  start.listeners.click?.();
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
  assert.equal(start.hidden, true);
  assert.equal(h.activeElement, h.element('track'));
});

function driveToWinner(h) {
  for (let i = 0; i < 181; i++) h.tick();
  const route = [[610, 120], [680, 210], [680, 390], [610, 480], [190, 480], [120, 390], [120, 210], [190, 120]];
  let next = 0;
  for (let i = 0; i < 60 * 100 && h.game.getGameState().winner === null; i++) {
    const p = h.game.getGameState().players[0];
    if (Math.hypot(p.x - route[next][0], p.y - route[next][1]) < 65) next = (next + 1) % route.length;
    const wanted = Math.atan2(route[next][1] - p.y, route[next][0] - p.x) - p.angle;
    const error = Math.atan2(Math.sin(wanted), Math.cos(wanted));
    h.key('KeyW', p.speed < 100);
    h.key('KeyA', error < -0.06); h.key('KeyD', error > 0.06);
    h.tick();
  }
}

test('browser waits through the finish window, then automatically saves once and retries the same result', async () => {
  const h = harness();
  await h.settle();
  h.key('Enter'); h.tick(); h.key('Enter', false);
  driveToWinner(h);
  assert.equal(h.game.getGameState().phase, 'PLAYING');
  assert.equal(h.element('phase').textContent, 'Alice wins');
  assert.match(h.element('finish-clock').textContent, /30/);
  assert.equal(h.savedBodies.length, 0);
  await h.runTimers();
  assert.match(h.commands.at(-1), /^RACE:[0-9a-f-]{36}:WIN1$/);
  for (let i = 0; i < 1802; i++) h.tick();
  await h.settle();
  assert.equal(h.game.getGameState().phase, 'FINISHED');
  assert.equal(h.element('finish2').textContent, 'Did not finish');
  assert.equal(h.savedBodies.length, 1);
  assert.equal(h.element('retry-result').hidden, false);
  assert.match(h.element('result').textContent, /could not save/i);
  await h.element('retry-result').listeners.click();
  assert.match(h.element('result').textContent, /saved to race history/i);
  assert.equal(h.element('retry-result').hidden, true);
  h.tick();
  assert.equal(h.savedBodies.length, 2);
  assert.equal(h.savedBodies[0], h.savedBodies[1]);
  assert.equal(h.payload.players[0].name, 'Alice');
  assert.equal(h.payload.players[1].finishTime, null);
  await h.runTimers();
  assert.equal(h.commands.at(-1), `RACE:${h.payload.raceId}:END1`);
  assert.equal(h.backgroundErrors.length, 0);
  h.key('Enter', true); h.tick();
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
});

test('a later automatic save does not replace an earlier failed result', async () => {
  const h = harness({ responses: [503, 201, 201] });
  await h.settle();
  for (let race = 0; race < 2; race++) {
    h.pressStart();
    driveToWinner(h);
    h.key('KeyW', false); h.key('KeyA', false); h.key('KeyD', false);
    for (let i = 0; i < 1802; i++) h.tick();
    await h.settle();
    assert.equal(h.game.getGameState().phase, 'FINISHED');
  }
  assert.equal(h.savedBodies.length, 2);
  assert.notEqual(JSON.parse(h.savedBodies[0]).raceId, JSON.parse(h.savedBodies[1]).raceId);
  assert.equal(h.element('retry-result').hidden, false);
  await h.element('retry-result').listeners.click();
  assert.equal(h.savedBodies[2], h.savedBodies[0]);
  assert.equal(h.element('retry-result').hidden, true);
});

test('the board is calibrated before the first race: who is player 1 and what each push means', async () => {
  const h = harness();
  await h.settle();
  await hold(h, ['CENTER', 'CENTER']);
  assert.equal(h.element('phase').textContent, 'Player 1: press your joystick');
  await hold(h, ['CENTER', 'PRESS'], [0, 1]);
  assert.equal(h.element('phase').textContent, 'Player 1: let go of the joystick');
  await hold(h, ['CENTER', 'CENTER'], [0, 1]);
  assert.equal(h.element('phase').textContent, 'Player 1: push UP');
  assert.equal(h.game.getGameState().phase, 'READY', 'the choosing press does not start a race');
  // A slip shorter than the hold time is not learned.
  h.setHardware({ connected: true, ageMs: 0, positions: ['CENTER', 'DOWN'], presses: [0, 1] });
  await h.runTimers();
  h.advance(60);
  await hold(h, ['CENTER', 'CENTER'], [0, 1]);
  assert.equal(h.element('phase').textContent, 'Player 1: push UP', 'a short slip is ignored');
  // Player 1 holds joystick 2 sideways, so a real UP is sent as LEFT.
  for (const push of ['LEFT', 'RIGHT', 'DOWN', 'UP']) {
    await hold(h, ['CENTER', push], [0, 1]);
    await hold(h, ['CENTER', 'CENTER'], [0, 1]);
  }
  assert.equal(h.element('phase').textContent, 'Player 2: push UP');
  await hold(h, ['UP', 'CENTER'], [0, 1]);
  await hold(h, ['CENTER', 'CENTER'], [0, 1]);
  await hold(h, ['UP', 'CENTER'], [0, 1]);
  assert.equal(h.element('phase').textContent, 'Player 2: push DOWN', 'the same push is not learned twice');
  for (const push of ['DOWN', 'LEFT', 'RIGHT']) {
    await hold(h, ['CENTER', 'CENTER'], [0, 1]);
    await hold(h, [push, 'CENTER'], [0, 1]);
  }
  await hold(h, ['CENTER', 'CENTER'], [0, 1]);
  assert.equal(h.element('phase').textContent, 'Ready');
  await hold(h, ['PRESS', 'CENTER'], [1, 1]);
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
  for (let i = 0; i < 363; i++) h.tick();
  h.setHardware({ connected: true, ageMs: 0, positions: ['UP', 'LEFT'], presses: [1, 1] });
  await h.runTimers();
  for (let i = 0; i < 30; i++) h.tick();
  const [first, second] = h.game.getGameState().players;
  assert.ok(first.speed > 0, 'player 1 (joystick 2, sideways) accelerates');
  assert.ok(second.speed > 0, 'player 2 (joystick 1) accelerates');
});

test('the start button is hidden during calibration, Enter skips it, and the page counts 3, 2, 1 for two seconds each', async () => {
  const h = harness();
  await h.settle();
  await hold(h, ['CENTER', 'CENTER']);
  assert.equal(h.element('phase').textContent, 'Player 1: press your joystick');
  assert.equal(h.element('start-race').hidden, true);
  h.key('Enter');
  h.tick();
  h.key('Enter', false);
  assert.equal(h.element('phase').textContent, '3');
  for (let i = 0; i < 115; i++) h.tick();
  assert.equal(h.element('phase').textContent, '3');
  for (let i = 0; i < 10; i++) h.tick();
  assert.equal(h.element('phase').textContent, '2');
  for (let i = 0; i < 240; i++) h.tick();
  assert.equal(h.game.getGameState().phase, 'PLAYING');
  h.element('reset').listeners.click();
  await hold(h, ['CENTER', 'CENTER']);
  assert.equal(h.element('phase').textContent, 'Ready', 'no calibration after a race has started');
});

test('live board status expires and fresh joystick inputs move the two cars independently', async () => {
  const h = harness();
  await h.settle();
  assert.equal(h.element('connection').textContent, 'Disconnected');
  h.pressStart();
  for (let i = 0; i < 363; i++) h.tick();
  h.setHardware({ connected: true, ageMs: 10, positions: ['UP', 'DOWN'], presses: [0, 0] });
  await h.runTimers();
  for (let i = 0; i < 30; i++) h.tick();
  const [a, b] = h.game.getGameState().players;
  assert.ok(a.speed > 0 && b.speed < 0);
  assert.equal(h.element('connection').textContent, 'Connected');
  h.advance(1000);
  h.tick();
  assert.equal(h.element('connection').textContent, 'Disconnected');
});

test('race history shows empty, failed refresh, and newest races with both results', async () => {
  const h = harness();
  assert.match(h.element('history-status').textContent, /loading/i);
  await h.settle();
  assert.match(h.element('history-status').textContent, /no races/i);
  h.setHistory({ error: 'STORAGE_UNAVAILABLE' }, 503);
  await h.element('refresh-history').listeners.click();
  assert.match(h.element('history-status').textContent, /could not load/i);
  const players = [{ id: 1, name: 'Alice', finishTime: 60.12 }, { id: 2, name: 'Bob', finishTime: null }];
  h.setHistory({ entries: [
    { raceId: 'newer', completedAt: '2026-12-06T10:00:00Z', winner: 1, players },
    { raceId: 'older', completedAt: '2026-12-06T09:00:00Z', winner: 2, players: [
      { id: 1, name: 'Chen', finishTime: 75 }, { id: 2, name: 'Dara', finishTime: 62 },
    ] },
  ] });
  await h.element('refresh-history').listeners.click();
  const [newer, older] = h.element('race-history').children;
  const visibleText = (item) => [item.textContent, ...item.children.map(visibleText)].join(' ');
  assert.match(visibleText(newer), /Alice won.*Alice.*60.12 s.*Bob.*Did not finish/);
  assert.match(visibleText(older), /Dara won.*Chen.*75.00 s.*Dara.*62.00 s/);
});

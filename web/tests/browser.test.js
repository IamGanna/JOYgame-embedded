// Execute the shipped browser scripts together without a DOM library dependency.
// This checks wiring and behavior; it is not a visual or real-browser test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const { validateResult } = require('../backend/results.js');

function harness({ reportFailures = 0 } = {}) {
  const elements = new Map(), handlers = new Map(), timers = [];
  const noop = () => {};
  const pen = new Proxy({}, { get: () => noop, set: () => true });
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      value: id === 'name1' ? 'Alice' : id === 'name2' ? 'Bob' : '', children: [], listeners: {},
      disabled: false, textContent: '', validationMessage: '', matches: () => false,
      setCustomValidity(message) { this.validationMessage = message; },
      reportValidity() { return this.validationMessage === ''; },
      addEventListener(name, callback) { this.listeners[name] = callback; },
      appendChild(child) { this.children.push(child); return child; }, getContext: () => pen,
    });
    return elements.get(id);
  }
  let now = 0, frame, liveGame, payload, hardwareState = { connected: false };
  const commands = [], savedIds = [], responses = [503, 201, 200], backgroundErrors = [];
  const context = vm.createContext({ console: { ...console, error: (...args) => backgroundErrors.push(args) }, crypto: webcrypto, AbortSignal,
    performance: { now: () => now },
    requestAnimationFrame: (callback) => { frame = callback; },
    setTimeout: (callback) => { timers.push(callback); },
    document: { hidden: false, getElementById: element, createElement: () => element(`cell${elements.size}`),
      addEventListener: (name, callback) => handlers.set(name, callback) },
    window: { addEventListener: (name, callback) => handlers.set(name, callback) },
    fetch: async (url, options) => {
      if (url === '/state') return Response.json(hardwareState);
      if (url === '/command') { commands.push(options.body); return new Response('OK\n'); }
      assert.equal(url, '/results');
      payload = validateResult(JSON.parse(options.body));
      savedIds.push(payload.raceId);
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
  return { element, commands, savedIds, handlers, backgroundErrors,
    failNextReport() { reportFailures++; },
    get payload() { return payload; }, get game() { return liveGame; },
    tick(frameDelay = 0) { now += 1000 / 60; frame(now - frameDelay); },
    advance(ms) { now += ms; },
    setHardware(state) { hardwareState = state; },
    setHidden(hidden) { context.document.hidden = hidden; handlers.get('visibilitychange')(); },
    key(code, down = true, target = element('track')) {
      handlers.get(down ? 'keydown' : 'keyup')({ code, target, preventDefault: noop });
    },
    async runTimers() {
      for (const callback of timers.splice(0)) await callback();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

test('startup reporting failures are handled and retried without stopping the game', async () => {
  const h = harness({ reportFailures: 1 });
  // Allow startup promises to settle, including any unhandled rejection.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.backgroundErrors.length, 1);
  assert.equal(h.backgroundErrors[0][1].message, 'Injected report failure');
  h.element('start').listeners.click(); h.tick();
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
  await h.runTimers();
  assert.ok(h.commands.includes('PLAY:0'));
});

test('reporting failures in later timer callbacks are handled and polling continues', async () => {
  const h = harness();
  await new Promise((resolve) => setImmediate(resolve));
  h.failNextReport();
  await h.runTimers();
  assert.equal(h.backgroundErrors.length, 1);
  assert.equal(h.backgroundErrors[0][1].message, 'Injected report failure');
  h.element('start').listeners.click(); h.tick();
  await h.runTimers();
  assert.ok(h.commands.includes('PLAY:0'));
});

test('a fresh joystick press starts the race when the frame timestamp predates the poll', async () => {
  const h = harness();
  await new Promise((resolve) => setImmediate(resolve));
  h.setHardware({ connected: true, ageMs: 0, positions: ['CENTER', 'CENTER'], presses: [0, 0] });
  await h.runTimers();
  h.tick();
  h.advance(10);
  h.setHardware({ connected: true, ageMs: 0, positions: ['PRESS', 'CENTER'], presses: [1, 0] });
  await h.runTimers();
  h.tick(20);
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
});

test('hardware reports pause while hidden and resend the current state when visible', async () => {
  const h = harness();
  await new Promise((resolve) => setImmediate(resolve));
  h.element('start').listeners.click();
  await h.runTimers();
  assert.deepEqual(h.commands, ['READY', 'PLAY:0']);

  h.setHidden(true);
  h.advance(1100);
  await h.runTimers();
  assert.deepEqual(h.commands, ['READY', 'PLAY:0']);

  h.setHidden(false);
  await h.runTimers();
  h.setHidden(true);
  h.setHidden(false);
  await h.runTimers();
  assert.deepEqual(h.commands, ['READY', 'PLAY:0', 'PLAY:0', 'PLAY:0']);
});

test('a name rejected by the results API must be corrected before the countdown', () => {
  const h = harness();
  const name = h.element('name2');
  name.value = 'B\u200Bob';
  h.element('start').listeners.click();
  assert.equal(h.game.getGameState().phase, 'READY');
  assert.ok(name.validationMessage);

  name.value = 'บ๊อบ';
  name.listeners.input();
  assert.equal(name.validationMessage, '');
  h.element('start').listeners.click();
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
});

test('browser globals, start button, two-player keyboard, blur and reset work together', async () => {
  const h = harness();
  assert.equal(h.element('phase').textContent, 'READY');
  h.element('start').listeners.click();
  for (let i = 0; i < 183; i++) h.tick();
  assert.equal(h.element('phase').textContent, 'PLAYING');
  // A focused start button must not swallow WASD or arrow movement.
  h.key('KeyW', true, { matches: (selector) => selector === 'button' });
  h.key('ArrowUp');
  for (let i = 0; i < 30; i++) h.tick();
  const [a, b] = h.game.getGameState().players;
  assert.ok(a.speed > 0 && b.speed > 0);
  assert.ok(h.element('players').children[0].children[4].textContent !== '0.0');
  h.handlers.get('blur')();
  for (let i = 0; i < 30; i++) h.tick();
  assert.ok(h.game.getGameState().players[0].speed < a.speed);
  h.element('reset').listeners.click(); h.tick();
  assert.equal(h.element('phase').textContent, 'READY');
  assert.equal(h.game.getGameState().elapsedTime, 0);
  await h.runTimers();
  assert.ok(h.commands.includes('READY'));
  assert.equal(h.backgroundErrors.length, 0);
});

test('browser harness drives a race, builds valid results, and retries the same ID after storage failure', async () => {
  const h = harness();
  h.key('Enter'); h.tick(); h.key('Enter', false);
  for (let i = 0; i < 181; i++) h.tick();
  const route = [[610, 120], [680, 210], [680, 390], [610, 480], [190, 480], [120, 390], [120, 210], [190, 120]];
  let next = 0;
  for (let i = 0; i < 60 * 100 && h.game.getGameState().phase !== 'FINISHED'; i++) {
    const p = h.game.getGameState().players[0];
    if (Math.hypot(p.x - route[next][0], p.y - route[next][1]) < 65) next = (next + 1) % route.length;
    const wanted = Math.atan2(route[next][1] - p.y, route[next][0] - p.x) - p.angle;
    const error = Math.atan2(Math.sin(wanted), Math.cos(wanted));
    h.key('KeyW', p.speed < 100);
    h.key('KeyA', error < -0.06); h.key('KeyD', error > 0.06);
    h.tick();
  }
  assert.equal(h.game.getGameState().phase, 'FINISHED');
  assert.equal(h.element('phase').textContent, 'FINISHED: Player 1 wins');
  assert.equal(h.element('save').disabled, false);
  await h.element('save').listeners.click();
  assert.ok(h.element('result').textContent.includes('STORAGE_UNAVAILABLE'));
  await h.element('save').listeners.click();
  assert.ok(h.element('result').textContent.startsWith('Saved race'));
  await h.element('save').listeners.click();
  assert.ok(h.element('result').textContent.startsWith('Already saved'));
  assert.equal(new Set(h.savedIds).size, 1);
  assert.equal(h.payload.players[0].name, 'Alice');
  assert.equal(h.payload.players[1].finishTime, null);
  await h.runTimers();
  assert.ok(h.commands.includes('OVER:3'));
  assert.equal(h.backgroundErrors.length, 0);
  h.key('Enter', true); h.tick();
  assert.equal(h.game.getGameState().phase, 'COUNTDOWN');
});

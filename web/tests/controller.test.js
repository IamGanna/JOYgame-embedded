const test = require('node:test');
const assert = require('node:assert/strict');
const { createController } = require('../game/controller.js');
const message = (positions = ['CENTER', 'CENTER'], presses = [0, 0]) => ({ connected: true, positions, presses, ageMs: 0 });

test('keyboard controls both cars independently, including simultaneous steering', () => {
  const c = createController();
  c.keyDown('KeyW'); c.keyDown('KeyA'); c.keyDown('ArrowDown'); c.keyDown('ArrowRight');
  assert.deepEqual(c.getInputs(0), [{ throttle: 1, brake: 0, steer: -1 }, { throttle: 0, brake: 1, steer: 1 }]);
  c.keyUp('KeyA'); c.keyDown('KeyS');
  assert.equal(c.getInputs(0)[0].steer, 0);
  c.clearKeyboard();
  assert.deepEqual(c.getInputs(0), [{ throttle: 0, brake: 0, steer: 0 }, { throttle: 0, brake: 0, steer: 0 }]);
});

test('current joystick position returns to neutral; remembered directions are ignored', () => {
  const c = createController();
  c.acceptHardware(message(['UP', 'LEFT']), 0);
  assert.deepEqual(c.getInputs(10), [{ throttle: 1, brake: 0, steer: 0 }, { throttle: 0, brake: 0, steer: -1 }]);
  c.acceptHardware({ ...message(), directions: ['UP', 'LEFT'] }, 20);
  assert.equal(c.getInputs(20)[0].throttle, 0);
  assert.equal(c.getInputs(20)[1].steer, 0);
});

test('press counters and Enter emit one start request, without replay on reconnect', () => {
  const c = createController();
  c.acceptHardware(message(['PRESS', 'CENTER'], [3, 0]), 0);
  assert.equal(c.consumeStart(), false);
  c.acceptHardware(message(['PRESS', 'CENTER'], [4, 0]), 10);
  assert.equal(c.consumeStart(), true);
  c.acceptHardware(message(['PRESS', 'CENTER'], [4, 0]), 20);
  assert.equal(c.consumeStart(), false);
  c.keyDown('Enter'); c.keyDown('Enter');
  assert.equal(c.consumeStart(), true);
  assert.equal(c.consumeStart(), false);
  c.keyDown('Enter');
  assert.equal(c.consumeStart(), false);
  c.keyUp('Enter'); c.keyDown('Enter');
  assert.equal(c.consumeStart(), true);
  c.disconnect();
  c.acceptHardware(message(['PRESS', 'CENTER'], [5, 0]), 30);
  assert.equal(c.consumeStart(), false);
});

test('stale data, server failure, and disconnect clear hardware without clearing keyboard', () => {
  const c = createController();
  c.acceptHardware(message(['UP', 'UP']), 0);
  c.keyDown('ArrowLeft');
  assert.equal(c.getInputs(1000)[0].throttle, 0);
  assert.equal(c.getInputs(1000)[1].steer, -1);
  c.acceptHardware(message(['UP', 'UP']), 1001);
  c.disconnect();
  assert.equal(c.getInputs(1002)[0].throttle, 0);
  c.acceptHardware(message(['UP', 'UP']), 1003);
  assert.equal(c.acceptHardware({ ...message(), connected: false }, 1004), false);
  assert.equal(c.getInputs(1004)[0].throttle, 0);
  assert.equal(c.acceptHardware({ ...message(['UP', 'UP']), ageMs: 1500 }, 2000), false);
});

test('malformed hardware data fails closed', () => {
  for (const invalid of [null, {}, { ...message(), positions: ['UP', 'BAD'] },
    { ...message(), presses: [-1, 0] }, { ...message(), presses: [Infinity, 0] },
    { ...message(), positions: ['UP'] }, { ...message(), ageMs: undefined }]) {
    const c = createController();
    c.acceptHardware(message(['UP', 'UP']), 0);
    assert.equal(c.acceptHardware(invalid, 1), false);
    assert.equal(c.getInputs(1)[0].throttle, 0);
  }
});

test('disconnect drops pending hardware presses without losing a keyboard start', () => {
  const c = createController();
  c.acceptHardware(message(), 0);
  c.acceptHardware(message(['PRESS', 'CENTER'], [1, 0]), 10);
  c.disconnect();
  assert.equal(c.consumeStart(), false);
  c.keyDown('Enter'); c.getInputs(20);
  assert.equal(c.consumeStart(), true);
});

test('assignment and calibrated directions are supported; keyboard overrides one player', () => {
  const c = createController({ joystickOf: [1, 0], meanings: [{ LEFT: 'UP' }, {}] });
  c.acceptHardware(message(['DOWN', 'LEFT']), 0);
  assert.deepEqual(c.getInputs(0), [{ throttle: 1, brake: 0, steer: 0 }, { throttle: 0, brake: 1, steer: 0 }]);
  c.keyDown('KeyD');
  assert.deepEqual(c.getInputs(0), [{ throttle: 0, brake: 0, steer: 1 }, { throttle: 0, brake: 1, steer: 0 }]);
});

test('each player can use an independent directional mapping with swapped joysticks', () => {
  const c = createController({ joystickOf: [1, 0], meanings: [
    { LEFT: 'UP', RIGHT: 'DOWN', UP: 'RIGHT', DOWN: 'LEFT' },
    { LEFT: 'DOWN', RIGHT: 'UP', UP: 'LEFT', DOWN: 'RIGHT' },
  ] });
  const cases = [
    [['RIGHT', 'LEFT'], [{ throttle: 1, brake: 0, steer: 0 }, { throttle: 1, brake: 0, steer: 0 }]],
    [['LEFT', 'RIGHT'], [{ throttle: 0, brake: 1, steer: 0 }, { throttle: 0, brake: 1, steer: 0 }]],
    [['DOWN', 'UP'], [{ throttle: 0, brake: 0, steer: 1 }, { throttle: 0, brake: 0, steer: 1 }]],
    [['UP', 'DOWN'], [{ throttle: 0, brake: 0, steer: -1 }, { throttle: 0, brake: 0, steer: -1 }]],
    [['CENTER', 'PRESS'], [{ throttle: 0, brake: 0, steer: 0 }, { throttle: 0, brake: 0, steer: 0 }]],
  ];
  for (const [positions, expected] of cases) {
    c.acceptHardware(message(positions), 0);
    assert.deepEqual(c.getInputs(0), expected);
  }
});

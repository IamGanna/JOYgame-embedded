// Input state only. A UI forwards keyboard events and GET /state responses here.
(function (root) {
  'use strict';
  const POSITIONS = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'CENTER', 'PRESS'];
  const KEYS = { KeyW: [0, 'throttle'], KeyS: [0, 'brake'], KeyA: [0, 'left'], KeyD: [0, 'right'],
    ArrowUp: [1, 'throttle'], ArrowDown: [1, 'brake'], ArrowLeft: [1, 'left'], ArrowRight: [1, 'right'] };
  const neutral = () => ({ throttle: 0, brake: 0, steer: 0 });

  function createController({ staleAfterMs = 1000, joystickOf = [0, 1], meanings = [{}, {}] } = {}) {
    if (!Number.isFinite(staleAfterMs) || staleAfterMs <= 0
      || joystickOf.length !== 2 || ![0, 1].every((n) => joystickOf.includes(n))) throw new Error('Invalid controller options');
    joystickOf = [...joystickOf];
    meanings = meanings.map((m) => ({ ...m }));
    const held = new Set();
    let hardware = null, receivedAt = -Infinity, lastPresses = null;
    let keyboardStart = false, hardwareStart = false;

    function disconnect() {
      hardware = null;
      receivedAt = -Infinity;
      lastPresses = null;
      hardwareStart = false;
    }

    function acceptHardware(state, nowMs) {
      if (!Number.isFinite(nowMs) || state?.connected !== true
        || !Array.isArray(state.positions) || state.positions.length !== 2
        || !state.positions.every((p) => POSITIONS.includes(p))
        || !Array.isArray(state.presses) || state.presses.length !== 2
        || !state.presses.every((n) => Number.isSafeInteger(n) && n >= 0)
        || !Number.isFinite(state.ageMs) || state.ageMs < 0 || state.ageMs >= staleAfterMs) {
        disconnect();
        return false;
      }
      // The first response establishes a baseline, avoiding replayed old presses.
      if (lastPresses && state.presses.some((n, i) => n > lastPresses[i])) hardwareStart = true;
      lastPresses = [...state.presses];
      hardware = [...state.positions];
      receivedAt = nowMs - state.ageMs;
      return true;
    }

    function keyDown(code) {
      if (code !== 'Enter' && !KEYS[code]) return false;
      if (code === 'Enter' && !held.has(code)) keyboardStart = true;
      held.add(code);
      return true;
    }
    function keyUp(code) { held.delete(code); }
    function clearKeyboard() { held.clear(); keyboardStart = false; }

    function getInputs(nowMs) {
      if (!Number.isFinite(nowMs)) throw new TypeError('nowMs must be a monotonic timestamp');
      if (nowMs - receivedAt >= staleAfterMs || nowMs < receivedAt) disconnect();
      const result = [neutral(), neutral()];
      for (const code of held) {
        const key = KEYS[code];
        if (!key) continue;
        const [player, action] = key;
        if (action === 'left') result[player].steer--;
        else if (action === 'right') result[player].steer++;
        else result[player][action] = 1;
      }
      // A player's held keyboard keys override that player's hardware only.
      if (hardware) result.forEach((input, player) => {
        if ([...held].some((code) => KEYS[code]?.[0] === player)) return;
        const raw = hardware[joystickOf[player]];
        const position = meanings[player]?.[raw] || raw;
        input.throttle = position === 'UP' ? 1 : 0;
        input.brake = position === 'DOWN' ? 1 : 0;
        input.steer = position === 'LEFT' ? -1 : position === 'RIGHT' ? 1 : 0;
      });
      return result;
    }

    function consumeStart() {
      const requested = keyboardStart || hardwareStart;
      keyboardStart = hardwareStart = false;
      return requested;
    }
    return { acceptHardware, disconnect, keyDown, keyUp, clearKeyboard, getInputs, consumeStart };
  }
  const api = { createController };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RacingController = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

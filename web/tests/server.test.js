// Acts as the ESP32 and the web page, so the server can be checked without the boards.
// Run: node --test
const test = require('node:test');
const assert = require('node:assert');
const server = require('../server.js');

let baseUrl;

test.before(async () => {
  // Port 0 picks any free port, so the test works while the real server runs.
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

async function post(path, body) {
  const res = await fetch(baseUrl + path, { method: 'POST', body });
  return { status: res.status, text: await res.text() };
}

async function getState() {
  return (await fetch(`${baseUrl}/state`)).json();
}

test('answers READY before the first game', async () => {
  assert.deepStrictEqual(await post('/data', 'JOY:CENTER:CENTER\n'), { status: 200, text: 'READY\n' });
  assert.strictEqual((await getState()).connected, true);
});

for (const line of ['', 'JOY:UP\n', 'JOY:UP:\n', 'JOY:UP:AROUND\n', 'JOY:UP:UP:UP\n', 'HELLO\n', 'JOY:UP:UP\nJOY:UP:UP\n']) {
  test(`rejects ${JSON.stringify(line)}`, async () => {
    assert.deepStrictEqual(await post('/data', line), { status: 400, text: 'ERROR\n' });
  });
}

test('rejects a very long message', async () => {
  assert.deepStrictEqual(await post('/data', 'JOY:UP:UP' + ' '.repeat(1000000)), { status: 400, text: 'ERROR\n' });
});

test('keeps the last direction of each joystick', async () => {
  await post('/data', 'JOY:UP:LEFT\n');
  await post('/data', 'JOY:CENTER:CENTER\n');
  assert.deepStrictEqual((await getState()).directions, ['UP', 'LEFT']);
  await post('/data', 'JOY:CENTER:DOWN\n');
  assert.deepStrictEqual((await getState()).directions, ['UP', 'DOWN']);
  await post('/data', 'JOY:RIGHT:CENTER\n');
  assert.deepStrictEqual((await getState()).directions, ['RIGHT', 'DOWN']);
});

test('tells where each joystick is now', async () => {
  await post('/data', 'JOY:UP:PRESS\n');
  assert.deepStrictEqual((await getState()).positions, ['UP', 'PRESS']);
  await post('/data', 'JOY:CENTER:LEFT\n');
  assert.deepStrictEqual((await getState()).positions, ['CENTER', 'LEFT']);
});

test('counts the presses of each joystick, and a held button once', async () => {
  const [first, second] = (await getState()).presses;
  for (const positions of ['PRESS:CENTER', 'PRESS:CENTER', 'CENTER:CENTER', 'CENTER:PRESS', 'CENTER:CENTER', 'CENTER:PRESS']) {
    await post('/data', `JOY:${positions}\n`);
  }
  assert.deepStrictEqual((await getState()).presses, [first + 1, second + 2]);
});

test('passes the game state to the board until it changes', async () => {
  for (const state of ['PLAY:0', 'PLAY:12', 'OVER:12']) {
    assert.strictEqual((await post('/command', state)).status, 200);
    assert.strictEqual((await post('/data', 'JOY:CENTER:CENTER\n')).text, `${state}\n`);
    assert.strictEqual((await post('/data', 'JOY:CENTER:CENTER\n')).text, `${state}\n`);
  }
});

test('passes each race stage and its race ID to the board', async () => {
  const raceId = '12345678-1234-4234-8234-123456789abc';
  for (const stage of ['3', '2', '1', 'GO', 'WIN1', 'WIN2', 'END1', 'END2']) {
    const state = `RACE:${raceId}:${stage}`;
    assert.deepStrictEqual(await post('/command', state), { status: 200, text: 'OK\n' });
    const response = await fetch(`${baseUrl}/data`, { method: 'POST', body: 'JOY:CENTER:CENTER\n' });
    assert.strictEqual(response.headers.get('content-length'), String(Buffer.byteLength(`${state}\n`)));
    assert.strictEqual(await response.text(), `${state}\n`);
  }
  for (const state of [`RACE:${raceId}:4`, `RACE:${raceId}:WIN3`, `RACE:${raceId}:END2:GO`,
    `RACE:${raceId.toUpperCase()}:GO`, 'RACE:invalid-id:GO']) {
    assert.strictEqual((await post('/command', state)).status, 400);
    assert.strictEqual((await post('/data', 'JOY:CENTER:CENTER\n')).text, `RACE:${raceId}:END2\n`);
  }
  await post('/command', 'READY');
  assert.strictEqual((await post('/data', 'JOY:CENTER:CENTER\n')).text, 'READY\n');
});

test('a new game forgets the old directions', async () => {
  await post('/data', 'JOY:UP:DOWN\n');
  await post('/command', 'PLAY:0');
  assert.deepStrictEqual((await getState()).directions, [null, null]);
});

test('rejects an unknown game state and keeps the old one', async () => {
  await post('/command', 'PLAY:3');
  assert.strictEqual((await post('/command', 'EXPLODE')).status, 400);
  assert.strictEqual((await post('/data', 'JOY:CENTER:CENTER\n')).text, 'PLAY:3\n');
});

test('serves the page and the game rules', async () => {
  const page = await fetch(baseUrl);
  assert.ok(page.headers.get('content-type').startsWith('text/html'));
  assert.ok((await page.text()).includes('<title>JOY Racing</title>'));
  const script = await fetch(`${baseUrl}/game.js`);
  assert.ok(script.headers.get('content-type').startsWith('text/javascript'));
});

test('answers 404 on any other address', async () => {
  assert.strictEqual((await fetch(`${baseUrl}/other`)).status, 404);
});

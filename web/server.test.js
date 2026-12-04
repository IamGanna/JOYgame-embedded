// Acts as the ESP32, so the server can be checked without the board.
// Run: node --test
const test = require('node:test');
const assert = require('node:assert');
const server = require('./server.js');

let baseUrl;

test.before(async () => {
  // Port 0 picks any free port, so the test works while the real server runs.
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => server.close());

async function send(body) {
  const res = await fetch(`${baseUrl}/data`, { method: 'POST', body });
  return { status: res.status, text: await res.text() };
}

for (const line of ['HR:80\n', 'BASE:75\n', 'TOUCH:0\n', 'TOUCH:1\n']) {
  test(`accepts ${JSON.stringify(line)}`, async () => {
    assert.deepStrictEqual(await send(line), { status: 200, text: 'OK\n' });
  });
}

for (const line of ['', 'HR:\n', 'HR:abc\n', 'HR:-5\n', 'TOUCH:2\n', 'HELLO\n', 'HR:80\nHR:81\n']) {
  test(`rejects ${JSON.stringify(line)}`, async () => {
    assert.deepStrictEqual(await send(line), { status: 400, text: 'ERROR\n' });
  });
}

test('rejects a very long message', async () => {
  assert.deepStrictEqual(await send('HR:80' + ' '.repeat(1000000)), { status: 400, text: 'ERROR\n' });
});

test('answers 404 on any other address', async () => {
  const res = await fetch(`${baseUrl}/other`);
  assert.strictEqual(res.status, 404);
});

async function getState() {
  return (await fetch(`${baseUrl}/state`)).json();
}

async function sendCommand(body) {
  return (await fetch(`${baseUrl}/command`, { method: 'POST', body })).status;
}

test('serves the web page', async () => {
  const res = await fetch(baseUrl);
  assert.strictEqual(res.status, 200);
  assert.ok(res.headers.get('content-type').startsWith('text/html'));
  assert.ok((await res.text()).includes('<title>Lie Detector</title>'));
});

test('state shows the latest readings', async () => {
  await send('HR:92\n');
  await send('TOUCH:1\n');
  await send('TOUCH:0\n');
  const state = await getState();
  assert.strictEqual(state.HR, 92);
  assert.strictEqual(state.TOUCH, 0);
  assert.strictEqual(state.connected, true);
});

for (const command of ['ASK', 'RESULT:TRUTH', 'RESULT:LIE']) {
  test(`passes ${command} to the board until it changes`, async () => {
    assert.strictEqual(await sendCommand(command), 200);
    assert.deepStrictEqual(await send('HR:80\n'), { status: 200, text: `${command}\n` });
    assert.deepStrictEqual(await send('HR:81\n'), { status: 200, text: `${command}\n` });
    assert.strictEqual((await getState()).command, command);
  });
}

test('rejects an unknown command and keeps the old one', async () => {
  await sendCommand('ASK');
  assert.strictEqual(await sendCommand('EXPLODE'), 400);
  assert.strictEqual((await getState()).command, 'ASK');
});

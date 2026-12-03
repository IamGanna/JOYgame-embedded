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

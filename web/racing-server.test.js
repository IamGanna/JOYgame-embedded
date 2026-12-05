const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('./server.js');
const { StorageError } = require('./supabase.js');

function result() {
  return { raceId: '12345678-1234-4234-8234-123456789abc', trackId: 'lab-loop-v1', rulesVersion: 1,
    winner: 1, elapsedTime: 63, players: [
      { id: 1, name: 'Alice', completedLaps: 3, finishTime: 63, bestLapTime: 20, lapTimes: [21, 22, 20] },
      { id: 2, name: 'Bob', completedLaps: 0, finishTime: null, bestLapTime: null, lapTimes: [] },
    ] };
}
async function start(t, options = {}) {
  const server = createServer({ env: {}, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  return (route, options) => fetch(base + route, options);
}
function postResult(body = result(), headers = {}) {
  return { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...headers } };
}

test('new browser modules are served, while server modules and secrets are private', async (t) => {
  const request = await start(t);
  for (const file of ['game.js', 'track.js', 'controller.js', 'race.js']) {
    const response = await request(`/${file}`);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith('text/javascript'));
  }
  const page = await request('/');
  const html = await page.text();
  assert.ok(html.includes('<title>JOY Racing</title>'));
  assert.ok(html.includes('src="/race.js"'));
  const oldLink = await request('/race-test', { redirect: 'manual' });
  assert.equal(oldLink.status, 308);
  assert.equal(oldLink.headers.get('location'), '/');
  for (const route of ['/snake.js', '/race-dev.js', '/race-test.html']) assert.equal((await request(route)).status, 404);
  for (const file of ['supabase.js', 'results.js', '.env', '.env.example', 'server.js', 'game.test.js', '../AGENTS.md']) {
    assert.equal((await request(`/${file}`)).status, 404);
  }
});

test('hardware expiry neutralizes input; reconnect restores press edge detection', async (t) => {
  let now = 100;
  const request = await start(t, { now: () => now });
  let state = await (await request('/state')).json();
  assert.equal(state.connected, false);
  assert.equal(state.ageMs, null);
  await request('/data', { method: 'POST', body: 'JOY:PRESS:UP' });
  state = await (await request('/state')).json();
  assert.deepEqual(state.presses, [1, 0]);
  now += 5000;
  state = await (await request('/state')).json();
  assert.equal(state.connected, false);
  assert.deepEqual(state.positions, ['CENTER', 'CENTER']);
  assert.deepEqual(state.directions, [null, null]);
  await request('/data', { method: 'POST', body: 'JOY:PRESS:CENTER' });
  state = await (await request('/state')).json();
  assert.deepEqual(state.presses, [2, 0]);
  assert.equal(state.connected, true);
  await request('/command', { method: 'POST', body: 'READY' });
  assert.equal(await (await request('/data', { method: 'POST', body: 'JOY:CENTER:CENTER' })).text(), 'READY\n');
});

test('new results, retries, concurrent retries and conflicts use the mocked store', async (t) => {
  const saved = new Map();
  const request = await start(t, { store: { configured: true, saveResult: async (r) => {
    const old = saved.get(r.raceId);
    if (old && old !== JSON.stringify(r)) throw new StorageError('RESULT_CONFLICT');
    saved.set(r.raceId, JSON.stringify(r));
    return { duplicate: Boolean(old) };
  } } });
  let response = await request('/results', postResult());
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { raceId: result().raceId, duplicate: false });
  for (const response of await Promise.all([request('/results', postResult()), request('/results', postResult())])) {
    assert.equal(response.status, 200);
    assert.equal((await response.json()).duplicate, true);
  }
  const changed = result(); changed.players[0].name = 'Other';
  response = await request('/results', postResult(changed));
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: 'RESULT_CONFLICT' });
});

test('bad results are rejected before storage, including JSON errors and size limits', async (t) => {
  const request = await start(t, { store: { saveResult: () => assert.fail('invalid result reached storage') } });
  assert.equal((await request('/results', postResult({}))).status, 400);
  assert.equal((await request('/results', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })).status, 400);
  assert.equal((await request('/results', { method: 'POST', body: '{}' })).status, 415);
  assert.equal((await request('/results', { ...postResult(), body: ' '.repeat(9000) })).status, 413);
});

test('leaderboard limits and health work with a mocked database', async (t) => {
  const request = await start(t, { store: { configured: true, getLeaderboard: async (limit) => [{ player_name: 'Alice', limit }] } });
  assert.deepEqual(await (await request('/health')).json(), { ok: true, persistenceConfigured: true });
  assert.deepEqual(await (await request('/leaderboard?limit=5')).json(), { entries: [{ player_name: 'Alice', limit: 5 }] });
  for (const limit of ['0', '101', '-1', 'abc', '1.5', '1%26select=private']) {
    assert.equal((await request(`/leaderboard?limit=${limit}`)).status, 400);
  }
});

test('unconfigured storage returns 503 while hardware and gameplay assets keep working', async (t) => {
  const request = await start(t);
  assert.equal((await request('/results', postResult())).status, 503);
  assert.equal((await request('/leaderboard')).status, 503);
  assert.deepEqual(await (await request('/health')).json(), { ok: true, persistenceConfigured: false });
  assert.equal((await request('/game.js')).status, 200);
  assert.equal((await request('/data', { method: 'POST', body: 'JOY:UP:DOWN' })).status, 200);
});

test('database outages and unexpected errors do not expose internal details', async (t) => {
  const request = await start(t, { store: {
    saveResult: async () => { throw new StorageError('STORAGE_UNAVAILABLE'); },
    getLeaderboard: async () => { throw new Error('private password'); },
  } });
  assert.deepEqual(await (await request('/results', postResult())).json(), { error: 'STORAGE_UNAVAILABLE' });
  const response = await request('/leaderboard');
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: 'INTERNAL_ERROR' });
});

const production = { NODE_ENV: 'production', OPERATOR_USER: 'operator', OPERATOR_PASSWORD: 'test-password',
  APP_ORIGIN: 'https://race.example', HARDWARE_TOKEN: 'test-hardware-token' };
const auth = { Authorization: `Basic ${Buffer.from('operator:test-password').toString('base64')}` };
test('production requires explicit credentials and an HTTPS origin', () => {
  for (const env of [{ NODE_ENV: 'production' }, { ...production, APP_ORIGIN: 'http://race.example' },
    { ...production, OPERATOR_PASSWORD: '' }, { ...production, APP_ORIGIN: 'https://race.example/' }]) {
    assert.throws(() => createServer({ env }));
  }
});
test('production serves racing behind authentication and redirects the old test link', async (t) => {
  const request = await start(t, { env: production });
  assert.equal((await request('/health')).status, 200);
  for (const route of ['/', '/state', '/game.js', '/race.js', '/race-test', '/leaderboard']) assert.equal((await request(route)).status, 401);
  assert.equal((await request('/results', postResult())).status, 401);
  assert.equal((await request('/command', { method: 'POST', body: 'PLAY:0' })).status, 401);
  const page = await request('/', { headers: auth });
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes('src="/race.js"'));
  const script = await request('/race.js', { headers: auth });
  assert.equal(script.status, 200);
  assert.ok(script.headers.get('content-type').startsWith('text/javascript'));
  assert.equal((await request('/game.js', { headers: auth })).status, 200);
  assert.equal((await request('/state', { headers: auth })).status, 200);
  assert.equal((await request('/command', { method: 'POST', body: 'PLAY:0', headers: { ...auth, Origin: production.APP_ORIGIN } })).status, 200);
  assert.equal((await request('/command', { method: 'POST', body: 'OVER:3', headers: { ...auth, Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await request('/command', { method: 'POST', body: 'OVER:3', headers: { ...auth, 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  const oldLink = await request('/race-test', { headers: auth, redirect: 'manual' });
  assert.equal(oldLink.status, 308);
  assert.equal(oldLink.headers.get('location'), '/');
  for (const route of ['/snake.js', '/race-dev.js', '/race-test.html']) assert.equal((await request(route, { headers: auth })).status, 404);
});
test('production hardware uses a header, never a URL secret; defaults to disabled', async (t) => {
  const request = await start(t, { env: production });
  const options = { method: 'POST', body: 'JOY:UP:CENTER' };
  assert.equal((await request('/data', options)).status, 401);
  assert.equal((await request('/data?token=test-hardware-token', options)).status, 401);
  assert.equal((await request('/data', { ...options, headers: { 'X-Hardware-Token': 'wrong' } })).status, 401);
  assert.equal((await request('/data', { ...options, headers: { 'X-Hardware-Token': production.HARDWARE_TOKEN } })).status, 200);
  const disabled = await start(t, { env: { ...production, HARDWARE_TOKEN: '' } });
  assert.equal((await disabled('/data', { ...options, headers: { 'X-Hardware-Token': 'anything' } })).status, 401);
});

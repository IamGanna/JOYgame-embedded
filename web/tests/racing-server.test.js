const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createServer } = require('../server.js');
const { StorageError } = require('../backend/supabase.js');

function result() {
  return { raceId: '12345678-1234-4234-8234-123456789abc', trackId: 'lab-loop-v1', rulesVersion: 2,
    winner: 1, elapsedTime: 93, players: [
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

async function assetFixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'joy-assets-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const publicDir = path.join(directory, 'public');
  await fs.mkdir(path.join(publicDir, 'nested'), { recursive: true });
  return { directory, publicDir };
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
  for (const file of ['track.js', 'game.js', 'controller.js', 'race.js']) {
    assert.ok(html.includes(`src="/${file}"`));
  }
  const oldLink = await request('/race-test', { redirect: 'manual' });
  assert.equal(oldLink.status, 308);
  assert.equal(oldLink.headers.get('location'), '/');
  for (const route of ['/snake.js', '/race-dev.js', '/race-test.html']) assert.equal((await request(route)).status, 404);
  for (const file of ['supabase.js', 'results.js', '.env', '.env.example', 'server.js', 'game.test.js', '../AGENTS.md',
    'backend/results.js', 'backend/supabase.js', 'tests/browser.test.js', 'tests/controller.test.js',
    'tests/game.test.js', 'tests/racing-server.test.js', 'tests/results.test.js', 'tests/server.test.js',
    'tests/supabase.test.js', 'game/game.js', 'game/track.js', 'game/controller.js', 'public/index.html',
    'assets/..%2fbackend/supabase.js', 'assets/..%2ftests/server.test.js', 'assets/..%2f.env']) {
    assert.equal((await request(`/${file}`)).status, 404);
  }
});

test('public assets support nested paths, browser modules, and intended MIME types', async (t) => {
  const { publicDir } = await assetFixture(t);
  const request = await start(t, { publicDir });
  for (const [name, type] of [['style.css', 'text/css'], ['view.js', 'text/javascript'],
    ['scene.mjs', 'text/javascript'], ['track.json', 'application/json'], ['car.png', 'image/png'],
    ['flag.svg', 'image/svg+xml'], ['font.woff2', 'font/woff2'], ['lap.ogg', 'audio/ogg']]) {
    const content = `public fixture for ${name}`;
    await fs.writeFile(path.join(publicDir, 'nested', name), content);
    const response = await request(`/assets/nested/${name}?v=1`);
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-type').startsWith(type));
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await response.text(), content);
    assert.equal((await request(`/nested/${name}`)).status, 404);
  }
});

test('assets reject private extensions, dotfiles, directories, traversal, and malformed paths', async (t) => {
  const { directory, publicDir } = await assetFixture(t);
  await fs.writeFile(path.join(directory, 'server.js'), 'private server fixture');
  await fs.writeFile(path.join(directory, '.env'), 'PRIVATE=fixture');
  for (const name of ['.env', '.env.js', 'credentials.pem', 'config.env', 'backup.sql', 'page.html']) {
    await fs.writeFile(path.join(publicDir, name), 'private fixture');
  }
  await fs.mkdir(path.join(publicDir, 'directory.js'));
  const request = await start(t, { publicDir });
  for (const route of ['/assets/', '/assets/nested/', '/assets/directory.js', '/assets/missing.js',
    '/assets/.env', '/assets/.env.js', '/assets/credentials.pem', '/assets/config.env', '/assets/backup.sql',
    '/assets/page.html', '/assets/%2eenv.js', '/assets/..%2fserver.js', '/assets/%2e%2e%5cserver.js',
    '/assets/nested%2f..%2f..%2fserver.js', '/assets/%252e%252e/server.js', '/assets/C%3a/server.js',
    '/assets/nested%5c..%5c..%5cserver.js', '/assets/server.js%00.css', '/assets/%ZZ.css',
    '/assets//server.js', '/assets/server.js%3a.css', '/assets/../server.js', '/public/.env']) {
    const response = await request(route);
    assert.equal(response.status, 404, route);
    assert.equal(await response.text(), 'NOT FOUND\n', route);
  }
  assert.equal((await request('/assets/nested/view.js', { method: 'POST' })).status, 404);
});

test('public directory links cannot expose files outside the asset root', async (t) => {
  const { directory, publicDir } = await assetFixture(t);
  const privateDir = path.join(directory, 'private');
  await fs.mkdir(privateDir);
  await fs.writeFile(path.join(privateDir, 'server.js'), 'private linked fixture');
  // Directory junctions on Windows do not require symlink privileges.
  await fs.symlink(privateDir, path.join(publicDir, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  const request = await start(t, { publicDir });
  assert.equal((await request('/assets/linked/server.js')).status, 404);
});

test('links inside public cannot bypass hidden directory protection', async (t) => {
  const { publicDir } = await assetFixture(t);
  const hiddenDir = path.join(publicDir, '.private');
  await fs.mkdir(hiddenDir);
  await fs.writeFile(path.join(hiddenDir, 'credentials.js'), 'private hidden fixture');
  await fs.symlink(hiddenDir, path.join(publicDir, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  const request = await start(t, { publicDir });
  assert.equal((await request('/assets/.private/credentials.js')).status, 404);
  assert.equal((await request('/assets/alias/credentials.js')).status, 404);
});

test('asset directory links are rejected even when their target is public', async (t) => {
  const { publicDir } = await assetFixture(t);
  const nested = path.join(publicDir, 'nested');
  await fs.writeFile(path.join(nested, 'view.js'), 'public module fixture');
  await fs.symlink(nested, path.join(publicDir, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  const request = await start(t, { publicDir });
  const response = await request('/assets/nested/view.js');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'public module fixture');
  assert.equal((await request('/assets/alias/view.js')).status, 404);
});

test('asset root must be a real directory, not a link or regular file', async (t) => {
  const { directory, publicDir } = await assetFixture(t);
  const file = path.join(publicDir, 'view.js');
  const linkedRoot = path.join(directory, 'linked-public');
  await fs.writeFile(file, 'public module fixture');
  await fs.symlink(publicDir, linkedRoot, process.platform === 'win32' ? 'junction' : 'dir');
  for (const root of [linkedRoot, file, path.join(directory, 'missing')]) {
    const request = await start(t, { publicDir: root });
    assert.equal((await request('/assets/view.js')).status, 404);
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

test('race feedback expires independently of the connected board and refreshes on a browser heartbeat', async (t) => {
  let now = 100;
  const request = await start(t, { now: () => now });
  const stage = 'RACE:12345678-1234-4234-8234-123456789abc:GO';
  const sendStage = () => request('/command', { method: 'POST', body: stage });
  const poll = async () => (await request('/data', { method: 'POST', body: 'JOY:CENTER:CENTER' })).text();
  await sendStage();
  now += 4000;
  assert.equal(await poll(), stage + '\n');
  await sendStage();
  now += 4999;
  assert.equal(await poll(), stage + '\n');
  now += 1;
  assert.equal(await poll(), 'READY\n');
  assert.equal((await (await request('/state')).json()).connected, true);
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

test('a version 1 result can be saved and retried with the original stored payload', async (t) => {
  const legacy = { ...result(), rulesVersion: 1, elapsedTime: 63 };
  let stored;
  const request = await start(t, { store: { saveResult: async (value) => {
    if (stored) {
      assert.deepEqual(value, stored);
      return { duplicate: true };
    }
    stored = value;
    return { duplicate: false };
  } } });
  assert.equal((await request('/results', postResult(legacy))).status, 201);
  assert.deepEqual(stored, legacy);
  const retry = await request('/results', postResult(legacy));
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { raceId: legacy.raceId, duplicate: true });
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

test('history serves normalized entries and enforces its default and maximum limits', async (t) => {
  const limits = [];
  const entries = [{ raceId: result().raceId, completedAt: '2026-12-05T00:00:00Z', winner: 1,
    players: [{ id: 1, name: 'Alice', finishTime: 63 }, { id: 2, name: 'Bob', finishTime: null }] }];
  const request = await start(t, { store: { getHistory: async (limit) => { limits.push(limit); return entries; } } });
  for (const query of ['', '?limit=1', '?limit=100']) {
    const response = await request(`/history${query}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { entries });
  }
  for (const limit of ['0', '101', '-1', 'abc', '1.5', '1%26select=private']) {
    const response = await request(`/history?limit=${limit}`);
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'INVALID_LIMIT' });
  }
  assert.deepEqual(limits, [20, 1, 100]);
});

test('unconfigured storage returns 503 while hardware and gameplay assets keep working', async (t) => {
  const request = await start(t);
  assert.equal((await request('/results', postResult())).status, 503);
  assert.equal((await request('/leaderboard')).status, 503);
  assert.equal((await request('/history')).status, 503);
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
  const { publicDir } = await assetFixture(t);
  await fs.writeFile(path.join(publicDir, 'style.css'), 'body { color: white; }');
  const request = await start(t, { env: production, publicDir });
  assert.equal((await request('/health')).status, 200);
  for (const route of ['/', '/state', '/game.js', '/race.js', '/race-test', '/leaderboard', '/history', '/assets/style.css']) assert.equal((await request(route)).status, 401);
  assert.equal((await request('/assets/style.css', { headers: auth })).status, 200);
  for (const route of ['/backend/supabase.js', '/backend/results.js', '/tests/server.test.js', '/.env', '/.env.example']) {
    assert.equal((await request(route, { headers: auth })).status, 404);
  }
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

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSupabase } = require('./supabase.js');
const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_test' };

test('no credentials disable storage without making network calls', async () => {
  const db = createSupabase({ env: {}, fetchImpl: () => { assert.fail('network'); } });
  assert.equal(db.configured, false);
  await assert.rejects(db.saveResult({}), { code: 'STORAGE_UNAVAILABLE' });
  await assert.rejects(db.getLeaderboard(), { code: 'STORAGE_UNAVAILABLE' });
});
test('atomic submission sends server key and stable fingerprint; handles retries', async () => {
  const requests = [];
  let inserted = true;
  const db = createSupabase({ env, fetchImpl: async (url, options) => {
    requests.push({ url, options });
    return new Response(JSON.stringify(inserted));
  } });
  assert.deepEqual(await db.saveResult({ raceId: 'test' }), { duplicate: false });
  inserted = false;
  assert.deepEqual(await db.saveResult({ raceId: 'test' }), { duplicate: true });
  assert.equal(requests[0].url, 'https://example.supabase.co/rest/v1/rpc/submit_race');
  assert.equal(requests[0].options.headers.apikey, env.SUPABASE_SECRET_KEY);
  assert.equal(requests[0].options.headers.Authorization, undefined);
  const body = JSON.parse(requests[0].options.body);
  assert.equal(body.p_hash.length, 64);
  assert.equal(body.p_hash, JSON.parse(requests[1].options.body).p_hash);
  assert.deepEqual(body.p_result, { raceId: 'test' });
  assert.ok(requests[0].options.signal instanceof AbortSignal);
});
test('leaderboard is bounded and sorted; legacy server JWT gets a Bearer header', async () => {
  const db = createSupabase({ env: { ...env, SUPABASE_SECRET_KEY: 'eyJ.test' }, fetchImpl: async (url, options) => {
    assert.ok(url.includes('order=finish_time.asc,best_lap_time.asc,completed_at.asc,race_id.asc&limit=7'));
    assert.equal(options.headers.Authorization, 'Bearer eyJ.test');
    return new Response('[{"player_name":"Alice"}]');
  } });
  assert.deepEqual(await db.getLeaderboard(7), [{ player_name: 'Alice' }]);
  await assert.rejects(db.getLeaderboard(101));
});
test('database conflicts, failures, malformed responses and timeouts are sanitized', async () => {
  for (const [fetchImpl, code] of [
    [async () => new Response('{"code":"23505","message":"private SQL"}', { status: 409 }), 'RESULT_CONFLICT'],
    [async () => new Response('{"message":"private SQL"}', { status: 500 }), 'STORAGE_UNAVAILABLE'],
    [async () => new Response('not JSON'), 'STORAGE_UNAVAILABLE'],
    [async () => new Response('{}'), 'STORAGE_UNAVAILABLE'],
    [async () => { throw new Error('private connection details'); }, 'STORAGE_UNAVAILABLE'],
    [async () => { throw new DOMException('timeout', 'TimeoutError'); }, 'STORAGE_UNAVAILABLE'],
  ]) {
    const db = createSupabase({ env, fetchImpl });
    await assert.rejects(db.saveResult({}), (error) => error.code === code && !error.message.includes('private'));
  }
});
test('insecure database URLs are rejected before sending credentials', () => {
  assert.throws(() => createSupabase({ env: { ...env, SUPABASE_URL: 'http://example.com' } }));
});

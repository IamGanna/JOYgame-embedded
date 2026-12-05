const test = require('node:test');
const assert = require('node:assert/strict');
const { createSupabase } = require('../backend/supabase.js');
const { TRACK } = require('../game/track.js');
const { RULES_VERSION } = require('../game/game.js');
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
    const query = new URL(url).searchParams;
    assert.equal(query.get('select'), '*');
    assert.equal(query.get('order'), 'finish_time.asc,best_lap_time.asc,completed_at.asc,race_id.asc');
    assert.equal(query.get('limit'), '7');
    assert.equal(options.headers.Authorization, 'Bearer eyJ.test');
    return new Response('[{"player_name":"Alice"}]');
  } });
  assert.deepEqual(await db.getLeaderboard(7), [{ player_name: 'Alice' }]);
  await assert.rejects(db.getLeaderboard(101));
});
test('leaderboard filters active track and rules before ordering and limiting, preserving row format', async () => {
  const row = (raceId, trackId, rulesVersion, finishTime) => ({ race_id: raceId, track_id: trackId,
    rules_version: rulesVersion, completed_at: '2026-12-05T00:00:00Z', player_id: 1,
    player_name: 'Alice', finish_time: finishTime, best_lap_time: finishTime / 3 });
  const rows = [row('active-slower', TRACK.id, RULES_VERSION, 60),
    row('different-track', 'older-track', RULES_VERSION, 10),
    row('different-rules', TRACK.id, RULES_VERSION + 1, 12),
    row('both-different', 'older-track', RULES_VERSION + 1, 9),
    row('active-faster', TRACK.id, RULES_VERSION, 45)];
  const db = createSupabase({ env, fetchImpl: async (url) => {
    const query = new URL(url).searchParams;
    assert.equal(query.get('track_id'), `eq.${TRACK.id}`);
    assert.equal(query.get('rules_version'), `eq.${RULES_VERSION}`);
    // Simulate PostgREST applying the requested filters before order/limit.
    const selected = rows.filter((entry) => `eq.${entry.track_id}` === query.get('track_id')
      && `eq.${entry.rules_version}` === query.get('rules_version'))
      .sort((a, b) => a.finish_time - b.finish_time).slice(0, Number(query.get('limit')));
    return new Response(JSON.stringify(selected));
  } });
  assert.deepEqual(await db.getLeaderboard(), [rows[4], rows[0]]);
  assert.deepEqual(await db.getLeaderboard(1), [rows[4]]);
  assert.equal(rows.length, 5); // Historical rows remain stored.
});
test('history queries races across rules versions and returns only the display fields', async () => {
  const latestId = '12345678-1234-4234-8234-123456789abd';
  const olderId = '12345678-1234-4234-8234-123456789abc';
  const requests = [];
  const db = createSupabase({ env, fetchImpl: async (url, options) => {
    requests.push({ url: new URL(url), options });
    return Response.json([
      { id: latestId, completed_at: '2026-12-06T00:00:00Z', winner: 2, rules_version: 2,
        race_players: [{ player_id: 1, name: 'Alice', finish_time: 70 },
          { player_id: 2, name: 'Bob', finish_time: 63, best_lap_time: 20 }] },
      { id: olderId, completed_at: '2026-12-05T00:00:00Z', winner: 1, rules_version: 1,
        race_players: [{ player_id: 1, name: 'Alice', finish_time: 64 },
          { player_id: 2, name: 'Bob', finish_time: null }] },
    ]);
  } });
  assert.deepEqual(await db.getHistory(), [
    { raceId: latestId, completedAt: '2026-12-06T00:00:00Z', winner: 2,
      players: [{ id: 1, name: 'Alice', finishTime: 70 }, { id: 2, name: 'Bob', finishTime: 63 }] },
    { raceId: olderId, completedAt: '2026-12-05T00:00:00Z', winner: 1,
      players: [{ id: 1, name: 'Alice', finishTime: 64 }, { id: 2, name: 'Bob', finishTime: null }] },
  ]);
  await assert.rejects(db.getHistory(101), TypeError);
  assert.equal(requests.length, 1);
  const { url, options } = requests[0];
  assert.equal(url.pathname, '/rest/v1/races');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    select: 'id,completed_at,winner,race_players(player_id,name,finish_time)',
    order: 'completed_at.desc,id.asc',
    'race_players.order': 'player_id.asc',
    limit: '20',
  });
  assert.equal(options.headers.apikey, env.SUPABASE_SECRET_KEY);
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

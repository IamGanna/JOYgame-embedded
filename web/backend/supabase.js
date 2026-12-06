// Server only. Native fetch avoids adding a database SDK dependency.
const { createHash } = require('node:crypto');
const { TRACK } = require('../game/track.js');
const { RULES_VERSION } = require('../game/game.js');

class StorageError extends Error {
  constructor(code) { super(code); this.code = code; }
}

function createSupabase({ env = process.env, fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  const url = env.SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY;
  const configured = Boolean(url && key);
  if (configured) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.search || parsed.hash || parsed.username || parsed.password || parsed.pathname !== '/') {
      throw new Error('SUPABASE_URL must be an HTTPS project URL without credentials or a path');
    }
  }
  async function request(route, options = {}) {
    if (!configured) throw new StorageError('STORAGE_UNAVAILABLE');
    const headers = { apikey: key, 'Content-Type': 'application/json', ...options.headers };
    // Legacy service-role JWT keys need a Bearer header; new sb_secret keys do not.
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    try {
      const res = await fetchImpl(`${url.replace(/\/$/, '')}/rest/v1/${route}`, {
        ...options, headers, signal: AbortSignal.timeout(timeoutMs),
      });
      const data = await res.json();
      if (!res.ok) throw new StorageError(data?.code === '23505' ? 'RESULT_CONFLICT' : 'STORAGE_UNAVAILABLE');
      return data;
    } catch (error) {
      if (error instanceof StorageError) throw error;
      throw new StorageError('STORAGE_UNAVAILABLE');
    }
  }
  async function saveResult(result) {
    const hash = createHash('sha256').update(JSON.stringify(result)).digest('hex');
    const inserted = await request('rpc/submit_race', {
      method: 'POST', body: JSON.stringify({ p_result: result, p_hash: hash }),
    });
    if (typeof inserted !== 'boolean') throw new StorageError('STORAGE_UNAVAILABLE');
    return { duplicate: !inserted };
  }
  async function getLeaderboard(limit = 10) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Invalid leaderboard limit');
    const query = new URLSearchParams({ select: '*', track_id: `eq.${TRACK.id}`,
      rules_version: `eq.${RULES_VERSION}`,
      order: 'finish_time.asc,best_lap_time.asc,completed_at.asc,race_id.asc', limit: String(limit) });
    const data = await request(`race_leaderboard?${query}`);
    if (!Array.isArray(data)) throw new StorageError('STORAGE_UNAVAILABLE');
    return data;
  }
  async function getHistory(limit = 20) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Invalid history limit');
    const query = new URLSearchParams({
      select: 'id,completed_at,winner,race_players(player_id,name,finish_time)',
      order: 'completed_at.desc,id.asc', 'race_players.order': 'player_id.asc', limit: String(limit),
    });
    const data = await request(`races?${query}`);
    if (!Array.isArray(data) || data.some((race) => !Array.isArray(race?.race_players))) {
      throw new StorageError('STORAGE_UNAVAILABLE');
    }
    return data.map((race) => ({ raceId: race.id, completedAt: race.completed_at, winner: race.winner,
      players: race.race_players.map((p) => ({ id: p.player_id, name: p.name, finishTime: p.finish_time })),
    }));
  }
  return { configured, saveResult, getLeaderboard, getHistory };
}
module.exports = { createSupabase, StorageError };

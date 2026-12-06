// Single web service for the page, browser modules, and existing hardware bridge.
// Run: node server.js. Optional local env file: node --env-file=.env server.js
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createHash, timingSafeEqual } = require('node:crypto');
const { validateResult } = require('./backend/results.js');
const { createSupabase } = require('./backend/supabase.js');

const VALID_MESSAGE = /^JOY(:(UP|DOWN|LEFT|RIGHT|CENTER|PRESS)){2}$/;
const VALID_STATE = /^(?:READY|(?:PLAY|OVER):\d{1,3}|RACE:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:(?:[123]|GO|WIN[12]|END[12]))$/;
const FILES = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/race.js': ['public/race.js', 'text/javascript; charset=utf-8'],
  '/track.js': ['game/track.js', 'text/javascript; charset=utf-8'],
  '/game.js': ['game/game.js', 'text/javascript; charset=utf-8'],
  '/controller.js': ['game/controller.js', 'text/javascript; charset=utf-8'],
};
const ASSET_TYPES = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};

async function readAsset(publicDir, pathname) {
  let parts;
  try { parts = pathname.slice('/assets/'.length).split('/').map(decodeURIComponent); }
  catch { return null; }
  // Deliberately simple public filenames; reject dotfiles and Windows path syntax too.
  if (!parts.every((part) => /^[a-z0-9_-][a-z0-9._-]*$/i.test(part))) return null;
  const type = ASSET_TYPES[path.extname(parts.at(-1)).toLowerCase()];
  if (!type) return null;
  try {
    if (!(await fs.promises.lstat(publicDir)).isDirectory()) return null;
    let directory = publicDir;
    // URL parts only select entries. Build filesystem paths from directory listings.
    // Dirent type checks exclude symlinks/junctions, even to another public location.
    for (const part of parts.slice(0, -1)) {
      const entries = await fs.promises.readdir(directory, { withFileTypes: true });
      const folder = entries.find((entry) => entry.name === part && entry.isDirectory());
      if (!folder) return null;
      directory = path.join(directory, folder.name);
    }
    const entries = await fs.promises.readdir(directory, { withFileTypes: true });
    const file = entries.find((entry) => entry.name === parts.at(-1) && entry.isFile());
    if (!file) return null;
    return { type, content: await fs.promises.readFile(path.join(directory, file.name)) };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR', 'ELOOP'].includes(error.code)) return null;
    throw error;
  }
}

function sameSecret(actual, expected) {
  const digest = (text) => createHash('sha256').update(text).digest();
  return typeof actual === 'string' && timingSafeEqual(digest(actual), digest(expected));
}

// Store only a bounded number of bytes, even when a sender streams a huge body.
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => { size += chunk.length; if (size <= limit) chunks.push(chunk); });
    req.on('end', () => resolve(size > limit ? null : Buffer.concat(chunks).toString('utf8').trim()));
    req.on('error', reject);
    req.on('aborted', () => reject(new Error('Request aborted')));
  });
}

function createServer({ env = process.env, store = createSupabase({ env }), now = Date.now,
  publicDir = path.join(__dirname, 'public') } = {}) {
  publicDir = path.resolve(publicDir);
  const production = env.NODE_ENV === 'production';
  if (production && (!env.OPERATOR_USER || !env.OPERATOR_PASSWORD || env.OPERATOR_USER.includes(':')
    || !env.APP_ORIGIN || new URL(env.APP_ORIGIN).protocol !== 'https:'
    || new URL(env.APP_ORIGIN).origin !== env.APP_ORIGIN)) {
    throw new Error('Production requires OPERATOR_USER, OPERATOR_PASSWORD and an HTTPS APP_ORIGIN');
  }
  const positions = ['CENTER', 'CENTER'];
  const directions = [null, null]; // Retained for /state response compatibility.
  const presses = [0, 0];
  let lastMessageAt = null, gameState = 'READY', lastCommandAt = null;

  function json(res, status, value) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
  }
  function expireInput() {
    if (lastMessageAt === null || now() - lastMessageAt >= 5000) {
      positions.fill('CENTER'); directions.fill(null);
      return false;
    }
    return true;
  }
  function authorized(req, res, pathname) {
    if (!production) return true;
    if (pathname === '/data') {
      // A gateway can supply this header. Existing ESP32 firmware cannot yet do so.
      if (env.HARDWARE_TOKEN && sameSecret(req.headers['x-hardware-token'], env.HARDWARE_TOKEN)) return true;
      res.writeHead(401).end('ERROR\n');
      return false;
    }
    const expected = `Basic ${Buffer.from(`${env.OPERATOR_USER}:${env.OPERATOR_PASSWORD}`).toString('base64')}`;
    if (sameSecret(req.headers.authorization, expected)) return true;
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="JOYgame", charset="UTF-8"' }).end('Authentication required\n');
    return false;
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname;
      const route = `${req.method} ${pathname}`;
      if (route === 'GET /health') return json(res, 200, { ok: true, persistenceConfigured: Boolean(store.configured) });
      if (!authorized(req, res, pathname)) return;
      if (route === 'GET /race-test') return res.writeHead(308, { Location: '/' }).end();
      // Browser credentials must not make cross-origin writes possible.
      if (production && req.method === 'POST' && pathname !== '/data') {
        const origin = req.headers.origin;
        if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && origin !== env.APP_ORIGIN)) {
          return json(res, 403, { error: 'ORIGIN_REJECTED' });
        }
      }
      const file = FILES[pathname];
      if (req.method === 'GET' && file) {
        const [name, type] = file;
        const content = await fs.promises.readFile(path.join(__dirname, name));
        return res.writeHead(200, { 'Content-Type': type }).end(content);
      }
      if (req.method === 'GET' && pathname.startsWith('/assets/')) {
        const asset = await readAsset(publicDir, pathname);
        if (!asset) return res.writeHead(404).end('NOT FOUND\n');
        return res.writeHead(200, { 'Content-Type': asset.type }).end(asset.content);
      }
      if (route === 'GET /state') {
        const connected = expireInput();
        return json(res, 200, { positions, directions, presses, connected,
          ageMs: lastMessageAt === null ? null : Math.max(0, now() - lastMessageAt) });
      }
      if (route === 'POST /data') {
        const message = await readBody(req, 64);
        if (!message || !VALID_MESSAGE.test(message)) return res.writeHead(400).end('ERROR\n');
        expireInput();
        message.split(':').slice(1).forEach((position, i) => {
          if (position === positions[i]) return;
          positions[i] = position;
          if (position === 'PRESS') presses[i]++;
          else if (position !== 'CENTER') directions[i] = position;
        });
        lastMessageAt = now();
        const stage = lastCommandAt !== null && lastMessageAt - lastCommandAt < 5000 ? gameState : 'READY';
        const reply = `${stage}\n`;
        res.setHeader('Content-Length', Buffer.byteLength(reply));
        return res.end(reply);
      }
      if (route === 'POST /command') {
        const message = await readBody(req, 64);
        if (!message || !VALID_STATE.test(message)) return res.writeHead(400).end('ERROR\n');
        gameState = message;
        lastCommandAt = now();
        if (message === 'PLAY:0' || message === 'READY') directions.fill(null);
        return res.end('OK\n');
      }
      if (route === 'POST /results') {
        const body = await readBody(req, 8192);
        if (body === null) return json(res, 413, { error: 'RESULT_TOO_LARGE' });
        if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
          return json(res, 415, { error: 'JSON_REQUIRED' });
        }
        let result;
        try { result = validateResult(JSON.parse(body)); }
        catch { return json(res, 400, { error: 'INVALID_RESULT' }); }
        const saved = await store.saveResult(result);
        return json(res, saved.duplicate ? 200 : 201, { raceId: result.raceId, ...saved });
      }
      if (route === 'GET /leaderboard' || route === 'GET /history') {
        const history = route === 'GET /history';
        const raw = url.searchParams.get('limit') ?? (history ? '20' : '10');
        const limit = Number(raw);
        if (!/^\d{1,3}$/.test(raw) || limit < 1 || limit > 100) {
          return json(res, 400, { error: 'INVALID_LIMIT' });
        }
        const entries = history ? await store.getHistory(limit) : await store.getLeaderboard(limit);
        return json(res, 200, { entries });
      }
      return res.writeHead(404).end('NOT FOUND\n');
    } catch (error) {
      if (req.aborted || res.destroyed) return;
      if (error.code === 'RESULT_CONFLICT') return json(res, 409, { error: 'RESULT_CONFLICT' });
      if (error.code === 'STORAGE_UNAVAILABLE') return json(res, 503, { error: 'STORAGE_UNAVAILABLE' });
      console.error('Request failed:', error.code || 'INTERNAL_ERROR');
      return json(res, 500, { error: 'INTERNAL_ERROR' });
    }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return server;
}

const server = createServer();
if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  server.listen(port, () => console.log(`Open http://localhost:${port} in your browser`));
}
module.exports = server;
module.exports.createServer = createServer;

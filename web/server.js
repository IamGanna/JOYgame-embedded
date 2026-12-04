// Shows the game and talks to the ESP32 over Wi-Fi. Message format: docs/protocol.md.
// Run: node server.js
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const PORT = 3000;
const MAX_LENGTH = 64; // Real messages are under 20 characters.
const VALID_MESSAGE = /^JOY(:(UP|DOWN|LEFT|RIGHT|CENTER|PRESS)){2}$/; // Joystick 1, then joystick 2
const VALID_STATE = /^(PLAY|OVER):\d{1,3}$/;

const FILES = {
  'GET /': ['index.html', 'text/html; charset=utf-8'],
  'GET /snake.js': ['snake.js', 'text/javascript; charset=utf-8'],
};

const positions = ['CENTER', 'CENTER']; // Where each joystick is now
const directions = [null, null]; // The last direction of each joystick, so a quick push is not missed
const presses = [0, 0]; // Of each joystick. The page decides which player has which joystick.
let lastMessageAt = 0;
let gameState = 'READY'; // Sent to the board in every reply, so a lost reply does no harm.

function readBody(req, callback) {
  let body = '';
  req.on('data', (chunk) => {
    // Stop storing once it is too long, so a huge message cannot fill the memory.
    if (body.length <= MAX_LENGTH) body += chunk;
  });
  req.on('end', () => callback(body.length > MAX_LENGTH ? '' : body.trim()));
}

function reject(res, message) {
  console.log('Bad message:', JSON.stringify(message));
  res.writeHead(400).end('ERROR\n');
}

function moveJoystick(joystick, position) {
  if (position === positions[joystick]) return;
  positions[joystick] = position;
  if (position === 'PRESS') presses[joystick]++;
  else if (position !== 'CENTER') directions[joystick] = position;
  console.log(`Joystick ${joystick + 1}: ${position}`);
}

const server = http.createServer((req, res) => {
  const route = `${req.method} ${req.url}`;

  if (FILES[route]) {
    const [name, type] = FILES[route];
    res.writeHead(200, { 'Content-Type': type }).end(fs.readFileSync(path.join(__dirname, name)));
  } else if (route === 'GET /state') {
    const connected = Date.now() - lastMessageAt < 5000;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ positions, directions, presses, connected }));
  } else if (route === 'POST /data') {
    readBody(req, (message) => {
      if (!VALID_MESSAGE.test(message)) return reject(res, message);
      const [, first, second] = message.split(':');
      moveJoystick(0, first);
      moveJoystick(1, second);
      lastMessageAt = Date.now();
      res.end(`${gameState}\n`);
    });
  } else if (route === 'POST /command') {
    readBody(req, (message) => {
      if (!VALID_STATE.test(message)) return reject(res, message);
      gameState = message;
      if (gameState === 'PLAY:0') directions.fill(null); // A new game forgets the old pushes.
      console.log(`Game: ${gameState}`);
      res.end('OK\n');
    });
  } else {
    res.writeHead(404).end('NOT FOUND\n');
  }
});

// Only start when run directly, not when the test loads this file.
if (require.main === module) {
  server.listen(PORT, () => console.log(`Open http://localhost:${PORT} in your browser`));
}

module.exports = server;

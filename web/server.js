// Shows the web page and talks to the ESP32 over Wi-Fi. Message format: docs/protocol.md.
// Run: node server.js
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const PORT = 3000;
const MAX_LENGTH = 64; // Real messages are under 20 characters.
const VALID_MESSAGE = /^((BASE|HR):\d{1,3}|TOUCH:[01])$/;
const VALID_COMMAND = /^(ASK|RESULT:(TRUTH|LIE))$/;
const PAGE = fs.readFileSync(path.join(__dirname, 'index.html'));

const readings = {}; // Latest value of each message, for example { HR: 80, TOUCH: 1 }
let lastMessageAt = 0;
let command = 'OK'; // Sent to the board in every reply, so a lost reply does no harm.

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

const server = http.createServer((req, res) => {
  const route = `${req.method} ${req.url}`;

  if (route === 'GET /') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE);
  } else if (route === 'GET /state') {
    const connected = Date.now() - lastMessageAt < 5000;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ...readings, command, connected }));
  } else if (route === 'POST /data') {
    readBody(req, (message) => {
      if (!VALID_MESSAGE.test(message)) return reject(res, message);
      const [name, value] = message.split(':');
      readings[name] = Number(value);
      lastMessageAt = Date.now();
      console.log(`${message} -> ${command}`);
      res.end(`${command}\n`);
    });
  } else if (route === 'POST /command') {
    readBody(req, (message) => {
      if (!VALID_COMMAND.test(message)) return reject(res, message);
      command = message;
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

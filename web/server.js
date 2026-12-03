// Receives messages from the ESP32 over Wi-Fi. Message format: docs/protocol.md.
// Run: node server.js
const http = require('node:http');

const PORT = 3000;
const MAX_LENGTH = 64; // Real messages are under 10 characters.
const VALID_MESSAGE = /^((BASE|HR):\d{1,3}|TOUCH:[01])$/;

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/data') {
    res.writeHead(404).end('NOT FOUND\n');
    return;
  }

  let body = '';
  req.on('data', (chunk) => {
    // Stop storing once it is too long, so a huge message cannot fill the memory.
    if (body.length <= MAX_LENGTH) body += chunk;
  });
  req.on('end', () => {
    const message = body.trim();
    if (body.length > MAX_LENGTH || !VALID_MESSAGE.test(message)) {
      console.log('Bad message:', JSON.stringify(message.slice(0, MAX_LENGTH)));
      res.writeHead(400).end('ERROR\n');
      return;
    }
    console.log(message);
    res.end('OK\n');
  });
});

// Only start when run directly, not when the test loads this file.
if (require.main === module) {
  server.listen(PORT, () => console.log(`Server is running on port ${PORT}`));
}

module.exports = server;

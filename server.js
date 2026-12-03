import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import path from 'path';
import { fileURLToPath } from 'url';
import { createGameServer } from './shared/game-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.use('/shared', express.static(path.join(__dirname, 'shared')));
app.get('/vendor/three.module.js', (_req, res) => {
  res.sendFile(path.join(__dirname, 'node_modules/three/build/three.module.js'));
});

const server = createServer(app);
const wss = new WebSocketServer({ server });
const PORT = process.env.PORT || 3300;

// The same authoritative game logic also runs in the browser for the
// published GitHub Pages version (local solo / peer-hosted multiplayer).
const game = createGameServer();
wss.on('connection', (ws) => game.handleConnection(ws));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Obby? More like... OH NO. running on http://0.0.0.0:${PORT}`);
});
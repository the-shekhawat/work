import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import app from './app.js';
import { connectDb } from './db.js';
import { attachSocket } from './socket.js';

// Long-running server for local development and for hosts that keep a process alive
// (Render, Railway, Fly.io). On Vercel, api/index.js is used instead.
const { MONGODB_URI, JWT_SECRET, PORT = 4000 } = process.env;
if (!MONGODB_URI || !JWT_SECRET) {
  console.error('Missing MONGODB_URI or JWT_SECRET. Copy server/.env.example to server/.env and fill it in.');
  process.exit(1);
}

// Also serve the built React app (client/dist) when it exists.
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

const server = http.createServer(app);
attachSocket(server);

try {
  await connectDb();
  console.log('MongoDB connected');
} catch (err) {
  console.error(`Could not connect to MongoDB at ${MONGODB_URI}\n${err.message}`);
  process.exit(1);
}

server.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));

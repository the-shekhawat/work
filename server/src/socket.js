import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import jwt from 'jsonwebtoken';
import Room from './models/Room.js';
import Shape from './models/Shape.js';
import User from './models/User.js';
import Message from './models/Message.js';

import {
  CHAT_BURST, CHAT_HISTORY, CHAT_WINDOW_MS, MAX_CALL_PEOPLE, MAX_CHAT_LENGTH, MAX_SHAPES_PER_ROOM, cleanShape,
} from './shapes.js';

const chatView = (m) => ({ id: String(m._id), userId: String(m.author), name: m.name, text: m.text, at: m.at });

export function attachSocket(server) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });
  const rooms = new Map(); // roomId -> Set<WebSocket>

  const send = (ws, msg) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));
  const broadcast = (roomId, msg, except) => {
    for (const client of rooms.get(roomId) ?? []) if (client !== except) send(client, msg);
  };
  const announcePresence = (roomId) =>
    broadcast(roomId, { type: 'presence', count: rooms.get(roomId)?.size ?? 0 });

  const callMembers = (roomId) => [...(rooms.get(roomId) ?? [])].filter((c) => c.inCall);

  function leaveCall(ws) {
    if (!ws.inCall) return;
    ws.inCall = false;
    if (ws.roomId) broadcast(ws.roomId, { type: 'call_peer_left', id: ws.peerId }, ws);
  }

  function leave(ws) {
    const roomId = ws.roomId;
    if (!roomId) return;
    leaveCall(ws);
    ws.roomId = null;
    const set = rooms.get(roomId);
    set?.delete(ws);
    if (set && set.size === 0) rooms.delete(roomId);
    announcePresence(roomId);
  }

  async function handle(ws, msg) {
    switch (msg.type) {
      case 'join': {
        const room = typeof msg.code === 'string' ? await Room.findOne({ code: msg.code.trim().toLowerCase() }) : null;
        if (!room) return send(ws, { type: 'error', code: 'not_found', message: 'Board not found. Check the code.' });

        const [docs, recent] = await Promise.all([
          Shape.find({ room: room._id }).sort({ _id: 1 }).limit(MAX_SHAPES_PER_ROOM).lean(),
          Message.find({ room: room._id }).sort({ at: -1 }).limit(CHAT_HISTORY).lean(),
        ]);
        ws.userName ??= (await User.findById(ws.userId).select('name').lean())?.name ?? 'Guest';
        if (ws.readyState !== WebSocket.OPEN) return; // left while we were loading

        leave(ws);
        ws.roomId = room.id;
        ws.isOwner = room.owner.equals(ws.userId);
        if (!rooms.has(ws.roomId)) rooms.set(ws.roomId, new Set());
        rooms.get(ws.roomId).add(ws);

        send(ws, {
          type: 'init',
          room: { name: room.name, code: room.code },
          isOwner: ws.isOwner,
          shapes: docs.map((d) => d.data),
          messages: recent.reverse().map(chatView),
        });
        announcePresence(ws.roomId);
        return;
      }

      case 'add_shape': {
        if (!ws.roomId) return;
        const shape = cleanShape(msg.shape);
        if (!shape) return;
        if ((await Shape.countDocuments({ room: ws.roomId })) >= MAX_SHAPES_PER_ROOM)
          return send(ws, { type: 'error', message: 'This board is full. Ask the owner to clear it.' });
        await Shape.updateOne(
          { room: ws.roomId, sid: shape.id },
          { $setOnInsert: { data: shape, author: ws.userId } },
          { upsert: true }
        );
        broadcast(ws.roomId, { type: 'shape_added', shape }, ws);
        return;
      }

      // Move a shape or change a text's words. Replaces the stored shape; the type can't change.
      case 'update_shape': {
        if (!ws.roomId) return;
        const shape = cleanShape(msg.shape);
        if (!shape) return;
        const res = await Shape.updateOne(
          { room: ws.roomId, sid: shape.id, 'data.type': shape.type },
          { $set: { data: shape } }
        );
        if (res.matchedCount) broadcast(ws.roomId, { type: 'shape_updated', shape }, ws);
        return;
      }

      case 'delete_shape': {
        if (!ws.roomId || typeof msg.id !== 'string') return;
        await Shape.deleteOne({ room: ws.roomId, sid: msg.id });
        broadcast(ws.roomId, { type: 'shape_deleted', id: msg.id }, ws);
        return;
      }

      case 'chat': {
        if (!ws.roomId) return;
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, MAX_CHAT_LENGTH) : '';
        if (!text) return;
        const now = Date.now();
        ws.chatLog = (ws.chatLog ?? []).filter((t) => now - t < CHAT_WINDOW_MS);
        if (ws.chatLog.length >= CHAT_BURST) return send(ws, { type: 'error', message: 'Slow down a little.' });
        ws.chatLog.push(now);
        const doc = await Message.create({ room: ws.roomId, author: ws.userId, name: ws.userName, text });
        broadcast(ws.roomId, { type: 'chat', message: chatView(doc) }); // to everyone, including the sender
        return;
      }

      // ---- video call signalling: the server only relays connection setup; media goes peer-to-peer ----
      case 'call_join': {
        if (!ws.roomId) return;
        if (!ws.inCall && callMembers(ws.roomId).length >= MAX_CALL_PEOPLE)
          return send(ws, { type: 'error', code: 'call_full', message: `The call is full (${MAX_CALL_PEOPLE} people max).` });
        const peers = callMembers(ws.roomId).filter((c) => c !== ws).map((c) => ({ id: c.peerId, name: c.userName }));
        ws.inCall = true;
        send(ws, { type: 'call_peers', peers }); // the newcomer starts a connection to each of these
        return;
      }

      case 'call_leave': {
        leaveCall(ws);
        return;
      }

      case 'signal': {
        if (!ws.roomId || !ws.inCall || !msg.data || typeof msg.data !== 'object') return;
        const data = msg.data.sdp ? { sdp: msg.data.sdp } : msg.data.candidate ? { candidate: msg.data.candidate } : null;
        if (!data) return;
        const target = callMembers(ws.roomId).find((c) => c.peerId === msg.to);
        if (target) send(target, { type: 'signal', from: ws.peerId, name: ws.userName, data });
        return;
      }

      case 'clear': {
        if (!ws.roomId) return;
        if (!ws.isOwner) return send(ws, { type: 'error', message: 'Only the board owner can clear it.' });
        await Shape.deleteMany({ room: ws.roomId });
        broadcast(ws.roomId, { type: 'cleared' }, ws);
        return;
      }
    }
  }

  wss.on('connection', (ws, req) => {
    try {
      const token = new URL(req.url, 'http://localhost').searchParams.get('token');
      ws.userId = jwt.verify(token, process.env.JWT_SECRET).id;
    } catch {
      ws.close(4401, 'unauthorized');
      return;
    }

    ws.peerId = crypto.randomUUID(); // identifies this connection to other people in a call
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));

    // Handle one message at a time per socket so "add" and a quick "undo" can't race.
    let queue = Promise.resolve();
    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      queue = queue.then(() => handle(ws, msg)).catch((err) => {
        console.error('socket error:', err);
        send(ws, { type: 'error', message: 'Something went wrong. Try again.' });
      });
    });
    ws.on('close', () => leave(ws));
  });

  // Ping every 30s: drops dead connections and keeps proxies from closing idle sockets.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30_000);
  wss.on('close', () => clearInterval(heartbeat));
}

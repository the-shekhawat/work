import { Router } from 'express';
import crypto from 'node:crypto';
import Room from '../models/Room.js';
import Shape from '../models/Shape.js';
import User from '../models/User.js';
import Message from '../models/Message.js';
import Event from '../models/Event.js';
import Session from '../models/Session.js';
import { requireAuth } from '../middleware/auth.js';
import {
  CHAT_BURST, CHAT_HISTORY, CHAT_WINDOW_MS, MAX_CALL_PEOPLE, MAX_CHAT_LENGTH, MAX_SHAPES_PER_ROOM, cleanShape,
} from '../shapes.js';

// HTTP transport for the board. Same messages as the WebSocket server (socket.js), but each
// request is independent, so it runs on serverless hosts like Vercel. State lives in MongoDB.
const router = Router();
router.use(requireAuth);

const ALIVE_MS = 20_000; // a tab that hasn't polled for this long is treated as gone
const OVERLAP = 8; // re-read a few events so ones committed out of order are never missed (client dedupes)
const alive = () => new Date(Date.now() - ALIVE_MS);
const chatView = (m) => ({ id: String(m._id), userId: String(m.author), name: m.name, text: m.text, at: m.at });

async function emit(roomId, data, { from = null, to = null } = {}) {
  const { seq } = await Room.findByIdAndUpdate(roomId, { $inc: { seq: 1 } }, { new: true }).select('seq').lean();
  await Event.create({ room: roomId, seq, from, to, data });
}

const presenceCount = (roomId) => Session.countDocuments({ room: roomId, lastSeen: { $gt: alive() } });
const announcePresence = async (roomId, from = null) =>
  emit(roomId, { type: 'presence', count: await presenceCount(roomId) }, { from });

// Remove a session; tell the room it left the call and that presence changed.
async function dropSession(session) {
  const gone = await Session.findOneAndDelete({ _id: session._id }); // claim it, so two cleaners don't both announce
  if (!gone) return;
  if (gone.inCall) await emit(gone.room, { type: 'call_peer_left', id: gone.peerId });
  await announcePresence(gone.room);
}

// ---- join: validates the board, returns its state and a session id (peerId) ----
router.post('/join', async (req, res, next) => {
  try {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toLowerCase() : '';
    const room = code ? await Room.findOne({ code }) : null;
    if (!room) return res.json({ messages: [{ type: 'error', code: 'not_found', message: 'Board not found. Check the code.' }] });

    const [docs, recent, user] = await Promise.all([
      Shape.find({ room: room._id }).sort({ _id: 1 }).limit(MAX_SHAPES_PER_ROOM).lean(),
      Message.find({ room: room._id }).sort({ at: -1 }).limit(CHAT_HISTORY).lean(),
      User.findById(req.userId).select('name').lean(),
    ]);

    const peerId = crypto.randomUUID();
    await Session.create({
      room: room._id, peerId, userId: req.userId, name: user?.name ?? 'Guest', isOwner: room.owner.equals(req.userId),
    });
    await announcePresence(room._id, peerId);

    res.json({
      peerId,
      cursor: (await Room.findById(room._id).select('seq').lean()).seq,
      messages: [
        {
          type: 'init',
          room: { name: room.name, code: room.code },
          isOwner: room.owner.equals(req.userId),
          shapes: docs.map((d) => d.data),
          messages: recent.reverse().map(chatView),
        },
        { type: 'presence', count: await presenceCount(room._id) },
      ],
    });
  } catch (err) {
    next(err);
  }
});

// ---- poll: refreshes presence and returns events newer than `cursor` ----
router.get('/poll', async (req, res, next) => {
  try {
    const peerId = String(req.query.peerId ?? '');
    const cursor = Number.parseInt(req.query.cursor, 10) || 0;
    const me = await Session.findOneAndUpdate(
      { peerId, userId: req.userId },
      { $set: { lastSeen: new Date() } },
      { new: true }
    );
    if (!me) return res.json({ gone: true });

    if (Math.random() < 0.25) {
      const stale = await Session.find({ room: me.room, lastSeen: { $lt: alive() } });
      await Promise.all(stale.map(dropSession));
    }

    const events = await Event.find({
      room: me.room,
      seq: { $gt: cursor - OVERLAP },
      from: { $ne: peerId },
      to: { $in: [null, peerId] },
    })
      .sort({ seq: 1 })
      .limit(300)
      .lean();

    res.json({
      events: events.map((e) => ({ seq: e.seq, data: e.data })),
      cursor: events.length ? Math.max(cursor, events[events.length - 1].seq) : cursor,
    });
  } catch (err) {
    next(err);
  }
});

// ---- send: one client message (same types as the WebSocket protocol) ----
router.post('/send', async (req, res, next) => {
  try {
    const { peerId, msg } = req.body ?? {};
    if (typeof peerId !== 'string' || !msg || typeof msg !== 'object') return res.status(400).json({ message: 'Bad request' });
    const me = await Session.findOne({ peerId, userId: req.userId });
    if (!me) return res.json({ gone: true });
    const roomId = me.room;
    const replies = [];

    switch (msg.type) {
      case 'add_shape': {
        const shape = cleanShape(msg.shape);
        if (!shape) break;
        if ((await Shape.countDocuments({ room: roomId })) >= MAX_SHAPES_PER_ROOM) {
          replies.push({ type: 'error', message: 'This board is full. Ask the owner to clear it.' });
          break;
        }
        const r = await Shape.updateOne(
          { room: roomId, sid: shape.id },
          { $setOnInsert: { data: shape, author: req.userId } },
          { upsert: true }
        );
        if (r.upsertedCount) await emit(roomId, { type: 'shape_added', shape }, { from: peerId });
        break;
      }

      case 'update_shape': {
        const shape = cleanShape(msg.shape);
        if (!shape) break;
        const r = await Shape.updateOne({ room: roomId, sid: shape.id, 'data.type': shape.type }, { $set: { data: shape } });
        if (r.matchedCount) await emit(roomId, { type: 'shape_updated', shape }, { from: peerId });
        break;
      }

      case 'delete_shape': {
        if (typeof msg.id !== 'string') break;
        await Shape.deleteOne({ room: roomId, sid: msg.id });
        await emit(roomId, { type: 'shape_deleted', id: msg.id }, { from: peerId });
        break;
      }

      case 'clear': {
        if (!me.isOwner) {
          replies.push({ type: 'error', message: 'Only the board owner can clear it.' });
          break;
        }
        await Shape.deleteMany({ room: roomId });
        await emit(roomId, { type: 'cleared' }, { from: peerId });
        break;
      }

      case 'chat': {
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, MAX_CHAT_LENGTH) : '';
        if (!text) break;
        const recent = await Message.countDocuments({ author: req.userId, at: { $gt: new Date(Date.now() - CHAT_WINDOW_MS) } });
        if (recent >= CHAT_BURST) {
          replies.push({ type: 'error', message: 'Slow down a little.' });
          break;
        }
        const doc = await Message.create({ room: roomId, author: req.userId, name: me.name, text });
        const message = { type: 'chat', message: chatView(doc) };
        await emit(roomId, message, { from: peerId });
        replies.push(message); // the sender sees it straight away (the client ignores duplicates)
        break;
      }

      // ---- video call signalling: only connection setup is relayed; media goes peer-to-peer ----
      case 'call_join': {
        const members = await Session.find({ room: roomId, inCall: true, lastSeen: { $gt: alive() } }).lean();
        if (!me.inCall && members.length >= MAX_CALL_PEOPLE) {
          replies.push({ type: 'error', code: 'call_full', message: `The call is full (${MAX_CALL_PEOPLE} people max).` });
          break;
        }
        await Session.updateOne({ _id: me._id }, { $set: { inCall: true } });
        replies.push({
          type: 'call_peers',
          peers: members.filter((m) => m.peerId !== peerId).map((m) => ({ id: m.peerId, name: m.name })),
        });
        break;
      }

      case 'call_leave': {
        if (!me.inCall) break;
        await Session.updateOne({ _id: me._id }, { $set: { inCall: false } });
        await emit(roomId, { type: 'call_peer_left', id: peerId }, { from: peerId });
        break;
      }

      case 'signal': {
        if (!me.inCall || !msg.data || typeof msg.data !== 'object' || typeof msg.to !== 'string') break;
        const data = msg.data.sdp ? { sdp: msg.data.sdp } : msg.data.candidate ? { candidate: msg.data.candidate } : null;
        if (!data) break;
        const target = await Session.findOne({ room: roomId, peerId: msg.to, inCall: true }).lean();
        if (target) await emit(roomId, { type: 'signal', from: peerId, name: me.name, data }, { from: peerId, to: target.peerId });
        break;
      }
    }

    res.json({ messages: replies });
  } catch (err) {
    next(err);
  }
});

// ---- leave: sent when the tab closes ----
router.post('/leave', async (req, res, next) => {
  try {
    const peerId = typeof req.body?.peerId === 'string' ? req.body.peerId : '';
    const me = await Session.findOne({ peerId, userId: req.userId });
    if (me) await dropSession(me);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

export default router;

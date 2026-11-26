import { Router } from 'express';
import crypto from 'node:crypto';
import Room from '../models/Room.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

const view = (r) => ({ id: r.id, name: r.name, code: r.code });

// Boards the signed-in user created
router.get('/', async (req, res, next) => {
  try {
    const rooms = await Room.find({ owner: req.userId }).sort({ createdAt: -1 }).limit(50);
    res.json({ rooms: rooms.map(view) });
  } catch (err) {
    next(err);
  }
});

// Create a board; the short code is what people share to join
router.post('/', async (req, res, next) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 1 || name.length > 40)
      return res.status(400).json({ message: 'Board name must be 1 to 40 characters' });

    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const room = await Room.create({
          name,
          code: crypto.randomBytes(3).toString('hex'), // 6 characters
          owner: req.userId,
        });
        return res.status(201).json({ room: view(room) });
      } catch (err) {
        if (err.code !== 11000) throw err; // duplicate code: try another
      }
    }
    res.status(500).json({ message: 'Could not create a board. Try again.' });
  } catch (err) {
    next(err);
  }
});

export default router;

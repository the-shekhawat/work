import mongoose from 'mongoose';

// One document per open board tab. `lastSeen` is refreshed by every poll;
// a tab that stops polling is treated as gone after a few seconds.
const sessionSchema = new mongoose.Schema({
  room: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  peerId: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  name: { type: String, required: true },
  isOwner: { type: Boolean, default: false },
  inCall: { type: Boolean, default: false },
  lastSeen: { type: Date, default: Date.now, expires: 600 },
});

export default mongoose.model('Session', sessionSchema);

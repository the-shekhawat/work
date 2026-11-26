import mongoose from 'mongoose';

// Realtime events for the HTTP transport (used on Vercel, where WebSockets are not available).
// Clients poll for events newer than the last `seq` they saw. Old events expire on their own.
const eventSchema = new mongoose.Schema({
  room: { type: mongoose.Schema.Types.ObjectId, required: true },
  seq: { type: Number, required: true },
  from: { type: String, default: null }, // peerId of the sender; the sender doesn't get its own event back
  to: { type: String, default: null }, // peerId of a single recipient (call signalling), or null for everyone
  data: { type: mongoose.Schema.Types.Mixed, required: true },
  createdAt: { type: Date, default: Date.now, expires: 300 },
});
eventSchema.index({ room: 1, seq: 1 });

export default mongoose.model('Event', eventSchema);

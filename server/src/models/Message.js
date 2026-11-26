import mongoose from 'mongoose';

// Chat messages for a board. Kept in the database so late joiners see the history.
const messageSchema = new mongoose.Schema(
  {
    room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, required: true },
    text: { type: String, required: true, maxlength: 1000 },
  },
  { timestamps: { createdAt: 'at', updatedAt: false } }
);
messageSchema.index({ room: 1, at: -1 });

export default mongoose.model('Message', messageSchema);

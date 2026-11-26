import mongoose from 'mongoose';

// One document per drawn shape. `sid` is the id the client generated;
// `data` is the cleaned shape object that gets sent back to clients.
const shapeSchema = new mongoose.Schema(
  {
    room: { type: mongoose.Schema.Types.ObjectId, ref: 'Room', required: true, index: true },
    sid: { type: String, required: true },
    data: { type: mongoose.Schema.Types.Mixed, required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
shapeSchema.index({ room: 1, sid: 1 }, { unique: true });

export default mongoose.model('Shape', shapeSchema);

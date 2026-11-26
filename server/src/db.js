import mongoose from 'mongoose';

// Reuse one connection across requests. Serverless platforms (Vercel) keep a warm function
// instance alive between calls, so connecting on every request would exhaust the database.
const state = (globalThis.__sketchboardMongo ??= { promise: null });

export function connectDb() {
  if (mongoose.connection.readyState === 1) return Promise.resolve();
  state.promise ??= mongoose
    .connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000, maxPoolSize: 5 })
    .catch((err) => {
      state.promise = null; // allow a retry on the next request
      throw err;
    });
  return state.promise;
}

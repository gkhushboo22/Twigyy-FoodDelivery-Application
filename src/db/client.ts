import mongoose, { type Mongoose } from "mongoose";
import { getEnv } from "@/config/env";

interface MongooseCache {
  conn: Mongoose | null;
  promise: Promise<Mongoose> | null;
}

const globalForMongoose = globalThis as typeof globalThis & {
  __twiggyMongooseCache?: MongooseCache;
};

const cache: MongooseCache =
  globalForMongoose.__twiggyMongooseCache ?? { conn: null, promise: null };

globalForMongoose.__twiggyMongooseCache = cache;

export async function connectToDatabase(uriOverride?: string): Promise<Mongoose> {
  if (cache.conn && mongoose.connection.readyState === 1) {
    return cache.conn;
  }

  if (!cache.promise) {
    const uri = uriOverride ?? getEnv().MONGODB_URI;
    cache.promise = mongoose
      .connect(uri, {
        bufferCommands: false,
      })
      .then((instance) => {
        cache.conn = instance;
        return instance;
      })
      .catch((error: unknown) => {
        cache.promise = null;
        cache.conn = null;
        throw error;
      });
  }

  return cache.promise;
}

export async function disconnectFromDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  cache.conn = null;
  cache.promise = null;
}

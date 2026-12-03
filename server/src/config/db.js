import mongoose from 'mongoose';
import { env } from './env.js';

let transactionsSupported = false;

export async function connectDB(uri = env.mongodbUri) {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
  });

  // Detect whether MongoDB supports multi-document transactions (replica set / mongos)
  try {
    const admin = mongoose.connection.db.admin();
    const hello = await admin.command({ hello: 1 });
    transactionsSupported = Boolean(hello.setName || hello.msg === 'isdbgrid');
  } catch {
    transactionsSupported = false;
  }

  if (!transactionsSupported) {
    console.warn(
      '[DB] Connected to standalone MongoDB: multi-document transactions are unavailable. Falling back to atomic conditional updates.'
    );
  } else {
    console.log('[DB] Connected to MongoDB with transaction support.');
  }

  return mongoose.connection;
}

export function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

export function supportsTransactions() {
  return transactionsSupported;
}

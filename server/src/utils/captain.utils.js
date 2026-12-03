import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { isDbConnected } from '../config/db.js';
import { readLocalDb, writeLocalDb } from '../config/localDb.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Dynamically resolves Person 4's Captain model when present so Person 2 modules
 * integrate cleanly without hard-failing before Captain.js is added.
 */
export async function getCaptainModel() {
  if (mongoose.models.Captain) {
    return mongoose.models.Captain;
  }
  const captainPath = path.resolve(__dirname, '../models/Captain.js');
  if (!fs.existsSync(captainPath)) {
    return null;
  }
  const mod = await import('../models/Captain.js');
  return mod.default || mod.Captain || null;
}

export async function getCaptainByUserId(userId) {
  if (!isDbConnected() && env.nodeEnv !== 'production') {
    const db = readLocalDb();
    return db.captains.find((c) => String(c.userId) === String(userId)) || null;
  }
  const CaptainModel = await getCaptainModel();
  if (!CaptainModel || !isDbConnected()) return null;
  return CaptainModel.findOne({ userId });
}

export async function getCaptainById(captainId) {
  if (!isDbConnected() && env.nodeEnv !== 'production' && captainId) {
    const db = readLocalDb();
    return db.captains.find((c) => String(c._id) === String(captainId)) || null;
  }
  const CaptainModel = await getCaptainModel();
  if (!CaptainModel || !isDbConnected() || !captainId) return null;
  return CaptainModel.findById(captainId);
}

/**
 * Atomically releases a captain from an active ride when the ride completes or cancels.
 */
export async function releaseCaptainFromRide(captainId, rideId, session = null) {
  if (!isDbConnected() && env.nodeEnv !== 'production' && captainId) {
    const db = readLocalDb();
    const captain = db.captains.find(
      (c) => String(c._id) === String(captainId) && String(c.activeRideId) === String(rideId)
    );
    if (!captain) return null;
    captain.isAvailable = true;
    captain.activeRideId = null;
    captain.updatedAt = new Date().toISOString();
    writeLocalDb(db);
    return captain;
  }
  const CaptainModel = await getCaptainModel();
  if (!CaptainModel || !isDbConnected() || !captainId) return null;

  const opts = session ? { new: true, session } : { new: true };
  return CaptainModel.findOneAndUpdate(
    { _id: captainId, activeRideId: rideId },
    { $set: { isAvailable: true, activeRideId: null } },
    opts
  );
}

import crypto from 'crypto';
import Ride from '../models/Ride.js';
import { env } from '../config/env.js';
import { isDbConnected } from '../config/db.js';
import { readLocalDb, writeLocalDb } from '../config/localDb.js';
import { AppError } from '../middlewares/error.middleware.js';
import { getCaptainByUserId } from '../utils/captain.utils.js';

export const OTP_CONFIG = Object.freeze({
  ttlMs: Number(process.env.OTP_TTL_MS) || 30 * 60 * 1000,
  maxAttempts: Number(process.env.OTP_MAX_ATTEMPTS) || 5,
});

export function hashOtp(otp) {
  return crypto.createHmac('sha256', env.jwtSecret).update(String(otp)).digest('hex');
}

export function generateOtpPayload() {
  const otp = String(crypto.randomInt(1000, 10000));
  return {
    otp,
    otpHash: hashOtp(otp),
    otpExpiresAt: new Date(Date.now() + OTP_CONFIG.ttlMs),
    otpMaxAttempts: OTP_CONFIG.maxAttempts,
  };
}

export function verifyOtpHash(candidateOtp, storedHash) {
  if (!candidateOtp || !storedHash) return false;
  const candidateHash = hashOtp(candidateOtp);
  const bufA = Buffer.from(candidateHash, 'hex');
  const bufB = Buffer.from(String(storedHash), 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies the 4-digit ride-start OTP on the backend and atomically transitions
 * the ride from ASSIGNED/ARRIVING -> IN_PROGRESS while consuming the OTP.
 */
export async function verifyRideOtpAndStart({ rideId, captainUserId, otp, emitRideUpdate, emitAdminEvent }) {
  if (!isDbConnected() && env.nodeEnv === 'production') {
    throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for OTP verification');
  }

  if (typeof otp !== 'string' && typeof otp !== 'number') {
    throw new AppError(400, 'VALIDATION_ERROR', 'A 4-digit OTP is required');
  }
  const normalizedOtp = String(otp).trim();
  if (!/^\d{4}$/.test(normalizedOtp)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'OTP must be a 4-digit numeric code');
  }

  const captain = await getCaptainByUserId(captainUserId);
  if (!captain) {
    throw new AppError(403, 'FORBIDDEN', 'No captain profile associated with this account');
  }

  if (!isDbConnected()) {
    const db = readLocalDb();
    const ride = db.rides.find((r) => String(r._id) === String(rideId));
    if (!ride) throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
    if (!ride.captainId || String(ride.captainId) !== String(captain._id)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the assigned captain can verify OTP for this ride');
    }
    if (ride.otpVerified || ride.status === 'IN_PROGRESS' || ride.status === 'COMPLETED') {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Ride cannot verify OTP in status ${ride.status}`);
    }
    if (!['ASSIGNED', 'ARRIVING'].includes(ride.status)) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot verify OTP when ride status is ${ride.status}`);
    }

    const now = new Date();
    const maxAttempts = ride.otpMaxAttempts || OTP_CONFIG.maxAttempts;
    if (!ride.otpExpiresAt || now > new Date(ride.otpExpiresAt)) {
      throw new AppError(400, 'OTP_EXPIRED', 'Ride OTP has expired');
    }
    if ((ride.otpAttempts || 0) >= maxAttempts) {
      throw new AppError(429, 'OTP_MAX_ATTEMPTS', 'Maximum OTP verification attempts exceeded');
    }

    if (!verifyOtpHash(normalizedOtp, ride.otpHash)) {
      ride.otpAttempts = (ride.otpAttempts || 0) + 1;
      ride.updatedAt = now.toISOString();
      writeLocalDb(db);
      const remaining = Math.max(0, maxAttempts - ride.otpAttempts);
      if (remaining === 0) {
        throw new AppError(429, 'OTP_MAX_ATTEMPTS', 'Invalid OTP. Maximum verification attempts reached');
      }
      throw new AppError(400, 'INVALID_OTP', `Invalid OTP. ${remaining} attempt(s) remaining`);
    }

    ride.status = 'IN_PROGRESS';
    ride.otpVerified = true;
    ride.otpVerifiedAt = now.toISOString();
    ride.startedAt = now.toISOString();
    ride.otp = null;
    ride.otpHash = null;
    ride.updatedAt = now.toISOString();
    writeLocalDb(db);

    if (typeof emitRideUpdate === 'function') {
      emitRideUpdate(ride, { captain: null, eta: null, otp: null });
    }
    if (typeof emitAdminEvent === 'function') {
      emitAdminEvent('RIDE_STARTED', {
        rideId: String(ride._id),
        captainId: String(captain._id),
        startedAt: now.toISOString(),
      });
    }
    return ride;
  }

  const ride = await Ride.findById(rideId);
  if (!ride) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }

  if (!ride.captainId || String(ride.captainId) !== String(captain._id)) {
    throw new AppError(403, 'FORBIDDEN', 'Only the assigned captain can verify OTP for this ride');
  }

  if (ride.otpVerified || ride.status === 'IN_PROGRESS' || ride.status === 'COMPLETED') {
    throw new AppError(409, 'INVALID_STATE_TRANSITION', `Ride cannot verify OTP in status ${ride.status}`);
  }

  if (!['ASSIGNED', 'ARRIVING'].includes(ride.status)) {
    throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot verify OTP when ride status is ${ride.status}`);
  }

  const now = new Date();
  const maxAttempts = ride.otpMaxAttempts || OTP_CONFIG.maxAttempts;

  if (!ride.otpExpiresAt || now > ride.otpExpiresAt) {
    throw new AppError(400, 'OTP_EXPIRED', 'Ride OTP has expired');
  }

  if (ride.otpAttempts >= maxAttempts) {
    throw new AppError(429, 'OTP_MAX_ATTEMPTS', 'Maximum OTP verification attempts exceeded');
  }

  const isMatch = verifyOtpHash(normalizedOtp, ride.otpHash);

  if (!isMatch) {
    const failedUpdate = await Ride.findOneAndUpdate(
      {
        _id: rideId,
        captainId: captain._id,
        status: { $in: ['ASSIGNED', 'ARRIVING'] },
        otpVerified: false,
        otpAttempts: { $lt: maxAttempts },
      },
      { $inc: { otpAttempts: 1 } },
      { new: true }
    );

    const attemptsUsed = failedUpdate ? failedUpdate.otpAttempts : maxAttempts;
    const remaining = Math.max(0, maxAttempts - attemptsUsed);

    if (remaining === 0) {
      throw new AppError(429, 'OTP_MAX_ATTEMPTS', 'Invalid OTP. Maximum verification attempts reached');
    }
    throw new AppError(400, 'INVALID_OTP', `Invalid OTP. ${remaining} attempt(s) remaining`);
  }

  // Atomic conditional transition prevents concurrent OTP verifications from starting the ride twice
  const startedRide = await Ride.findOneAndUpdate(
    {
      _id: rideId,
      captainId: captain._id,
      status: { $in: ['ASSIGNED', 'ARRIVING'] },
      otpVerified: false,
      otpAttempts: { $lt: maxAttempts },
      otpExpiresAt: { $gt: now },
    },
    {
      $set: {
        status: 'IN_PROGRESS',
        otpVerified: true,
        otpVerifiedAt: now,
        startedAt: now,
        otp: null,
        otpHash: null,
      },
    },
    { new: true }
  );

  if (!startedRide) {
    throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Ride could not be started or OTP was already consumed');
  }

  if (typeof emitRideUpdate === 'function') {
    emitRideUpdate(startedRide, { captain: null, eta: null, otp: null });
  }
  if (typeof emitAdminEvent === 'function') {
    emitAdminEvent('RIDE_STARTED', {
      rideId: String(startedRide._id),
      captainId: String(captain._id),
      startedAt: now.toISOString(),
    });
  }

  return startedRide;
}

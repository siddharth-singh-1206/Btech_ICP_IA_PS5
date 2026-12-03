import Ride, { PAYMENT_METHODS } from '../models/Ride.js';
import Estimate from '../models/Estimate.js';
import Offer from '../models/Offer.js';
import { env } from '../config/env.js';
import { isDbConnected } from '../config/db.js';
import { getLocalUserById, newLocalId, readLocalDb, writeLocalDb } from '../config/localDb.js';
import { AppError } from '../middlewares/error.middleware.js';
import { startDispatch } from './dispatch.service.js';
import { getCaptainByUserId, releaseCaptainFromRide } from '../utils/captain.utils.js';
import {
  calculateFareMetrics,
  calculateFinalFareOnCompletion,
  getLocalEstimateById,
  markLocalEstimateUsed,
} from './fare.service.js';
import { generateOtpPayload, verifyRideOtpAndStart } from './otp.service.js';
import { settleCaptainEarningForCompletedRide } from './payment.service.js';
import { debitWallet, runWithOptionalTransaction } from './wallet.service.js';

let rideRealtimeEmitter = null;

export function setRideRealtimeEmitter(emitter) {
  rideRealtimeEmitter = emitter;
}

function emitSocket(room, event, payload) {
  if (!rideRealtimeEmitter) return;
  rideRealtimeEmitter(room, event, payload);
}

export function emitRideUpdate(ride, { captain = null, eta = null, otp = null } = {}) {
  const rideId = String(ride._id);

  // Rider receives status updates (and OTP only before verification)
  emitSocket(`user:${ride.riderId}`, 'ride:update', {
    rideId,
    status: ride.status,
    captain,
    eta,
    otp,
  });

  // Never send OTP to ride room or captain room
  emitSocket(`ride:${rideId}`, 'ride:update', {
    rideId,
    status: ride.status,
    captain,
    eta,
    otp: null,
  });

  if (ride.captainId) {
    emitSocket(`captain:${ride.captainId}`, 'ride:update', {
      rideId,
      status: ride.status,
      captain,
      eta,
      otp: null,
    });
  }
}

export function emitAdminEvent(type, data) {
  emitSocket('admin:live', 'admin:live', {
    type,
    timestamp: new Date().toISOString(),
    data,
  });
}

export function serializeRideForUser(ride, actorUser) {
  const plain = typeof ride.toJSON === 'function' ? ride.toJSON() : { ...ride };
  delete plain.otp;
  delete plain.otpHash;

  if (plain.captainId && typeof plain.captainId === 'object' && plain.captainId._id) {
    const cap = plain.captainId;
    const capUser = cap.userId && typeof cap.userId === 'object' ? cap.userId : null;
    plain.captain = {
      id: String(cap._id),
      name: capUser?.name || null,
      phone: capUser?.phone || null,
      rating: cap.rating ?? null,
      vehicleNumber: cap.vehicleNumber,
      vehicleModel: cap.vehicleModel,
      vehicleColour: cap.vehicleColour,
      location: cap.location,
    };
    plain.captainId = String(cap._id);
  }

  const isRiderOwner =
    actorUser &&
    actorUser.role === 'RIDER' &&
    String(ride.riderId?._id || ride.riderId) === String(actorUser._id);

  if (
    isRiderOwner &&
    !ride.otpVerified &&
    ['SEARCHING', 'ASSIGNED', 'ARRIVING'].includes(ride.status) &&
    ride.otp
  ) {
    plain.otp = ride.otp;
  }

  return plain;
}

function coordinatesClose(a, b, tolerance = 0.002) {
  return (
    Math.abs(Number(a.lat) - Number(b.lat)) <= tolerance &&
    Math.abs(Number(a.lng) - Number(b.lng)) <= tolerance
  );
}

/**
 * Creates a new Ride in SEARCHING state with authoritative backend fare & OTP,
 * then initiates Person 1's sequential dispatch engine.
 */
export async function createRide({
  riderId,
  pickup,
  drop,
  estimateId = null,
  paymentMethod = 'CASH',
  routeDistanceKm = null,
  routeDurationMin = null,
}) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required to create a ride');
    }

    if (!PAYMENT_METHODS.includes(paymentMethod)) {
      throw new AppError(400, 'VALIDATION_ERROR', `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}`);
    }

    let localFareData;
    if (estimateId) {
      const est = getLocalEstimateById(estimateId);
      if (!est) throw new AppError(404, 'NOT_FOUND', 'Fare estimate not found');
      if (String(est.riderId) !== String(riderId)) {
        throw new AppError(403, 'FORBIDDEN', 'Fare estimate belongs to another rider');
      }
      if (est.usedByRideId) {
        throw new AppError(409, 'ESTIMATE_ALREADY_USED', 'Fare estimate has already been used');
      }
      if (new Date(est.expiresAt) <= new Date()) {
        throw new AppError(400, 'ESTIMATE_EXPIRED', 'Fare estimate has expired; please request a new estimate');
      }
      localFareData = {
        distanceKm: est.distanceKm,
        durationMin: est.durationMin,
        fare: est.fare,
        surgeMultiplier: est.surgeMultiplier,
        breakdown: est.fareBreakdown,
      };
    } else {
      localFareData = await calculateFareMetrics({
        pickup,
        drop,
        routeDistanceKm,
        routeDurationMin,
      });
    }

    const otpPayload = generateOtpPayload();
    const now = new Date().toISOString();
    const localRide = {
      _id: newLocalId(),
      riderId: String(riderId),
      captainId: null,
      estimateId: estimateId ? String(estimateId) : null,
      pickup: { address: pickup.address || '', lat: pickup.lat, lng: pickup.lng },
      drop: { address: drop.address || '', lat: drop.lat, lng: drop.lng },
      distanceKm: localFareData.distanceKm,
      durationMin: localFareData.durationMin,
      fare: localFareData.fare,
      estimatedFare: localFareData.fare,
      fareLocked: true,
      surgeMultiplier: localFareData.surgeMultiplier,
      fareBreakdown: localFareData.breakdown,
      status: 'SEARCHING',
      paymentMethod,
      paymentStatus: 'PENDING',
      otp: otpPayload.otp,
      otpHash: otpPayload.otpHash,
      otpExpiresAt: otpPayload.otpExpiresAt.toISOString(),
      otpMaxAttempts: otpPayload.otpMaxAttempts,
      otpAttempts: 0,
      otpVerified: false,
      createdAt: now,
      updatedAt: now,
    };

    const db = readLocalDb();
    db.rides.push(localRide);
    writeLocalDb(db);
    if (estimateId) markLocalEstimateUsed(estimateId, localRide._id);

    let dispatchResult = null;
    try {
      dispatchResult = await startDispatch(localRide._id);
    } catch (err) {
      dispatchResult = { status: 'DISPATCH_ERROR', error: err.message };
    }

    const freshDb = readLocalDb();
    const savedRide = freshDb.rides.find((r) => String(r._id) === String(localRide._id)) || localRide;
    return { ride: savedRide, dispatch: dispatchResult };
  }

  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    throw new AppError(400, 'VALIDATION_ERROR', `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}`);
  }

  let fareData;
  let usedEstimate = null;

  if (estimateId) {
    const est = await Estimate.findById(estimateId);
    if (!est) {
      throw new AppError(404, 'NOT_FOUND', 'Fare estimate not found');
    }
    if (String(est.riderId) !== String(riderId)) {
      throw new AppError(403, 'FORBIDDEN', 'Fare estimate belongs to another rider');
    }
    if (est.usedByRideId) {
      throw new AppError(409, 'ESTIMATE_ALREADY_USED', 'Fare estimate has already been used');
    }
    if (est.expiresAt <= new Date()) {
      throw new AppError(400, 'ESTIMATE_EXPIRED', 'Fare estimate has expired; please request a new estimate');
    }
    if (!coordinatesClose(est.pickup, pickup) || !coordinatesClose(est.drop, drop)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Estimate coordinates do not match ride pickup/drop');
    }

    usedEstimate = est;
    fareData = {
      distanceKm: est.distanceKm,
      durationMin: est.durationMin,
      fare: est.fare,
      surgeMultiplier: est.surgeMultiplier,
      breakdown: est.fareBreakdown?.toObject ? est.fareBreakdown.toObject() : est.fareBreakdown,
    };
  } else {
    fareData = await calculateFareMetrics({
      pickup,
      drop,
      routeDistanceKm,
      routeDurationMin,
    });
  }

  const otpPayload = generateOtpPayload();

  const ride = await Ride.create({
    riderId,
    estimateId: usedEstimate ? usedEstimate._id : null,
    pickup: {
      address: pickup.address || '',
      lat: pickup.lat,
      lng: pickup.lng,
    },
    drop: {
      address: drop.address || '',
      lat: drop.lat,
      lng: drop.lng,
    },
    distanceKm: fareData.distanceKm,
    durationMin: fareData.durationMin,
    fare: fareData.fare,
    estimatedFare: fareData.fare,
    fareLocked: true,
    surgeMultiplier: fareData.surgeMultiplier,
    fareBreakdown: fareData.breakdown,
    status: 'SEARCHING',
    paymentMethod,
    paymentStatus: 'PENDING',
    ...otpPayload,
  });

  if (usedEstimate) {
    await Estimate.updateOne(
      { _id: usedEstimate._id, usedByRideId: null },
      { $set: { usedByRideId: ride._id } }
    );
  }

  let dispatchResult = null;
  try {
    dispatchResult = await startDispatch(ride._id);
  } catch (err) {
    dispatchResult = { status: 'DISPATCH_ERROR', message: err.message };
  }

  const freshRide = (await Ride.findById(ride._id)) || ride;
  return { ride: freshRide, dispatch: dispatchResult };
}

export async function getRideById({ rideId, actorUser }) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required');
    }
    const db = readLocalDb();
    const ride = db.rides.find((r) => String(r._id) === String(rideId));
    if (!ride) throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);

    if (actorUser.role === 'RIDER') {
      if (String(ride.riderId) !== String(actorUser._id)) {
        throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access this ride');
      }
    } else if (actorUser.role === 'CAPTAIN') {
      const captain = await getCaptainByUserId(actorUser._id);
      if (!captain || !ride.captainId || String(ride.captainId) !== String(captain._id)) {
        throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access this ride');
      }
    } else if (actorUser.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Role is not authorized to access rides');
    }

    if (ride.captainId) {
      const cap = db.captains.find((c) => String(c._id) === String(ride.captainId));
      if (cap) {
        const capUser = getLocalUserById(cap.userId);
        return {
          ...ride,
          captain: {
            id: String(cap._id),
            name: capUser?.name || null,
            phone: capUser?.phone || null,
            rating: cap.rating ?? null,
            vehicleNumber: cap.vehicleNumber,
            vehicleModel: cap.vehicleModel,
            vehicleColour: cap.vehicleColour,
            location: cap.location,
          },
        };
      }
    }
    return ride;
  }

  const ride = await Ride.findById(rideId).populate({
    path: 'captainId',
    select: 'userId vehicleNumber vehicleModel vehicleColour rating location heading speed',
    populate: { path: 'userId', select: 'name phone' },
  });
  if (!ride) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }

  if (actorUser.role === 'RIDER') {
    if (String(ride.riderId) !== String(actorUser._id)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access this ride');
    }
  } else if (actorUser.role === 'CAPTAIN') {
    const captain = await getCaptainByUserId(actorUser._id);
    const rideCapId = ride.captainId?._id || ride.captainId;
    if (!captain || !rideCapId || String(rideCapId) !== String(captain._id)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to access this ride');
    }
  } else if (actorUser.role !== 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Role is not authorized to access rides');
  }

  return ride;
}

export async function markCaptainArriving({ rideId, captainUserId }) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required');
    }
    const captain = await getCaptainByUserId(captainUserId);
    if (!captain) throw new AppError(403, 'FORBIDDEN', 'No captain profile associated with this account');
    const db = readLocalDb();
    const ride = db.rides.find((r) => String(r._id) === String(rideId));
    if (!ride) throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
    if (!ride.captainId || String(ride.captainId) !== String(captain._id)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the assigned captain can mark arrival');
    }
    if (ride.status !== 'ASSIGNED') {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot mark ARRIVING from status ${ride.status}`);
    }
    const now = new Date().toISOString();
    ride.status = 'ARRIVING';
    ride.arrivedAt = now;
    ride.updatedAt = now;
    writeLocalDb(db);
    emitRideUpdate(ride, { eta: 0, otp: null });
    emitAdminEvent('RIDE_ARRIVING', { rideId: String(ride._id), captainId: String(captain._id), arrivedAt: now });
    return ride;
  }

  const captain = await getCaptainByUserId(captainUserId);
  if (!captain) {
    throw new AppError(403, 'FORBIDDEN', 'No captain profile associated with this account');
  }

  const existing = await Ride.findById(rideId);
  if (!existing) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }
  if (!existing.captainId || String(existing.captainId) !== String(captain._id)) {
    throw new AppError(403, 'FORBIDDEN', 'Only the assigned captain can mark arrival');
  }
  if (existing.status !== 'ASSIGNED') {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      `Cannot mark ARRIVING from status ${existing.status}`
    );
  }

  const now = new Date();
  const updated = await Ride.findOneAndUpdate(
    { _id: rideId, captainId: captain._id, status: 'ASSIGNED' },
    { $set: { status: 'ARRIVING', arrivedAt: now } },
    { new: true }
  );

  if (!updated) {
    throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Ride is no longer in ASSIGNED status');
  }

  emitRideUpdate(updated, { eta: 0, otp: null });
  emitAdminEvent('RIDE_ARRIVING', {
    rideId: String(updated._id),
    captainId: String(captain._id),
    arrivedAt: now.toISOString(),
  });

  return updated;
}

export async function verifyOtpAndStartRide({ rideId, captainUserId, otp }) {
  return verifyRideOtpAndStart({
    rideId,
    captainUserId,
    otp,
    emitRideUpdate,
    emitAdminEvent,
  });
}

export async function startRideWithoutBypass({ rideId, captainUserId }) {
  if (!isDbConnected()) {
    throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required');
  }

  const captain = await getCaptainByUserId(captainUserId);
  if (!captain) {
    throw new AppError(403, 'FORBIDDEN', 'No captain profile associated with this account');
  }

  const ride = await Ride.findById(rideId);
  if (!ride) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }
  if (!ride.captainId || String(ride.captainId) !== String(captain._id)) {
    throw new AppError(403, 'FORBIDDEN', 'Only the assigned captain can start this ride');
  }
  if (ride.status === 'IN_PROGRESS') {
    throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Ride is already in progress');
  }
  if (!ride.otpVerified) {
    throw new AppError(400, 'OTP_NOT_VERIFIED', 'OTP verification is required before starting the ride');
  }
  throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot start ride in status ${ride.status}`);
}

export async function completeRide({
  rideId,
  actorUser,
  actualDistanceKm = null,
  actualDurationMin = null,
}) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required');
    }
    const db = readLocalDb();
    const ride = db.rides.find((r) => String(r._id) === String(rideId));
    if (!ride) throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
    if (actorUser.role === 'CAPTAIN') {
      const captain = await getCaptainByUserId(actorUser._id);
      if (!captain || !ride.captainId || String(ride.captainId) !== String(captain._id)) {
        throw new AppError(403, 'FORBIDDEN', 'Only the assigned captain can complete this ride');
      }
    } else if (actorUser.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'Not authorized to complete this ride');
    }
    if (ride.status !== 'IN_PROGRESS') {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot complete ride in status ${ride.status}`);
    }
    const now = new Date();
    const elapsedMin = ride.startedAt
      ? Math.max(1, Math.ceil((now.getTime() - new Date(ride.startedAt).getTime()) / 60000))
      : ride.durationMin;
    const finalPricing = calculateFinalFareOnCompletion({
      ride,
      actualDistanceKm,
      actualDurationMin: actualDurationMin ?? elapsedMin,
    });
    ride.status = 'COMPLETED';
    ride.completedAt = now.toISOString();
    ride.actualDistanceKm = finalPricing.actualDistanceKm;
    ride.actualDurationMin = finalPricing.actualDurationMin;
    ride.finalFare = finalPricing.finalFare;
    ride.fare = finalPricing.finalFare;
    ride.fareLocked = finalPricing.fareLocked;
    ride.fareBreakdown = finalPricing.breakdown;
    ride.updatedAt = ride.completedAt;
    writeLocalDb(db);

    if (ride.captainId) {
      await releaseCaptainFromRide(ride.captainId, ride._id);
    }
    const earningSettlement = await settleCaptainEarningForCompletedRide({ ride });
    emitRideUpdate(ride, { otp: null });
    emitAdminEvent('RIDE_COMPLETED', {
      rideId: String(ride._id),
      finalFare: ride.finalFare,
      paymentStatus: ride.paymentStatus,
      completedAt: ride.completedAt,
    });
    return { ride, earningSettlement, paymentTransaction: null };
  }

  const ride = await Ride.findById(rideId);
  if (!ride) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }

  if (actorUser.role === 'CAPTAIN') {
    const captain = await getCaptainByUserId(actorUser._id);
    if (!captain || !ride.captainId || String(ride.captainId) !== String(captain._id)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the assigned captain can complete this ride');
    }
  } else if (actorUser.role !== 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Not authorized to complete this ride');
  }

  if (ride.status !== 'IN_PROGRESS') {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      `Cannot complete ride in status ${ride.status}`
    );
  }

  const now = new Date();
  const elapsedMin = ride.startedAt
    ? Math.max(1, Math.ceil((now.getTime() - new Date(ride.startedAt).getTime()) / 60000))
    : ride.durationMin;

  const finalPricing = calculateFinalFareOnCompletion({
    ride,
    actualDistanceKm,
    actualDurationMin: actualDurationMin ?? elapsedMin,
  });

  const result = await runWithOptionalTransaction(async (session) => {
    const opts = session ? { new: true, session } : { new: true };

    const completedRide = await Ride.findOneAndUpdate(
      { _id: rideId, status: 'IN_PROGRESS' },
      {
        $set: {
          status: 'COMPLETED',
          completedAt: now,
          actualDistanceKm: finalPricing.actualDistanceKm,
          actualDurationMin: finalPricing.actualDurationMin,
          finalFare: finalPricing.finalFare,
          fare: finalPricing.finalFare,
          fareLocked: finalPricing.fareLocked,
          fareBreakdown: finalPricing.breakdown,
        },
      },
      opts
    );

    if (!completedRide) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Ride is no longer in IN_PROGRESS status');
    }

    if (completedRide.captainId) {
      await releaseCaptainFromRide(completedRide.captainId, completedRide._id, session);
    }

    const earningSettlement = await settleCaptainEarningForCompletedRide({
      ride: completedRide,
      session,
    });

    let paymentTransaction = null;
    let finalRide = completedRide;

    // For WALLET payment method, settle automatically if rider has sufficient balance.
    // Never mark CASH/MOCK_ONLINE as PAID without explicit payment processing via /pay.
    if (completedRide.paymentMethod === 'WALLET' && completedRide.paymentStatus !== 'PAID') {
      try {
        const debitResult = await debitWallet({
          userId: completedRide.riderId,
          role: 'RIDER',
          amount: finalPricing.finalFare,
          type: 'RIDE_PAYMENT',
          paymentMethod: 'WALLET',
          description: `Auto wallet settlement for ride ${completedRide._id}`,
          idempotencyKey: `ride_pay_${completedRide._id}`,
          rideId: completedRide._id,
          riderId: completedRide.riderId,
          captainId: completedRide.captainId,
          session,
        });
        paymentTransaction = debitResult.transaction;
        finalRide = await Ride.findOneAndUpdate(
          { _id: completedRide._id, paymentStatus: { $in: ['PENDING', 'FAILED'] } },
          { $set: { paymentStatus: 'PAID', paidAt: now } },
          opts
        );
      } catch (err) {
        if (err?.code !== 'INSUFFICIENT_BALANCE') {
          throw err;
        }
        // Leave paymentStatus as PENDING so rider can top up and call /pay
      }
    }

    return { ride: finalRide || completedRide, earningSettlement, paymentTransaction };
  });

  emitRideUpdate(result.ride, { otp: null });
  emitAdminEvent('RIDE_COMPLETED', {
    rideId: String(result.ride._id),
    captainId: result.ride.captainId ? String(result.ride.captainId) : null,
    finalFare: result.ride.finalFare,
    paymentStatus: result.ride.paymentStatus,
    completedAt: now.toISOString(),
  });

  return result;
}

export async function cancelRide({ rideId, actorUser, reason = '' }) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required');
    }
    const db = readLocalDb();
    const ride = db.rides.find((r) => String(r._id) === String(rideId));
    if (!ride) throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
    if (!['SEARCHING', 'ASSIGNED', 'ARRIVING'].includes(ride.status)) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot cancel ride in status ${ride.status}`);
    }
    if (actorUser.role === 'RIDER' && String(ride.riderId) !== String(actorUser._id)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only cancel your own rides');
    }
    const now = new Date().toISOString();
    ride.status = 'CANCELLED';
    ride.cancelledAt = now;
    ride.cancelledBy = String(actorUser._id);
    ride.cancelledByRole = actorUser.role;
    ride.cancellationReason = String(reason || '').trim() || null;
    ride.otp = null;
    ride.otpHash = null;
    ride.updatedAt = now;
    for (const offer of db.offers) {
      if (String(offer.rideId) === String(ride._id) && offer.status === 'PENDING') {
        offer.status = 'CANCELLED';
        offer.respondedAt = now;
      }
    }
    writeLocalDb(db);
    if (ride.captainId) {
      await releaseCaptainFromRide(ride.captainId, ride._id);
    }
    emitRideUpdate(ride, { otp: null });
    return ride;
  }

  const ride = await Ride.findById(rideId);
  if (!ride) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }

  if (!['SEARCHING', 'ASSIGNED', 'ARRIVING'].includes(ride.status)) {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      `Cannot cancel ride in status ${ride.status}`
    );
  }

  if (actorUser.role === 'RIDER') {
    if (String(ride.riderId) !== String(actorUser._id)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only cancel your own rides');
    }
  } else if (actorUser.role === 'CAPTAIN') {
    const captain = await getCaptainByUserId(actorUser._id);
    if (!captain || !ride.captainId || String(ride.captainId) !== String(captain._id)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the assigned captain can cancel this ride');
    }
    if (!['ASSIGNED', 'ARRIVING'].includes(ride.status)) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Captain cannot cancel an unassigned ride');
    }
  } else if (actorUser.role !== 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Role is not authorized to cancel rides');
  }

  const now = new Date();
  const isCaptainCancellation = actorUser.role === 'CAPTAIN';

  const updatedRide = await runWithOptionalTransaction(async (session) => {
    const opts = session ? { new: true, session } : { new: true };
    const prevCaptainId = ride.captainId;

    const updateSet = isCaptainCancellation
      ? {
          status: 'SEARCHING',
          captainId: null,
          assignedAt: null,
          arrivedAt: null,
          cancellationReason: String(reason || '').trim() || 'Captain cancelled',
        }
      : {
          status: 'CANCELLED',
          cancelledAt: now,
          cancelledBy: actorUser._id,
          cancelledByRole: actorUser.role,
          cancellationReason: String(reason || '').trim() || null,
          otp: null,
          otpHash: null,
        };

    const updated = await Ride.findOneAndUpdate(
      { _id: rideId, status: { $in: ['SEARCHING', 'ASSIGNED', 'ARRIVING'] } },
      { $set: updateSet },
      opts
    );

    if (!updated) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Ride can no longer be cancelled');
    }

    if (!isCaptainCancellation) {
      await Offer.updateMany(
        { rideId: updated._id, status: 'PENDING' },
        { $set: { status: 'CANCELLED', respondedAt: now } },
        session ? { session } : {}
      );
    }

    if (prevCaptainId) {
      await releaseCaptainFromRide(prevCaptainId, updated._id, session);
    }

    return updated;
  });

  emitRideUpdate(updatedRide, { otp: null });
  emitAdminEvent(isCaptainCancellation ? 'RIDE_REDISPATCHED' : 'RIDE_CANCELLED', {
    rideId: String(updatedRide._id),
    cancelledByRole: actorUser.role,
    reason: updatedRide.cancellationReason,
    timestamp: now.toISOString(),
  });

  if (isCaptainCancellation) {
    try {
      await startDispatch(updatedRide._id);
    } catch {
      // Dispatch errors (e.g. no captains) are handled inside startDispatch
    }
  }

  return updatedRide;
}

export async function getRideHistory({
  actorUser,
  page = 1,
  limit = 10,
  status,
  from,
  to,
}) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required');
    }
    const db = readLocalDb();
    let list = db.rides;
    if (actorUser.role === 'RIDER') {
      list = list.filter((r) => String(r.riderId) === String(actorUser._id));
    } else if (actorUser.role === 'CAPTAIN') {
      const captain = await getCaptainByUserId(actorUser._id);
      list = captain ? list.filter((r) => String(r.captainId) === String(captain._id)) : [];
    }
    if (status) list = list.filter((r) => r.status === status);
    list = [...list]
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .map((r) => {
        const { otp, otpHash, ...safe } = r;
        return safe;
      });
    const total = list.length;
    const skip = (page - 1) * limit;
    return {
      rides: list.slice(skip, skip + limit),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  const query = {};
  if (actorUser.role === 'RIDER') {
    query.riderId = actorUser._id;
  } else if (actorUser.role === 'CAPTAIN') {
    const captain = await getCaptainByUserId(actorUser._id);
    if (!captain) {
      return {
        rides: [],
        pagination: { page, limit, total: 0, totalPages: 1 },
      };
    }
    query.captainId = captain._id;
  } else if (actorUser.role !== 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Role is not authorized to view ride history');
  }

  if (status) query.status = status;
  if (from || to) {
    query.createdAt = {};
    if (from) query.createdAt.$gte = new Date(from);
    if (to) query.createdAt.$lte = new Date(to);
  }

  const skip = (page - 1) * limit;
  const [rides, total] = await Promise.all([
    Ride.find(query)
      .select('-otp -otpHash')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Ride.countDocuments(query),
  ]);

  return {
    rides,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

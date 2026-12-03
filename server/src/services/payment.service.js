import Ride, { PAYMENT_METHODS } from '../models/Ride.js';
import Transaction from '../models/Transaction.js';
import { env } from '../config/env.js';
import { isDbConnected } from '../config/db.js';
import { newLocalId, readLocalDb, writeLocalDb } from '../config/localDb.js';
import { AppError } from '../middlewares/error.middleware.js';
import { getCaptainById, getCaptainByUserId } from '../utils/captain.utils.js';
import { calculateCommissionSplit } from './fare.service.js';
import { creditWallet, debitWallet, runWithOptionalTransaction } from './wallet.service.js';

/**
 * Records captain earnings and platform commission for a COMPLETED ride.
 * Idempotent across retries and refuses non-completed rides.
 */
export async function settleCaptainEarningForCompletedRide({ ride, session = null }) {
  if (!ride || ride.status !== 'COMPLETED') {
    return { settled: false, reason: 'RIDE_NOT_COMPLETED' };
  }
  if (!ride.captainId) {
    return { settled: false, reason: 'NO_CAPTAIN_ASSIGNED' };
  }

  const fareAmount = Number(ride.finalFare ?? ride.fare);
  const { platformCommission, captainShare } = calculateCommissionSplit(fareAmount);

  const captain = await getCaptainById(ride.captainId);
  const captainUserId = captain?.userId || null;

  const earningKey = `earning_${ride._id}`;
  const commissionKey = `commission_${ride._id}`;

  if (!isDbConnected() && env.nodeEnv !== 'production') {
    const db = readLocalDb();
    const existingEarning = db.transactions.find(
      (t) => String(t.rideId) === String(ride._id) && t.type === 'CAPTAIN_EARNING' && t.status === 'SUCCESS'
    );
    let earningTransaction = existingEarning || null;
    if (!existingEarning && captainUserId && captainShare > 0) {
      const creditResult = await creditWallet({
        userId: captainUserId,
        role: 'CAPTAIN',
        amount: captainShare,
        type: 'CAPTAIN_EARNING',
        paymentMethod: ride.paymentMethod || 'CASH',
        description: `Captain earning for ride ${ride._id}`,
        idempotencyKey: earningKey,
        rideId: ride._id,
        riderId: ride.riderId,
        captainId: ride.captainId,
        captainUserId,
        metadata: { finalFare: fareAmount, platformCommission },
      });
      earningTransaction = creditResult.transaction;
    }
    return { settled: true, captainShare, platformCommission, earningTransaction };
  }

  const existingEarning = await Transaction.findOne(
    { rideId: ride._id, type: 'CAPTAIN_EARNING', status: 'SUCCESS' },
    null,
    session ? { session } : {}
  );

  let earningTransaction = existingEarning;
  if (!existingEarning && captainUserId && captainShare > 0) {
    try {
      const creditResult = await creditWallet({
        userId: captainUserId,
        role: 'CAPTAIN',
        amount: captainShare,
        type: 'CAPTAIN_EARNING',
        paymentMethod: ride.paymentMethod || 'CASH',
        description: `Captain earning for ride ${ride._id}`,
        idempotencyKey: earningKey,
        rideId: ride._id,
        riderId: ride.riderId,
        captainId: ride.captainId,
        captainUserId,
        metadata: {
          finalFare: fareAmount,
          platformCommission,
        },
        session,
      });
      earningTransaction = creditResult.transaction;
    } catch (err) {
      if (err?.code !== 'DUPLICATE_TRANSACTION') {
        throw err;
      }
    }
  }

  if (platformCommission > 0) {
    const existingCommission = await Transaction.findOne(
      { rideId: ride._id, type: 'PLATFORM_COMMISSION', status: 'SUCCESS' },
      null,
      session ? { session } : {}
    );
    if (!existingCommission) {
      try {
        await Transaction.create(
          [
            {
              userId: captainUserId || ride.riderId,
              rideId: ride._id,
              riderId: ride.riderId,
              captainId: ride.captainId,
              captainUserId,
              type: 'PLATFORM_COMMISSION',
              direction: 'NEUTRAL',
              amount: platformCommission,
              paymentMethod: ride.paymentMethod || 'CASH',
              status: 'SUCCESS',
              idempotencyKey: commissionKey,
              description: `Platform commission for ride ${ride._id}`,
              metadata: { finalFare: fareAmount, captainShare },
            },
          ],
          session ? { session } : {}
        );
      } catch (err) {
        if (err?.code !== 11000) {
          throw err;
        }
      }
    }
  }

  return { settled: true, captainShare, platformCommission, earningTransaction };
}

/**
 * Processes payment for a COMPLETED ride without trusting frontend amount overrides.
 */
export async function processRidePayment({
  rideId,
  actorUser,
  paymentMethod,
  amount,
  simulateFailure = false,
}) {
  if (!isDbConnected() && env.nodeEnv === 'production') {
    throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for payment processing');
  }

  if (!isDbConnected()) {
    const db = readLocalDb();
    const ride = db.rides.find((r) => String(r._id) === String(rideId));
    if (!ride) throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
    if (ride.status !== 'COMPLETED') {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot pay for ride in status ${ride.status}`);
    }
    const method = paymentMethod || ride.paymentMethod || 'CASH';
    if (!PAYMENT_METHODS.includes(method)) {
      throw new AppError(400, 'VALIDATION_ERROR', `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}`);
    }
    if (ride.paymentStatus === 'PAID') {
      throw new AppError(409, 'ALREADY_PAID', 'Ride has already been paid');
    }
    const authoritativeAmount = Number(ride.finalFare ?? ride.fare);
    if (simulateFailure) {
      ride.paymentStatus = 'FAILED';
      ride.paymentMethod = method;
      writeLocalDb(db);
      throw new AppError(402, 'PAYMENT_FAILED', 'Payment processing failed');
    }

    let transaction = null;
    if (method === 'WALLET') {
      const debitRes = await debitWallet({
        userId: ride.riderId,
        role: 'RIDER',
        amount: authoritativeAmount,
        type: 'RIDE_PAYMENT',
        paymentMethod: 'WALLET',
        description: `Wallet payment for ride ${ride._id}`,
        idempotencyKey: `ride_pay_${ride._id}`,
        rideId: ride._id,
        riderId: ride.riderId,
        captainId: ride.captainId,
      });
      transaction = debitRes.transaction;
    } else {
      const freshDb = readLocalDb();
      transaction = {
        _id: newLocalId(),
        userId: String(ride.riderId),
        rideId: String(ride._id),
        riderId: String(ride.riderId),
        captainId: ride.captainId ? String(ride.captainId) : null,
        type: 'RIDE_PAYMENT',
        direction: 'DEBIT',
        amount: authoritativeAmount,
        paymentMethod: method,
        status: 'SUCCESS',
        idempotencyKey: `ride_pay_${ride._id}`,
        description: `${method} payment for ride ${ride._id}`,
        createdAt: new Date().toISOString(),
      };
      freshDb.transactions.push(transaction);
      writeLocalDb(freshDb);
    }

    const updatedDb = readLocalDb();
    const targetRide = updatedDb.rides.find((r) => String(r._id) === String(rideId));
    targetRide.paymentStatus = 'PAID';
    targetRide.paymentMethod = method;
    targetRide.paidAt = new Date().toISOString();
    targetRide.updatedAt = targetRide.paidAt;
    writeLocalDb(updatedDb);

    await settleCaptainEarningForCompletedRide({ ride: targetRide });
    return { ride: targetRide, transaction };
  }

  const ride = await Ride.findById(rideId);
  if (!ride) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }

  if (ride.status !== 'COMPLETED') {
    throw new AppError(409, 'INVALID_STATE_TRANSITION', `Cannot pay for ride in status ${ride.status}`);
  }

  const method = paymentMethod || ride.paymentMethod || 'CASH';
  if (!PAYMENT_METHODS.includes(method)) {
    throw new AppError(400, 'VALIDATION_ERROR', `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}`);
  }

  // Authorization
  if (actorUser.role === 'RIDER') {
    if (String(ride.riderId) !== String(actorUser._id)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not authorized to pay for this ride');
    }
  } else if (actorUser.role === 'CAPTAIN') {
    const captain = await getCaptainByUserId(actorUser._id);
    if (!captain || !ride.captainId || String(ride.captainId) !== String(captain._id)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the assigned captain can confirm ride payment');
    }
    if (method !== 'CASH') {
      throw new AppError(403, 'FORBIDDEN', 'Captains can only confirm CASH payments');
    }
  } else if (actorUser.role !== 'ADMIN') {
    throw new AppError(403, 'FORBIDDEN', 'Role is not authorized to process ride payments');
  }

  if (ride.paymentStatus === 'PAID') {
    throw new AppError(409, 'ALREADY_PAID', 'Ride has already been paid');
  }

  const authoritativeAmount = Number(ride.finalFare ?? ride.fare);
  if (!Number.isFinite(authoritativeAmount) || authoritativeAmount <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Ride fare is invalid for payment');
  }

  // Reject untrusted or mismatched client-supplied amounts
  if (amount !== undefined && amount !== null) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Payment amount must be a positive number');
    }
    if (Math.abs(amount - authoritativeAmount) > 0.01) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Payment amount (${amount}) does not match authoritative fare (${authoritativeAmount})`
      );
    }
  }

  if (simulateFailure) {
    await Ride.findOneAndUpdate(
      { _id: rideId, status: 'COMPLETED', paymentStatus: { $in: ['PENDING', 'FAILED'] } },
      { $set: { paymentStatus: 'FAILED', paymentMethod: method } }
    );
    await Transaction.create({
      userId: ride.riderId,
      rideId: ride._id,
      riderId: ride.riderId,
      captainId: ride.captainId,
      type: 'RIDE_PAYMENT',
      direction: 'DEBIT',
      amount: authoritativeAmount,
      paymentMethod: method,
      status: 'FAILED',
      description: `Failed payment attempt for ride ${ride._id}`,
    });
    throw new AppError(402, 'PAYMENT_FAILED', 'Payment processing failed');
  }

  return runWithOptionalTransaction(async (session) => {
    const opts = session ? { new: true, session } : { new: true };

    const claimedRide = await Ride.findOneAndUpdate(
      { _id: rideId, status: 'COMPLETED', paymentStatus: { $in: ['PENDING', 'FAILED'] } },
      { $set: { paymentStatus: 'PROCESSING', paymentMethod: method } },
      opts
    );

    if (!claimedRide) {
      throw new AppError(409, 'ALREADY_PAID', 'Ride payment is already paid or currently processing');
    }

    const now = new Date();
    const payIdempotencyKey = `ride_pay_${claimedRide._id}`;
    let transaction = null;

    try {
      if (method === 'WALLET') {
        const debitResult = await debitWallet({
          userId: claimedRide.riderId,
          role: 'RIDER',
          amount: authoritativeAmount,
          type: 'RIDE_PAYMENT',
          paymentMethod: 'WALLET',
          description: `Wallet payment for ride ${claimedRide._id}`,
          idempotencyKey: payIdempotencyKey,
          rideId: claimedRide._id,
          riderId: claimedRide.riderId,
          captainId: claimedRide.captainId,
          session,
        });
        transaction = debitResult.transaction;
      } else {
        const [createdTx] = await Transaction.create(
          [
            {
              userId: claimedRide.riderId,
              rideId: claimedRide._id,
              riderId: claimedRide.riderId,
              captainId: claimedRide.captainId,
              type: 'RIDE_PAYMENT',
              direction: 'DEBIT',
              amount: authoritativeAmount,
              paymentMethod: method,
              status: 'SUCCESS',
              idempotencyKey: payIdempotencyKey,
              description: `${method} payment for ride ${claimedRide._id}`,
            },
          ],
          session ? { session } : {}
        );
        transaction = createdTx;
      }

      const paidRide = await Ride.findOneAndUpdate(
        { _id: rideId, paymentStatus: 'PROCESSING' },
        { $set: { paymentStatus: 'PAID', paymentMethod: method, paidAt: now } },
        opts
      );

      await settleCaptainEarningForCompletedRide({ ride: paidRide, session });

      return { ride: paidRide, transaction };
    } catch (err) {
      if (!session) {
        await Ride.updateOne(
          { _id: rideId, paymentStatus: 'PROCESSING' },
          { $set: { paymentStatus: 'FAILED' } }
        );
      }
      if (err?.code === 11000) {
        throw new AppError(409, 'ALREADY_PAID', 'Duplicate payment for this ride was rejected');
      }
      throw err;
    }
  });
}

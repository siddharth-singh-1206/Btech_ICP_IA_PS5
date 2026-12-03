import crypto from 'crypto';
import Ride from '../models/Ride.js';
import { AppError, sendSuccess } from '../middlewares/error.middleware.js';
import { emitAdminEvent } from '../services/ride.service.js';
import { createAndStoreEstimate } from '../services/fare.service.js';
import { processRidePayment } from '../services/payment.service.js';
import { getRideRatings, submitRideRating } from '../services/rating.service.js';
import {
  cancelRide,
  completeRide,
  createRide,
  getRideById,
  getRideHistory,
  markCaptainArriving,
  serializeRideForUser,
  startRideWithoutBypass,
  verifyOtpAndStartRide,
} from '../services/ride.service.js';
import {
  assertValidObjectId,
  validateCompleteRideBody,
  validateCreateRideBody,
  validatePaginationAndDateQuery,
  validatePaymentBody,
  validatePickupAndDrop,
  validateRatingBody,
  validateVerifyOtpBody,
} from '../validators/ride.validator.js';

export async function estimateFareHandler(req, res, next) {
  try {
    const { pickup, drop, routeDistanceKm, routeDurationMin } = validatePickupAndDrop(req.body);
    const estimate = await createAndStoreEstimate({
      riderId: req.user._id,
      pickup,
      drop,
      routeDistanceKm,
      routeDurationMin,
    });

    return sendSuccess(
      res,
      {
        estimateId: estimate._id,
        distanceKm: estimate.distanceKm,
        durationMin: estimate.durationMin,
        fare: estimate.fare,
        surgeMultiplier: estimate.surgeMultiplier,
        breakdown: estimate.fareBreakdown,
        expiresAt: estimate.expiresAt,
      },
      'Fare estimated successfully'
    );
  } catch (err) {
    next(err);
  }
}

export async function createRideHandler(req, res, next) {
  try {
    const payload = validateCreateRideBody(req.body);
    const { ride, dispatch } = await createRide({
      riderId: req.user._id,
      ...payload,
    });

    return sendSuccess(
      res,
      {
        ride: serializeRideForUser(ride, req.user),
        dispatch,
      },
      'Ride created and dispatch started',
      201
    );
  } catch (err) {
    next(err);
  }
}

export async function getRideHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');

    const ride = await getRideById({ rideId, actorUser: req.user });
    return sendSuccess(
      res,
      { ride: serializeRideForUser(ride, req.user) },
      'Ride details retrieved'
    );
  } catch (err) {
    next(err);
  }
}

export async function getRideHistoryHandler(req, res, next) {
  try {
    const query = validatePaginationAndDateQuery(req.query);
    const history = await getRideHistory({
      actorUser: req.user,
      ...query,
    });
    return sendSuccess(res, history, 'Ride history retrieved');
  } catch (err) {
    next(err);
  }
}

export async function markArrivingHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');

    const ride = await markCaptainArriving({
      rideId,
      captainUserId: req.user._id,
    });
    return sendSuccess(
      res,
      { ride: serializeRideForUser(ride, req.user) },
      'Ride status updated to ARRIVING'
    );
  } catch (err) {
    next(err);
  }
}

export async function verifyOtpHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');
    const { otp } = validateVerifyOtpBody(req.body);

    const ride = await verifyOtpAndStartRide({
      rideId,
      captainUserId: req.user._id,
      otp,
    });

    return sendSuccess(
      res,
      { ride: serializeRideForUser(ride, req.user) },
      'OTP verified and ride started'
    );
  } catch (err) {
    next(err);
  }
}

export async function startRideHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');

    await startRideWithoutBypass({
      rideId,
      captainUserId: req.user._id,
    });
  } catch (err) {
    next(err);
  }
}

export async function completeRideHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');
    const { actualDistanceKm, actualDurationMin } = validateCompleteRideBody(req.body);

    const result = await completeRide({
      rideId,
      actorUser: req.user,
      actualDistanceKm,
      actualDurationMin,
    });

    return sendSuccess(
      res,
      {
        ride: serializeRideForUser(result.ride, req.user),
        earningSettlement: result.earningSettlement,
        paymentTransaction: result.paymentTransaction,
      },
      'Ride completed successfully'
    );
  } catch (err) {
    next(err);
  }
}

export async function cancelRideHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';

    const ride = await cancelRide({
      rideId,
      actorUser: req.user,
      reason,
    });

    return sendSuccess(
      res,
      { ride: serializeRideForUser(ride, req.user) },
      'Ride cancelled successfully'
    );
  } catch (err) {
    next(err);
  }
}

export async function payRideHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');
    const paymentPayload = validatePaymentBody(req.body);

    const result = await processRidePayment({
      rideId,
      actorUser: req.user,
      ...paymentPayload,
    });

    return sendSuccess(
      res,
      {
        ride: serializeRideForUser(result.ride, req.user),
        transaction: result.transaction,
      },
      'Ride payment processed successfully'
    );
  } catch (err) {
    next(err);
  }
}

export async function submitRatingHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');
    const { rating, feedback } = validateRatingBody(req.body);

    const created = await submitRideRating({
      rideId,
      actorUser: req.user,
      rating,
      feedback,
    });

    return sendSuccess(res, { rating: created }, 'Rating submitted successfully', 201);
  } catch (err) {
    next(err);
  }
}

export async function getRatingsHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');

    const ratings = await getRideRatings({ rideId, actorUser: req.user });
    return sendSuccess(res, { ratings }, 'Ride ratings retrieved');
  } catch (err) {
    next(err);
  }
}

export async function createShareLinkHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');

    const ride = await Ride.findById(rideId);
    if (!ride) throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
    if (req.user.role !== 'ADMIN' && String(ride.riderId) !== String(req.user._id)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the rider can share this trip');
    }
    if (!['SEARCHING', 'ASSIGNED', 'ARRIVING', 'IN_PROGRESS'].includes(ride.status)) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Cannot share a ride that has already ended');
    }

    if (!ride.shareToken) {
      ride.shareToken = crypto.randomBytes(24).toString('hex');
      ride.shareTokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await ride.save();
    }

    return sendSuccess(
      res,
      { shareToken: ride.shareToken, trackPath: `/track/${ride.shareToken}` },
      'Shareable trip link generated'
    );
  } catch (err) {
    next(err);
  }
}

export async function getPublicTrackedRideHandler(req, res, next) {
  try {
    const { token } = req.params;
    if (!token || token.length < 16) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid tracking token');
    }

    const ride = await Ride.findOne({ shareToken: token })
      .populate({ path: 'captainId', select: 'vehicleNumber vehicleModel vehicleColour location userId', populate: { path: 'userId', select: 'name' } })
      .lean();

    if (!ride) {
      throw new AppError(404, 'NOT_FOUND', 'Tracking link not found');
    }

    if (
      ['COMPLETED', 'CANCELLED', 'NO_CAPTAIN'].includes(ride.status) ||
      (ride.shareTokenExpiresAt && new Date(ride.shareTokenExpiresAt) <= new Date())
    ) {
      throw new AppError(410, 'TRACK_EXPIRED', 'This trip has ended and the tracking link has expired');
    }

    const captain = ride.captainId
      ? {
          firstName: String(ride.captainId.userId?.name || 'Captain').split(' ')[0],
          vehicleModel: ride.captainId.vehicleModel,
          vehicleNumber: ride.captainId.vehicleNumber,
          vehicleColour: ride.captainId.vehicleColour,
          location: ride.captainId.location,
        }
      : null;

    return sendSuccess(
      res,
      {
        trip: {
          status: ride.status,
          pickup: ride.pickup,
          drop: ride.drop,
          durationMin: ride.durationMin,
          captain,
          updatedAt: ride.updatedAt,
        },
      },
      'Live trip tracking details'
    );
  } catch (err) {
    next(err);
  }
}

export async function triggerSosHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');

    const ride = await Ride.findById(rideId);
    if (!ride) throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);

    const { lat = null, lng = null, note = 'Emergency SOS triggered' } = req.body || {};
    const incident = {
      reportedBy: req.user._id,
      role: req.user.role,
      lat: typeof lat === 'number' ? lat : ride.pickup?.lat ?? null,
      lng: typeof lng === 'number' ? lng : ride.pickup?.lng ?? null,
      note: String(note || 'Emergency SOS triggered').slice(0, 300),
      createdAt: new Date(),
    };

    ride.sosIncidents.push(incident);
    await ride.save();

    emitAdminEvent('SOS_INCIDENT', {
      rideId: String(ride._id),
      incident,
    });

    return sendSuccess(
      res,
      {
        incident,
        notice: 'SOS incident logged for platform safety review. This does not place an emergency phone call.',
      },
      'SOS incident logged',
      201
    );
  } catch (err) {
    next(err);
  }
}

export async function openDisputeHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    assertValidObjectId(rideId, 'rideId');

    const reason = String(req.body?.reason || '').trim();
    if (reason.length < 5) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Dispute reason must be at least 5 characters');
    }

    const ride = await Ride.findById(rideId);
    if (!ride) throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
    if (String(ride.riderId) !== String(req.user._id)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the rider can open a dispute on this ride');
    }
    if (ride.status !== 'COMPLETED') {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Disputes can only be opened for completed rides');
    }
    if (ride.dispute?.status && ride.dispute.status !== 'NONE') {
      throw new AppError(409, 'DISPUTE_EXISTS', `Dispute is already ${ride.dispute.status}`);
    }

    ride.dispute = {
      status: 'OPEN',
      reason,
      reportedBy: req.user._id,
      reportedAt: new Date(),
    };
    await ride.save();

    return sendSuccess(res, { dispute: ride.dispute }, 'Dispute submitted', 201);
  } catch (err) {
    next(err);
  }
}

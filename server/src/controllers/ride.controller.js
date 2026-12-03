import { sendSuccess } from '../middlewares/error.middleware.js';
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

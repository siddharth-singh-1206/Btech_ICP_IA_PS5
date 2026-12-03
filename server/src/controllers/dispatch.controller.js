import { sendSuccess, AppError } from '../middlewares/error.middleware.js';
import { isValidCoordinates } from '../utils/geo.utils.js';
import {
  acceptOffer,
  createMockRide,
  declineOffer,
  getDispatchStatus,
  startDispatch,
} from '../services/dispatch.service.js';

export async function startRideDispatchHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    const result = await startDispatch(rideId);
    return sendSuccess(res, result, 'Dispatch initiated');
  } catch (err) {
    next(err);
  }
}

export async function getDispatchStatusHandler(req, res, next) {
  try {
    const { rideId } = req.params;
    const result = await getDispatchStatus(rideId);
    return sendSuccess(res, result, 'Dispatch status retrieved');
  } catch (err) {
    next(err);
  }
}

export async function acceptOfferHandler(req, res, next) {
  try {
    const { offerId } = req.params;
    const result = await acceptOffer(offerId, req.user._id);
    return sendSuccess(res, result, 'Offer accepted and ride assigned');
  } catch (err) {
    next(err);
  }
}

export async function declineOfferHandler(req, res, next) {
  try {
    const { offerId } = req.params;
    const result = await declineOffer(offerId, req.user._id);
    return sendSuccess(res, result, 'Offer declined');
  } catch (err) {
    next(err);
  }
}

/**
 * Temporary mock endpoint to create a ride for testing dispatch before Person 2's Ride module is integrated.
 */
export async function createMockRideHandler(req, res, next) {
  try {
    const { pickup, drop, fare } = req.body || {};
    if (!isValidCoordinates(pickup?.lat, pickup?.lng) || !isValidCoordinates(drop?.lat, drop?.lng)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'pickup and drop with valid numeric lat/lng are required');
    }
    const ride = createMockRide({
      riderId: req.user._id,
      pickup,
      drop,
      fare: fare ?? 65,
    });
    const dispatchResult = await startDispatch(ride._id);
    return sendSuccess(res, { ride, dispatch: dispatchResult }, 'Mock ride created and dispatch started', 201);
  } catch (err) {
    next(err);
  }
}

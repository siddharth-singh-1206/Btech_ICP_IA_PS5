import Ride from '../models/Ride.js';
import Rating from '../models/Rating.js';
import { isDbConnected } from '../config/db.js';
import { AppError } from '../middlewares/error.middleware.js';
import { getCaptainByUserId } from '../utils/captain.utils.js';

export async function submitRideRating({ rideId, actorUser, rating, feedback = '' }) {
  if (!isDbConnected()) {
    throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for ride ratings');
  }

  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new AppError(400, 'VALIDATION_ERROR', 'rating must be an integer between 1 and 5');
  }

  const ride = await Ride.findById(rideId);
  if (!ride) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }

  if (ride.status !== 'COMPLETED') {
    throw new AppError(409, 'RIDE_NOT_COMPLETED', 'Ratings can only be submitted for completed rides');
  }

  let raterRole;
  let rateeUserId = null;

  if (actorUser.role === 'RIDER') {
    if (String(ride.riderId) !== String(actorUser._id)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only rate rides you booked');
    }
    if (!ride.captainId) {
      throw new AppError(409, 'INVALID_STATE_TRANSITION', 'Cannot rate a ride without an assigned captain');
    }
    if (ride.ratingSubmitted) {
      throw new AppError(409, 'DUPLICATE_RATING', 'You have already rated this ride');
    }
    raterRole = 'RIDER';
  } else if (actorUser.role === 'CAPTAIN') {
    const captain = await getCaptainByUserId(actorUser._id);
    if (!captain || !ride.captainId || String(ride.captainId) !== String(captain._id)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the assigned captain can rate the rider');
    }
    if (ride.captainRatingSubmitted) {
      throw new AppError(409, 'DUPLICATE_RATING', 'You have already rated this ride');
    }
    raterRole = 'CAPTAIN';
    rateeUserId = ride.riderId;
  } else {
    throw new AppError(403, 'FORBIDDEN', 'Only riders and captains can submit ride ratings');
  }

  try {
    const created = await Rating.create({
      rideId: ride._id,
      raterId: actorUser._id,
      raterRole,
      rateeUserId,
      captainId: ride.captainId,
      rating,
      feedback: String(feedback || '').trim(),
    });

    const flagField = raterRole === 'RIDER' ? 'ratingSubmitted' : 'captainRatingSubmitted';
    await Ride.updateOne({ _id: ride._id }, { $set: { [flagField]: true } });

    return created;
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError(409, 'DUPLICATE_RATING', 'Rating has already been submitted for this ride');
    }
    throw err;
  }
}

export async function getRideRatings({ rideId, actorUser }) {
  if (!isDbConnected()) {
    throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required');
  }

  const ride = await Ride.findById(rideId);
  if (!ride) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }

  if (actorUser.role === 'RIDER' && String(ride.riderId) !== String(actorUser._id)) {
    throw new AppError(403, 'FORBIDDEN', 'Not authorized to view ratings for this ride');
  }
  if (actorUser.role === 'CAPTAIN') {
    const captain = await getCaptainByUserId(actorUser._id);
    if (!captain || !ride.captainId || String(ride.captainId) !== String(captain._id)) {
      throw new AppError(403, 'FORBIDDEN', 'Not authorized to view ratings for this ride');
    }
  }

  return Rating.find({ rideId }).sort({ createdAt: -1 }).lean();
}

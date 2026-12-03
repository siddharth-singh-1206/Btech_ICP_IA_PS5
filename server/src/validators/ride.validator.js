import mongoose from 'mongoose';
import { AppError } from '../middlewares/error.middleware.js';
import { PAYMENT_METHODS, RIDE_STATUSES } from '../models/Ride.js';
import { isValidCoordinates } from '../utils/geo.utils.js';

export function assertValidObjectId(id, label = 'id') {
  if (!id || !mongoose.Types.ObjectId.isValid(String(id))) {
    throw new AppError(400, 'VALIDATION_ERROR', `Invalid ${label}`);
  }
}

export function validatePickupAndDrop(body = {}) {
  const { pickup, drop } = body;
  if (!pickup || !isValidCoordinates(pickup.lat, pickup.lng)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'pickup with valid numeric lat and lng is required');
  }
  if (!drop || !isValidCoordinates(drop.lat, drop.lng)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'drop with valid numeric lat and lng is required');
  }

  let routeDistanceKm = null;
  if (body.distanceKm !== undefined && body.distanceKm !== null) {
    if (typeof body.distanceKm !== 'number' || !Number.isFinite(body.distanceKm) || body.distanceKm < 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'distanceKm must be a non-negative number');
    }
    routeDistanceKm = body.distanceKm;
  }

  let routeDurationMin = null;
  if (body.durationMin !== undefined && body.durationMin !== null) {
    if (typeof body.durationMin !== 'number' || !Number.isFinite(body.durationMin) || body.durationMin <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'durationMin must be a positive number');
    }
    routeDurationMin = body.durationMin;
  }

  return {
    pickup: {
      address: typeof pickup.address === 'string' ? pickup.address.trim() : '',
      lat: pickup.lat,
      lng: pickup.lng,
    },
    drop: {
      address: typeof drop.address === 'string' ? drop.address.trim() : '',
      lat: drop.lat,
      lng: drop.lng,
    },
    routeDistanceKm,
    routeDurationMin,
  };
}

export function validateCreateRideBody(body = {}) {
  const base = validatePickupAndDrop(body);

  let estimateId = null;
  if (body.estimateId !== undefined && body.estimateId !== null && body.estimateId !== '') {
    assertValidObjectId(body.estimateId, 'estimateId');
    estimateId = body.estimateId;
  }

  const paymentMethod = body.paymentMethod || 'CASH';
  if (!PAYMENT_METHODS.includes(paymentMethod)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}`
    );
  }

  return {
    ...base,
    estimateId,
    paymentMethod,
  };
}

export function validateVerifyOtpBody(body = {}) {
  const { otp } = body;
  if (otp === undefined || otp === null) {
    throw new AppError(400, 'VALIDATION_ERROR', 'otp is required');
  }
  const normalized = String(otp).trim();
  if (!/^\d{4}$/.test(normalized)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'otp must be a 4-digit code');
  }
  return { otp: normalized };
}

export function validateCompleteRideBody(body = {}) {
  let actualDistanceKm = null;
  if (body.actualDistanceKm !== undefined && body.actualDistanceKm !== null) {
    if (
      typeof body.actualDistanceKm !== 'number' ||
      !Number.isFinite(body.actualDistanceKm) ||
      body.actualDistanceKm < 0
    ) {
      throw new AppError(400, 'VALIDATION_ERROR', 'actualDistanceKm must be a non-negative number');
    }
    actualDistanceKm = body.actualDistanceKm;
  }

  let actualDurationMin = null;
  if (body.actualDurationMin !== undefined && body.actualDurationMin !== null) {
    if (
      typeof body.actualDurationMin !== 'number' ||
      !Number.isFinite(body.actualDurationMin) ||
      body.actualDurationMin <= 0
    ) {
      throw new AppError(400, 'VALIDATION_ERROR', 'actualDurationMin must be a positive number');
    }
    actualDurationMin = body.actualDurationMin;
  }

  return { actualDistanceKm, actualDurationMin };
}

export function validatePaymentBody(body = {}) {
  const { paymentMethod, amount, simulateFailure = false } = body;
  if (paymentMethod !== undefined && !PAYMENT_METHODS.includes(paymentMethod)) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `paymentMethod must be one of: ${PAYMENT_METHODS.join(', ')}`
    );
  }
  if (amount !== undefined && amount !== null) {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'amount must be a positive number');
    }
  }
  return {
    paymentMethod,
    amount,
    simulateFailure: Boolean(simulateFailure),
  };
}

export function validateRatingBody(body = {}) {
  const { rating, feedback = '' } = body;
  if (typeof rating !== 'number' || !Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new AppError(400, 'VALIDATION_ERROR', 'rating must be an integer between 1 and 5');
  }
  if (feedback !== undefined && typeof feedback !== 'string') {
    throw new AppError(400, 'VALIDATION_ERROR', 'feedback must be a string');
  }
  if (String(feedback || '').length > 500) {
    throw new AppError(400, 'VALIDATION_ERROR', 'feedback must not exceed 500 characters');
  }
  return { rating, feedback: String(feedback || '').trim() };
}

export function validatePaginationAndDateQuery(query = {}, allowedStatuses = RIDE_STATUSES) {
  const rawPage = query.page !== undefined ? Number(query.page) : 1;
  const rawLimit = query.limit !== undefined ? Number(query.limit) : 10;

  if (!Number.isInteger(rawPage) || rawPage < 1) {
    throw new AppError(400, 'VALIDATION_ERROR', 'page must be a positive integer');
  }
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
    throw new AppError(400, 'VALIDATION_ERROR', 'limit must be an integer between 1 and 50');
  }

  let status;
  if (query.status !== undefined && query.status !== '') {
    if (!allowedStatuses.includes(query.status)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `status must be one of: ${allowedStatuses.join(', ')}`
      );
    }
    status = query.status;
  }

  let from;
  if (query.from) {
    const parsedFrom = new Date(query.from);
    if (Number.isNaN(parsedFrom.getTime())) {
      throw new AppError(400, 'VALIDATION_ERROR', 'from must be a valid date');
    }
    from = parsedFrom;
  }

  let to;
  if (query.to) {
    const parsedTo = new Date(query.to);
    if (Number.isNaN(parsedTo.getTime())) {
      throw new AppError(400, 'VALIDATION_ERROR', 'to must be a valid date');
    }
    to = parsedTo;
  }

  if (from && to && from > to) {
    throw new AppError(400, 'VALIDATION_ERROR', 'from date must not be after to date');
  }

  return {
    page: rawPage,
    limit: rawLimit,
    status,
    from,
    to,
  };
}

import mongoose from 'mongoose';
import Estimate from '../models/Estimate.js';
import Ride from '../models/Ride.js';
import { env } from '../config/env.js';
import { isDbConnected } from '../config/db.js';

const localEstimates = new Map();

export function getLocalEstimateById(id) {
  return localEstimates.get(String(id)) || null;
}

export function markLocalEstimateUsed(id, rideId) {
  const est = localEstimates.get(String(id));
  if (est) {
    est.usedByRideId = String(rideId);
  }
}
import { AppError } from '../middlewares/error.middleware.js';
import { getCaptainModel } from '../utils/captain.utils.js';
import { estimateEtaMinutes, haversineDistanceKm, isValidCoordinates } from '../utils/geo.utils.js';

export const PRICING_CONFIG = Object.freeze({
  baseFare: Number(process.env.FARE_BASE) || 20,
  perKmRate: Number(process.env.FARE_PER_KM) || 8,
  perMinRate: Number(process.env.FARE_PER_MIN) || 1,
  minFare: Number(process.env.FARE_MIN) || 25,
  maxSurgeMultiplier: Number(process.env.FARE_MAX_SURGE) || 2.0,
  defaultSurgeMultiplier: Number(process.env.FARE_DEFAULT_SURGE) || 1.0,
  distanceToleranceRatio: Number(process.env.FARE_DISTANCE_TOLERANCE) || 0.2,
  commissionRate: Number(process.env.PLATFORM_COMMISSION_RATE) || 0.2,
  estimateTtlMs: Number(process.env.ESTIMATE_TTL_MS) || 10 * 60 * 1000,
});

function roundCurrency(value) {
  return Number(Number(value).toFixed(2));
}

export function calculateCommissionSplit(fareAmount) {
  const total = Math.max(0, roundCurrency(fareAmount));
  const platformCommission = roundCurrency(total * PRICING_CONFIG.commissionRate);
  const captainShare = roundCurrency(total - platformCommission);
  return {
    commissionRate: PRICING_CONFIG.commissionRate,
    platformCommission,
    captainShare,
  };
}

export function clampSurgeMultiplier(surge) {
  const numeric = Number(surge);
  if (!Number.isFinite(numeric) || numeric < 1) {
    return PRICING_CONFIG.defaultSurgeMultiplier;
  }
  return Number(Math.min(numeric, PRICING_CONFIG.maxSurgeMultiplier).toFixed(2));
}

/**
 * Computes demand/supply surge on the backend (capped at PRICING_CONFIG.maxSurgeMultiplier).
 */
export async function computeBackendSurgeMultiplier() {
  if (!isDbConnected()) {
    return PRICING_CONFIG.defaultSurgeMultiplier;
  }

  try {
    const CaptainModel = await getCaptainModel();
    if (!CaptainModel) {
      return PRICING_CONFIG.defaultSurgeMultiplier;
    }

    const [searchingRides, availableCaptains] = await Promise.all([
      Ride.countDocuments({ status: 'SEARCHING' }),
      CaptainModel.countDocuments({
        approvalStatus: 'APPROVED',
        isOnline: true,
        isAvailable: true,
        activeRideId: null,
      }),
    ]);

    if (searchingRides <= 0) return 1.0;
    if (availableCaptains <= 0) return PRICING_CONFIG.maxSurgeMultiplier;

    const demandRatio = searchingRides / availableCaptains;
    if (demandRatio <= 1) return 1.0;
    const rawSurge = 1 + (demandRatio - 1) * 0.25;
    return clampSurgeMultiplier(rawSurge);
  } catch {
    return PRICING_CONFIG.defaultSurgeMultiplier;
  }
}

export function computeFareFromDistanceAndTime({ distanceKm, durationMin, surgeMultiplier = 1 }) {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'distanceKm must be a non-negative number');
  }
  if (typeof durationMin !== 'number' || !Number.isFinite(durationMin) || durationMin <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'durationMin must be a positive number');
  }

  const clampedSurge = clampSurgeMultiplier(surgeMultiplier);
  const baseFare = PRICING_CONFIG.baseFare;
  const distanceCharge = roundCurrency(distanceKm * PRICING_CONFIG.perKmRate);
  const timeCharge = roundCurrency(durationMin * PRICING_CONFIG.perMinRate);
  const rawTotal = (baseFare + distanceCharge + timeCharge) * clampedSurge;
  const minFareApplied = rawTotal < PRICING_CONFIG.minFare;
  const fare = Math.max(PRICING_CONFIG.minFare, Math.round(rawTotal));
  const commission = calculateCommissionSplit(fare);

  return {
    fare,
    surgeMultiplier: clampedSurge,
    breakdown: {
      baseFare,
      distanceCharge,
      timeCharge,
      minFareApplied,
      surgeMultiplier: clampedSurge,
      ...commission,
    },
  };
}

/**
 * Authoritatively calculates distance, duration, surge, and fare on the backend.
 * Uses validated route distance when plausible, falling back to Haversine distance.
 */
export async function calculateFareMetrics({
  pickup,
  drop,
  routeDistanceKm = null,
  routeDurationMin = null,
  surgeOverride = null,
}) {
  if (!pickup || !isValidCoordinates(pickup.lat, pickup.lng)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Valid pickup lat/lng coordinates are required');
  }
  if (!drop || !isValidCoordinates(drop.lat, drop.lng)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Valid drop lat/lng coordinates are required');
  }

  const straightLineKm = haversineDistanceKm(pickup.lat, pickup.lng, drop.lat, drop.lng);

  let distanceKm = straightLineKm;
  if (routeDistanceKm !== null && routeDistanceKm !== undefined) {
    if (typeof routeDistanceKm !== 'number' || !Number.isFinite(routeDistanceKm) || routeDistanceKm < 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'routeDistanceKm must be a non-negative number');
    }
    // Guard against spoofed/unrealistically small route distances from client
    const minPlausibleKm = straightLineKm < 0.1 ? 0 : straightLineKm * 0.9;
    const maxPlausibleKm = Math.max(straightLineKm * 5, 250);
    if (routeDistanceKm >= minPlausibleKm && routeDistanceKm <= maxPlausibleKm) {
      distanceKm = Number(routeDistanceKm.toFixed(3));
    }
  }

  let durationMin = estimateEtaMinutes(distanceKm);
  if (routeDurationMin !== null && routeDurationMin !== undefined) {
    if (typeof routeDurationMin !== 'number' || !Number.isFinite(routeDurationMin) || routeDurationMin <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'routeDurationMin must be a positive number');
    }
    const maxPlausibleMin = Math.max(distanceKm * 15, 180);
    if (routeDurationMin <= maxPlausibleMin) {
      durationMin = Math.max(1, Math.ceil(routeDurationMin));
    }
  }

  const surgeMultiplier =
    surgeOverride !== null && surgeOverride !== undefined
      ? clampSurgeMultiplier(surgeOverride)
      : await computeBackendSurgeMultiplier();

  const fareData = computeFareFromDistanceAndTime({
    distanceKm,
    durationMin,
    surgeMultiplier,
  });

  return {
    distanceKm,
    durationMin,
    ...fareData,
  };
}

export async function createAndStoreEstimate({
  riderId,
  pickup,
  drop,
  routeDistanceKm = null,
  routeDurationMin = null,
}) {
  if (!isDbConnected() && env.nodeEnv === 'production') {
    throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for fare estimation');
  }

  const metrics = await calculateFareMetrics({
    pickup,
    drop,
    routeDistanceKm,
    routeDurationMin,
  });

  const expiresAt = new Date(Date.now() + PRICING_CONFIG.estimateTtlMs);
  const estimatePayload = {
    riderId,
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
    distanceKm: metrics.distanceKm,
    durationMin: metrics.durationMin,
    fare: metrics.fare,
    surgeMultiplier: metrics.surgeMultiplier,
    fareBreakdown: metrics.breakdown,
    expiresAt,
  };

  if (!isDbConnected()) {
    const localEstimate = {
      _id: String(new mongoose.Types.ObjectId()),
      ...estimatePayload,
      usedByRideId: null,
      createdAt: new Date(),
    };
    localEstimates.set(localEstimate._id, localEstimate);
    return localEstimate;
  }

  const estimate = await Estimate.create(estimatePayload);
  return estimate;
}

/**
 * Applies the 20% distance tolerance fare-locking rule at ride completion.
 */
export function calculateFinalFareOnCompletion({
  ride,
  actualDistanceKm = null,
  actualDurationMin = null,
}) {
  const estimatedDistance = Number(ride.distanceKm || 0);
  const estimatedFare = Number(ride.estimatedFare ?? ride.fare);
  const lockedSurge = clampSurgeMultiplier(ride.surgeMultiplier || 1);

  if (actualDistanceKm === null || actualDistanceKm === undefined) {
    const commission = calculateCommissionSplit(estimatedFare);
    return {
      finalFare: estimatedFare,
      fareLocked: true,
      actualDistanceKm: estimatedDistance,
      actualDurationMin: ride.durationMin || 1,
      breakdown: {
        ...(ride.fareBreakdown?.toObject ? ride.fareBreakdown.toObject() : ride.fareBreakdown || {}),
        ...commission,
      },
    };
  }

  if (typeof actualDistanceKm !== 'number' || !Number.isFinite(actualDistanceKm) || actualDistanceKm < 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'actualDistanceKm must be a non-negative number');
  }

  const resolvedDuration =
    actualDurationMin !== null && actualDurationMin !== undefined
      ? Math.max(1, Math.ceil(actualDurationMin))
      : estimateEtaMinutes(actualDistanceKm);

  const withinTolerance =
    estimatedDistance === 0
      ? actualDistanceKm <= 0.2
      : Math.abs(actualDistanceKm - estimatedDistance) / estimatedDistance <=
        PRICING_CONFIG.distanceToleranceRatio;

  if (withinTolerance) {
    const commission = calculateCommissionSplit(estimatedFare);
    return {
      finalFare: estimatedFare,
      fareLocked: true,
      actualDistanceKm: Number(actualDistanceKm.toFixed(3)),
      actualDurationMin: resolvedDuration,
      breakdown: {
        ...(ride.fareBreakdown?.toObject ? ride.fareBreakdown.toObject() : ride.fareBreakdown || {}),
        ...commission,
      },
    };
  }

  const recalculated = computeFareFromDistanceAndTime({
    distanceKm: Number(actualDistanceKm.toFixed(3)),
    durationMin: resolvedDuration,
    surgeMultiplier: lockedSurge,
  });

  return {
    finalFare: recalculated.fare,
    fareLocked: false,
    actualDistanceKm: Number(actualDistanceKm.toFixed(3)),
    actualDurationMin: resolvedDuration,
    breakdown: recalculated.breakdown,
  };
}

import mongoose from 'mongoose';
import Estimate from '../models/Estimate.js';
import Ride from '../models/Ride.js';
import AdminSettings from '../models/AdminSettings.js';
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
import { encodeGeohash, estimateEtaMinutes, haversineDistanceKm, isValidCoordinates } from '../utils/geo.utils.js';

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

export async function getEffectivePricingConfig() {
  if (!isDbConnected()) return PRICING_CONFIG;
  try {
    const doc = await AdminSettings.findOne({ key: 'default' }).lean();
    if (!doc) return PRICING_CONFIG;
    const commissionRate =
      typeof doc.captainSharePercentage === 'number'
        ? Number(((100 - doc.captainSharePercentage) / 100).toFixed(4))
        : PRICING_CONFIG.commissionRate;
    return {
      ...PRICING_CONFIG,
      baseFare: doc.baseFare ?? PRICING_CONFIG.baseFare,
      perKmRate: doc.perKmFare ?? PRICING_CONFIG.perKmRate,
      perMinRate: doc.perMinuteFare ?? PRICING_CONFIG.perMinRate,
      minFare: doc.minimumFare ?? PRICING_CONFIG.minFare,
      maxSurgeMultiplier: doc.surgeCap ?? PRICING_CONFIG.maxSurgeMultiplier,
      commissionRate,
    };
  } catch {
    return PRICING_CONFIG;
  }
}

export function calculateCommissionSplit(fareAmount, commissionRate = PRICING_CONFIG.commissionRate) {
  const total = Math.max(0, roundCurrency(fareAmount));
  const platformCommission = roundCurrency(total * commissionRate);
  const captainShare = roundCurrency(total - platformCommission);
  return {
    commissionRate,
    platformCommission,
    captainShare,
  };
}

export function clampSurgeMultiplier(surge, maxSurge = PRICING_CONFIG.maxSurgeMultiplier) {
  const numeric = Number(surge);
  if (!Number.isFinite(numeric) || numeric < 1) {
    return PRICING_CONFIG.defaultSurgeMultiplier;
  }
  return Number(Math.min(numeric, maxSurge).toFixed(2));
}

/**
 * Computes demand/supply surge on the backend using precision-6 geohash cells
 * over the last 5 minutes (capped at AdminSettings.surgeCap).
 */
export async function computeBackendSurgeMultiplier(pickup = null, maxSurgeCap = PRICING_CONFIG.maxSurgeMultiplier) {
  if (!isDbConnected()) {
    return PRICING_CONFIG.defaultSurgeMultiplier;
  }

  try {
    const CaptainModel = await getCaptainModel();
    if (!CaptainModel) {
      return PRICING_CONFIG.defaultSurgeMultiplier;
    }

    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000);
    const [recentSearchingRides, onlineCaptains] = await Promise.all([
      Ride.find({ status: 'SEARCHING', createdAt: { $gte: fiveMinAgo } })
        .select('pickup')
        .lean(),
      CaptainModel.find({
        approvalStatus: 'APPROVED',
        isBlocked: { $ne: true },
        isOnline: true,
        isAvailable: true,
        activeRideId: null,
      })
        .select('location')
        .lean(),
    ]);

    const targetCell = pickup && isValidCoordinates(pickup.lat, pickup.lng)
      ? encodeGeohash(pickup.lat, pickup.lng, 6)
      : null;

    let openRequests = recentSearchingRides.length;
    let freeCaptains = onlineCaptains.length;

    if (targetCell) {
      openRequests = recentSearchingRides.filter(
        (r) => r.pickup && encodeGeohash(r.pickup.lat, r.pickup.lng, 6) === targetCell
      ).length;
      freeCaptains = onlineCaptains.filter((c) => {
        const coords = c.location?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) return false;
        return encodeGeohash(coords[1], coords[0], 6) === targetCell;
      }).length;
    }

    const rawSurge = 1 + 0.25 * (openRequests / Math.max(freeCaptains, 1) - 1);
    return clampSurgeMultiplier(rawSurge, maxSurgeCap);
  } catch {
    return PRICING_CONFIG.defaultSurgeMultiplier;
  }
}

export function computeFareFromDistanceAndTime({
  distanceKm,
  durationMin,
  surgeMultiplier = 1,
  pricingConfig = PRICING_CONFIG,
}) {
  if (typeof distanceKm !== 'number' || !Number.isFinite(distanceKm) || distanceKm < 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'distanceKm must be a non-negative number');
  }
  if (typeof durationMin !== 'number' || !Number.isFinite(durationMin) || durationMin <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'durationMin must be a positive number');
  }

  const clampedSurge = clampSurgeMultiplier(surgeMultiplier, pricingConfig.maxSurgeMultiplier);
  const baseFare = pricingConfig.baseFare;
  const distanceCharge = roundCurrency(distanceKm * pricingConfig.perKmRate);
  const timeCharge = roundCurrency(durationMin * pricingConfig.perMinRate);
  const rawTotal = (baseFare + distanceCharge + timeCharge) * clampedSurge;
  const minFareApplied = rawTotal < pricingConfig.minFare;
  const fare = Math.max(pricingConfig.minFare, Math.round(rawTotal));
  const commission = calculateCommissionSplit(fare, pricingConfig.commissionRate);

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

  const pricingConfig = await getEffectivePricingConfig();
  const surgeMultiplier =
    surgeOverride !== null && surgeOverride !== undefined
      ? clampSurgeMultiplier(surgeOverride, pricingConfig.maxSurgeMultiplier)
      : await computeBackendSurgeMultiplier(pickup, pricingConfig.maxSurgeMultiplier);

  const fareData = computeFareFromDistanceAndTime({
    distanceKm,
    durationMin,
    surgeMultiplier,
    pricingConfig,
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

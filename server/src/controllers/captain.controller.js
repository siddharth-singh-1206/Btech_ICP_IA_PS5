import Captain from '../models/Captain.js';
import { env } from '../config/env.js';
import { AppError, sendSuccess } from '../middlewares/error.middleware.js';
import { isDbConnected } from '../config/db.js';
import { getLocalUserById, newLocalId, readLocalDb, writeLocalDb } from '../config/localDb.js';
import { haversineDistanceKm, isValidCoordinates } from '../utils/geo.utils.js';
import { validateOnboarding } from '../validators/captain.validator.js';
import { handleCaptainWentOffline } from '../services/dispatch.service.js';

function captainView(captain, user = captain.userId) {
  const activeRideId = captain.activeRideId ? String(captain.activeRideId) : null;
  return {
    id: String(captain._id),
    userId: String(user?._id || user),
    name: user?.name,
    email: user?.email,
    phone: user?.phone,
    approvalStatus: captain.approvalStatus,
    rejectionReason: captain.rejectionReason || null,
    reviewedAt: captain.reviewedAt || null,
    isBlocked: captain.isBlocked,
    isOnline: captain.isOnline,
    isAvailable: captain.isAvailable,
    activeRideId,
    status: activeRideId ? 'ON_TRIP' : captain.isBlocked ? 'BLOCKED' : captain.isOnline ? 'ONLINE' : 'OFFLINE',
    vehicleNumber: captain.vehicleNumber,
    vehicleModel: captain.vehicleModel,
    vehicleColour: captain.vehicleColour,
    location: captain.location,
    heading: captain.heading,
    speed: captain.speed,
    lastLocationAt: captain.lastLocationAt,
    rating: captain.rating,
    createdAt: captain.createdAt,
  };
}

function requireDatabase() {
  if (!isDbConnected() && env.nodeEnv === 'production') {
    throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is unavailable');
  }
}

export async function onboard(req, res) {
  requireDatabase();
  const errors = validateOnboarding(req.body);
  if (Object.keys(errors).length) {
    throw new AppError(400, 'VALIDATION_ERROR', Object.values(errors).join(' '));
  }

  const { vehicleNumber, vehicleModel, vehicleColour, drivingLicence } = req.body;

  if (!isDbConnected()) {
    const db = readLocalDb();
    const idx = db.captains.findIndex((c) => String(c.userId) === String(req.user._id));
    const existing = idx >= 0 ? db.captains[idx] : null;
    if (existing && existing.approvalStatus !== 'REJECTED') {
      throw new AppError(409, 'CAPTAIN_PROFILE_EXISTS', 'A captain profile already exists for this account');
    }

    const now = new Date().toISOString();
    const record = {
      _id: existing?._id || newLocalId(),
      userId: String(req.user._id),
      approvalStatus: 'PENDING',
      rejectionReason: null,
      reviewedBy: null,
      reviewedAt: null,
      isBlocked: false,
      isOnline: false,
      isAvailable: true,
      activeRideId: null,
      vehicleNumber: vehicleNumber.trim().toUpperCase(),
      vehicleModel: vehicleModel.trim(),
      vehicleColour: vehicleColour.trim(),
      drivingLicence: {
        fileName: drivingLicence.fileName || 'licence-document',
        contentType: drivingLicence.contentType,
        dataUrl: drivingLicence.dataUrl,
      },
      location: existing?.location || { type: 'Point', coordinates: [77.5946, 12.9716] },
      heading: existing?.heading || 0,
      speed: existing?.speed || 0,
      lastLocationAt: existing?.lastLocationAt || now,
      rating: existing?.rating ?? null,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    if (idx >= 0) db.captains[idx] = record;
    else db.captains.push(record);
    writeLocalDb(db);
    return sendSuccess(res, { captain: captainView(record, req.user) }, 'Captain application submitted', 201);
  }
  const existing = await Captain.findOne({ userId: req.user._id });
  if (existing && existing.approvalStatus !== 'REJECTED') {
    throw new AppError(409, 'CAPTAIN_PROFILE_EXISTS', 'A captain profile already exists for this account');
  }

  const profileData = {
    userId: req.user._id,
    approvalStatus: 'PENDING',
    rejectionReason: null,
    reviewedBy: null,
    reviewedAt: null,
    vehicleNumber: vehicleNumber.trim(),
    vehicleModel: vehicleModel.trim(),
    vehicleColour: vehicleColour.trim(),
    drivingLicence: {
      fileName: drivingLicence.fileName || 'licence-document',
      contentType: drivingLicence.contentType,
      dataUrl: drivingLicence.dataUrl,
    },
  };

  const captain = existing
    ? await Captain.findByIdAndUpdate(existing._id, { $set: profileData }, { new: true, runValidators: true })
    : await Captain.create(profileData);

  return sendSuccess(res, { captain: captainView(captain, req.user) }, 'Captain application submitted', 201);
}

export async function getMe(req, res) {
  requireDatabase();
  if (!isDbConnected()) {
    const db = readLocalDb();
    const captain = db.captains.find((c) => String(c.userId) === String(req.user._id));
    if (!captain) throw new AppError(404, 'NOT_FOUND', 'Captain profile not found');
    const user = getLocalUserById(captain.userId) || req.user;
    return sendSuccess(res, { captain: captainView(captain, user) }, 'Captain profile');
  }
  const captain = await Captain.findOne({ userId: req.user._id }).populate('userId', 'name email phone');
  if (!captain) throw new AppError(404, 'NOT_FOUND', 'Captain profile not found');
  return sendSuccess(res, { captain: captainView(captain, captain.userId) }, 'Captain profile');
}

export async function updateAvailability(req, res) {
  requireDatabase();
  if (typeof req.body.isOnline !== 'boolean') {
    throw new AppError(400, 'VALIDATION_ERROR', 'isOnline must be a boolean');
  }

  if (!isDbConnected()) {
    const db = readLocalDb();
    const captain = db.captains.find((c) => String(c.userId) === String(req.user._id));
    if (!captain) throw new AppError(404, 'NOT_FOUND', 'Captain profile not found');
    const user = getLocalUserById(captain.userId) || req.user;

    if (!req.body.isOnline) {
      captain.isOnline = false;
      captain.updatedAt = new Date().toISOString();
      writeLocalDb(db);
      return sendSuccess(res, { captain: captainView(captain, user) }, 'Captain is offline');
    }

    if (captain.approvalStatus !== 'APPROVED' || captain.isBlocked) {
      throw new AppError(403, 'CAPTAIN_NOT_APPROVED', 'Only approved captains can go online');
    }
    if (!captain.isAvailable || captain.activeRideId) {
      throw new AppError(409, 'CAPTAIN_BUSY', 'Captain is not available for new rides');
    }
    captain.isOnline = true;
    const { lat, lng, heading = 0, speed = 0 } = req.body || {};
    if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
      captain.location = { type: 'Point', coordinates: [lng, lat] };
      captain.heading = Number(heading) || 0;
      captain.speed = Number(speed) || 0;
    }
    captain.lastLocationAt = new Date().toISOString();
    captain.updatedAt = captain.lastLocationAt;
    writeLocalDb(db);
    return sendSuccess(res, { captain: captainView(captain, user) }, 'Captain is online');
  }

  if (!req.body.isOnline) {
    const captain = await Captain.findOneAndUpdate(
      { userId: req.user._id },
      { $set: { isOnline: false } },
      { new: true }
    ).populate('userId', 'name email phone');
    if (!captain) throw new AppError(404, 'NOT_FOUND', 'Captain profile not found');
    await handleCaptainWentOffline(captain._id);
    return sendSuccess(res, { captain: captainView(captain, captain.userId) }, 'Captain is offline');
  }

  const { lat, lng, heading = 0, speed = 0 } = req.body || {};
  const onlineSet = { isOnline: true, lastLocationAt: new Date() };
  if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
    onlineSet.location = { type: 'Point', coordinates: [lng, lat] };
    onlineSet.heading = Number(heading) || 0;
    onlineSet.speed = Number(speed) || 0;
  }

  const captain = await Captain.findOneAndUpdate(
    {
      userId: req.user._id,
      approvalStatus: 'APPROVED',
      isBlocked: false,
      isAvailable: true,
      activeRideId: null,
    },
    { $set: onlineSet },
    { new: true }
  ).populate('userId', 'name email phone');

  if (captain) {
    return sendSuccess(res, { captain: captainView(captain, captain.userId) }, 'Captain is online');
  }

  const profile = await Captain.findOne({ userId: req.user._id });
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Captain profile not found');
  if (profile.approvalStatus !== 'APPROVED' || profile.isBlocked) {
    throw new AppError(403, 'CAPTAIN_NOT_APPROVED', 'Only approved captains can go online');
  }
  throw new AppError(409, 'CAPTAIN_BUSY', 'Captain is not available for new rides');
}

export async function getPendingOffer(req, res) {
  requireDatabase();
  const now = new Date();
  if (!isDbConnected()) {
    const db = readLocalDb();
    const captain = db.captains.find((c) => String(c.userId) === String(req.user._id));
    if (!captain) throw new AppError(404, 'NOT_FOUND', 'Captain profile not found');
    const offer = db.offers.find(
      (o) =>
        String(o.captainId) === String(captain._id) &&
        o.status === 'PENDING' &&
        new Date(o.expiresAt) > now
    );
    if (!offer) return sendSuccess(res, { offer: null }, 'No pending offers');
    const ride = db.rides.find((r) => String(r._id) === String(offer.rideId));
    if (!ride || ride.status !== 'SEARCHING') return sendSuccess(res, { offer: null }, 'No pending offers');
    return sendSuccess(
      res,
      {
        offer: {
          offerId: String(offer._id),
          rideId: String(ride._id),
          pickup: ride.pickup,
          drop: ride.drop,
          distanceToPickup: offer.distanceToPickupKm,
          fare: ride.fare ?? 0,
          expiresAt: offer.expiresAt,
        },
      },
      'Pending offer retrieved'
    );
  }

  const captain = await Captain.findOne({ userId: req.user._id }).lean();
  if (!captain) throw new AppError(404, 'NOT_FOUND', 'Captain profile not found');
  const { default: OfferModel } = await import('../models/Offer.js');
  const { default: RideModel } = await import('../models/Ride.js');
  const offer = await OfferModel.findOne({
    captainId: captain._id,
    status: 'PENDING',
    expiresAt: { $gt: now },
  }).lean();
  if (!offer) return sendSuccess(res, { offer: null }, 'No pending offers');
  const ride = await RideModel.findById(offer.rideId).lean();
  if (!ride || ride.status !== 'SEARCHING') return sendSuccess(res, { offer: null }, 'No pending offers');
  return sendSuccess(
    res,
    {
      offer: {
        offerId: String(offer._id),
        rideId: String(ride._id),
        pickup: ride.pickup,
        drop: ride.drop,
        distanceToPickup: offer.distanceToPickupKm,
        fare: ride.fare ?? 0,
        expiresAt: offer.expiresAt,
      },
    },
    'Pending offer retrieved'
  );
}

export async function getNearbyCaptains(req, res) {
  requireDatabase();
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  const radiusKm = Math.min(Math.max(Number(req.query.radiusKm) || 6, 1), 20);

  if (!isValidCoordinates(lat, lng)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Valid numeric lat and lng query parameters are required');
  }

  const staleCutoff = new Date(Date.now() - env.captainStaleMs);
  let candidates = [];

  if (!isDbConnected()) {
    const db = readLocalDb();
    candidates = db.captains.filter(
      (c) =>
        c.approvalStatus === 'APPROVED' &&
        !c.isBlocked &&
        c.isOnline === true &&
        c.isAvailable === true &&
        c.activeRideId === null &&
        c.lastLocationAt &&
        new Date(c.lastLocationAt) >= staleCutoff
    );
  } else {
    candidates = await Captain.find({
      approvalStatus: 'APPROVED',
      isBlocked: false,
      isOnline: true,
      isAvailable: true,
      activeRideId: null,
      lastLocationAt: { $gte: staleCutoff },
    })
      .select('vehicleModel location heading')
      .lean();
  }

  const nearby = candidates
    .map((c) => {
      const coords = c.location?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) return null;
      const [capLng, capLat] = coords;
      if (!isValidCoordinates(capLat, capLng) || (capLat === 0 && capLng === 0)) return null;
      const distKm = haversineDistanceKm(lat, lng, capLat, capLng);
      if (distKm > radiusKm) return null;
      return {
        id: String(c._id),
        vehicleModel: c.vehicleModel || 'Bike Taxi',
        latitude: capLat,
        longitude: capLng,
        heading: c.heading || 0,
        distanceKm: Number(distKm.toFixed(2)),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, 15);

  return sendSuccess(res, { captains: nearby }, 'Nearby available captains');
}

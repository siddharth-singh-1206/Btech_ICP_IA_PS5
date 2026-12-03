import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import Offer from '../models/Offer.js';
import User from '../models/User.js';
import { env } from '../config/env.js';
import { isDbConnected, supportsTransactions } from '../config/db.js';
import { getLocalUserById, newLocalId, readLocalDb, writeLocalDb } from '../config/localDb.js';
import { AppError } from '../middlewares/error.middleware.js';
import { estimateEtaMinutes, haversineDistanceKm, isValidCoordinates } from '../utils/geo.utils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Active server-side offer expiration timers keyed by rideId
const activeTimers = new Map();
// Overall 3-minute dispatch deadline timers keyed by rideId
const dispatchDeadlineTimers = new Map();
// Per-ride lock to prevent concurrent startDispatch calls creating duplicate offers
const dispatchingRides = new Set();

// Optional realtime emitter injected by server/src/realtime/socket.js
let realtimeEmitter = null;

export function setRealtimeEmitter(emitter) {
  realtimeEmitter = emitter;
}

function emitEvent(target, event, payload) {
  if (!realtimeEmitter) return;
  realtimeEmitter(target, event, payload);
}

// ---------------------------------------------------------------------------
// Dynamic model resolution for Person 2 (Ride) & Person 4 (Captain)
// Falls back to temporary in-memory contract mocks if their files/DB aren't ready.
// ---------------------------------------------------------------------------
let cachedModels = null;

async function resolveExternalModels() {
  if (cachedModels) return cachedModels;

  const ridePath = path.resolve(__dirname, '../models/Ride.js');
  const captainPath = path.resolve(__dirname, '../models/Captain.js');

  let RideModel = null;
  let CaptainModel = null;

  if (fs.existsSync(ridePath)) {
    const mod = await import('../models/Ride.js');
    RideModel = mod.default || mod.Ride || null;
  }
  if (fs.existsSync(captainPath)) {
    const mod = await import('../models/Captain.js');
    CaptainModel = mod.default || mod.Captain || null;
  }

  cachedModels = { RideModel, CaptainModel };
  return cachedModels;
}

// Temporary in-memory contract store (used only when Ride.js / Captain.js or DB are absent)
const mockStore = {
  captains: new Map(), // captainId -> captain doc
  captainsByUser: new Map(), // userId -> captainId
  rides: new Map(), // rideId -> ride doc
  offers: new Map(), // offerId -> offer doc
};

export function upsertMockCaptain({
  captainId,
  userId,
  name,
  phone,
  vehicleNumber = 'KA-01-SIM-001',
  vehicleModel = 'Honda Activa',
  approvalStatus = 'APPROVED',
  isOnline = true,
  isAvailable = true,
  lat = 12.9716,
  lng = 77.5946,
  heading = 0,
  speed = 0,
}) {
  const id = String(captainId || new mongoose.Types.ObjectId());
  const uid = String(userId || id);
  const existing = mockStore.captains.get(id);

  const doc = {
    _id: id,
    userId: uid,
    name: name || existing?.name || 'Mock Captain',
    phone: phone || existing?.phone || '9999999999',
    vehicleNumber: existing?.vehicleNumber || vehicleNumber,
    vehicleModel: existing?.vehicleModel || vehicleModel,
    approvalStatus: existing?.approvalStatus || approvalStatus,
    isOnline: existing?.isOnline ?? isOnline,
    isAvailable: existing?.isAvailable ?? isAvailable,
    activeRideId: existing?.activeRideId ?? null,
    location: { type: 'Point', coordinates: [lng, lat] },
    heading,
    speed,
    lastLocationAt: new Date(),
  };

  mockStore.captains.set(id, doc);
  mockStore.captainsByUser.set(uid, id);
  return doc;
}

export function createMockRide({ riderId, pickup, drop, fare = 65, otp = '1234', rideId }) {
  const id = String(rideId || new mongoose.Types.ObjectId());
  const ride = {
    _id: id,
    riderId: String(riderId),
    captainId: null,
    pickup,
    drop,
    fare,
    otp,
    status: 'SEARCHING',
    assignedAt: null,
  };
  mockStore.rides.set(id, ride);
  return ride;
}

export function getMockRide(rideId) {
  return mockStore.rides.get(String(rideId)) || null;
}

export function getMockCaptainByUserId(userId) {
  const cid = mockStore.captainsByUser.get(String(userId));
  return cid ? mockStore.captains.get(cid) || null : null;
}

export async function updateCaptainLocation(userId, { lat, lng, heading = 0, speed = 0 }) {
  if (!isValidCoordinates(lat, lng)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid lat/lng coordinates');
  }

  const { CaptainModel } = await resolveExternalModels();
  const now = new Date();

  if (CaptainModel && isDbConnected()) {
    const updated = await CaptainModel.findOneAndUpdate(
      { userId },
      {
        $set: {
          location: { type: 'Point', coordinates: [lng, lat] },
          heading,
          speed,
          lastLocationAt: now,
        },
      },
      { new: true }
    );
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', 'Captain profile not found for this user');
    }
    return updated;
  }

  // Local JSON DB fallback
  const db = readLocalDb();
  let cap = db.captains.find((c) => String(c.userId) === String(userId));
  if (!cap) {
    cap = {
      _id: newLocalId(),
      userId: String(userId),
      approvalStatus: 'APPROVED',
      isOnline: true,
      isAvailable: true,
      activeRideId: null,
      vehicleNumber: 'KA-01-SIM-001',
      vehicleModel: 'Honda Activa',
      location: { type: 'Point', coordinates: [lng, lat] },
      heading,
      speed,
      lastLocationAt: now.toISOString(),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    db.captains.push(cap);
  } else {
    cap.location = { type: 'Point', coordinates: [lng, lat] };
    cap.heading = heading;
    cap.speed = speed;
    cap.lastLocationAt = now.toISOString();
    cap.updatedAt = now.toISOString();
  }
  writeLocalDb(db);
  return cap;
}

async function fetchRideById(rideId) {
  const { RideModel } = await resolveExternalModels();
  if (RideModel && isDbConnected()) {
    return RideModel.findById(rideId);
  }
  const db = readLocalDb();
  return db.rides.find((r) => String(r._id) === String(rideId)) || mockStore.rides.get(String(rideId)) || null;
}

async function fetchEligibleCaptains() {
  const { CaptainModel } = await resolveExternalModels();
  const staleCutoff = new Date(Date.now() - env.captainStaleMs);

  if (CaptainModel && isDbConnected()) {
    return CaptainModel.find({
      approvalStatus: 'APPROVED',
      isBlocked: { $ne: true },
      isOnline: true,
      isAvailable: true,
      activeRideId: null,
      lastLocationAt: { $gte: staleCutoff },
    }).lean();
  }

  const db = readLocalDb();
  return db.captains.filter(
    (c) =>
      c.approvalStatus === 'APPROVED' &&
      c.isBlocked !== true &&
      c.isOnline === true &&
      c.isAvailable === true &&
      c.activeRideId === null &&
      c.lastLocationAt &&
      new Date(c.lastLocationAt) >= staleCutoff
  );
}

async function getTriedCaptainIdsForRide(rideId) {
  const { RideModel } = await resolveExternalModels();
  if (RideModel && isDbConnected()) {
    const offers = await Offer.find({ rideId }).select('captainId').lean();
    return new Set(offers.map((o) => String(o.captainId)));
  }
  const db = readLocalDb();
  const tried = new Set();
  for (const offer of db.offers) {
    if (String(offer.rideId) === String(rideId)) {
      tried.add(String(offer.captainId));
    }
  }
  return tried;
}

async function createOfferRecord({ rideId, captainId, radiusKm, distanceToPickupKm, expiresAt }) {
  const { RideModel } = await resolveExternalModels();
  if (RideModel && isDbConnected()) {
    return Offer.create({
      rideId,
      captainId,
      radiusKm,
      distanceToPickupKm,
      status: 'PENDING',
      expiresAt,
    });
  }

  const db = readLocalDb();
  const offer = {
    _id: newLocalId(),
    rideId: String(rideId),
    captainId: String(captainId),
    radiusKm,
    distanceToPickupKm,
    status: 'PENDING',
    expiresAt: expiresAt instanceof Date ? expiresAt.toISOString() : expiresAt,
    respondedAt: null,
    createdAt: new Date().toISOString(),
  };
  db.offers.push(offer);
  writeLocalDb(db);
  return offer;
}

function clearRideTimer(rideId) {
  const key = String(rideId);
  const timer = activeTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    activeTimers.delete(key);
  }
}

function clearDispatchDeadlineTimer(rideId) {
  const key = String(rideId);
  const timer = dispatchDeadlineTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    dispatchDeadlineTimers.delete(key);
  }
}

async function markRideNoCaptain(ride) {
  const rideId = String(ride._id);
  clearRideTimer(rideId);
  clearDispatchDeadlineTimer(rideId);

  const { RideModel } = await resolveExternalModels();
  if (RideModel && isDbConnected()) {
    await RideModel.findOneAndUpdate(
      { _id: rideId, status: 'SEARCHING' },
      { $set: { status: 'NO_CAPTAIN' } }
    );
  } else {
    const db = readLocalDb();
    const r = db.rides.find((item) => String(item._id) === rideId);
    if (r && r.status === 'SEARCHING') {
      r.status = 'NO_CAPTAIN';
      r.updatedAt = new Date().toISOString();
      writeLocalDb(db);
    }
  }

  emitEvent(`user:${ride.riderId}`, 'ride:update', {
    rideId,
    status: 'NO_CAPTAIN',
    captain: null,
    eta: null,
    otp: null,
  });

  emitEvent('admin:live', 'admin:live', {
    type: 'NO_CAPTAIN',
    timestamp: new Date().toISOString(),
    data: { rideId },
  });
}

async function getCaptainsWithActivePendingOffers() {
  const now = new Date();
  const { RideModel } = await resolveExternalModels();
  if (RideModel && isDbConnected()) {
    const pending = await Offer.find({ status: 'PENDING', expiresAt: { $gt: now } })
      .select('captainId')
      .lean();
    return new Set(pending.map((o) => String(o.captainId)));
  }
  const db = readLocalDb();
  const busy = new Set();
  for (const offer of db.offers) {
    if (offer.status === 'PENDING' && new Date(offer.expiresAt) > now) {
      busy.add(String(offer.captainId));
    }
  }
  return busy;
}

async function hasActivePendingOfferForRide(rideId) {
  const now = new Date();
  const { RideModel } = await resolveExternalModels();
  if (RideModel && isDbConnected()) {
    const existing = await Offer.findOne({ rideId, status: 'PENDING', expiresAt: { $gt: now } }).lean();
    return existing;
  }
  const db = readLocalDb();
  for (const offer of db.offers) {
    if (String(offer.rideId) === String(rideId) && offer.status === 'PENDING' && new Date(offer.expiresAt) > now) {
      return offer;
    }
  }
  return null;
}

/**
 * Finds the nearest eligible captain within the first matching radius (2 -> 4 -> 6 km)
 * and sends a single sequential offer with a 15-second server-side expiry timer.
 */
export async function dispatchNextCaptain(rideId, startRadiusIndex = 0) {
  const ride = await fetchRideById(rideId);
  if (!ride) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }

  if (ride.status !== 'SEARCHING') {
    return { status: ride.status, offer: null };
  }

  if (!ride.pickup || !isValidCoordinates(ride.pickup.lat, ride.pickup.lng)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Ride pickup coordinates are invalid');
  }

  const [triedCaptainIds, pendingCaptainIds, eligibleCaptains] = await Promise.all([
    getTriedCaptainIdsForRide(rideId),
    getCaptainsWithActivePendingOffers(),
    fetchEligibleCaptains(),
  ]);
  const radii = env.dispatchRadiiKm; // [2, 4, 6]

  let chosenCaptain = null;
  let chosenRadius = null;
  let chosenDistance = null;

  for (let i = startRadiusIndex; i < radii.length; i += 1) {
    const radiusKm = radii[i];
    const candidates = [];

    for (const captain of eligibleCaptains) {
      const cid = String(captain._id);
      if (triedCaptainIds.has(cid) || pendingCaptainIds.has(cid)) continue;
      const coords = captain.location?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) continue;

      const [capLng, capLat] = coords;
      if (!isValidCoordinates(capLat, capLng)) continue;

      const distKm = haversineDistanceKm(ride.pickup.lat, ride.pickup.lng, capLat, capLng);
      if (distKm <= radiusKm) {
        candidates.push({ captain, distKm });
      }
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.distKm - b.distKm);
      chosenCaptain = candidates[0].captain;
      chosenDistance = candidates[0].distKm;
      chosenRadius = radiusKm;
      break;
    }
  }

  if (!chosenCaptain) {
    await markRideNoCaptain(ride);
    return { status: 'NO_CAPTAIN', offer: null };
  }

  const expiresAt = new Date(Date.now() + env.dispatchOfferTtlMs);
  const offer = await createOfferRecord({
    rideId: ride._id,
    captainId: chosenCaptain._id,
    radiusKm: chosenRadius,
    distanceToPickupKm: chosenDistance,
    expiresAt,
  });

  const offerId = String(offer._id);
  const captainId = String(chosenCaptain._id);

  // Schedule server-side 15s timeout
  clearRideTimer(rideId);
  const timer = setTimeout(() => {
    handleOfferTimeout(offerId, String(rideId)).catch((err) => {
      console.error('[Dispatch] Timeout handler error:', err);
    });
  }, env.dispatchOfferTtlMs);
  activeTimers.set(String(rideId), timer);

  // Send offer only to this single captain
  emitEvent(`captain:${captainId}`, 'offer:new', {
    offerId,
    rideId: String(ride._id),
    pickup: ride.pickup,
    drop: ride.drop,
    distanceToPickup: chosenDistance,
    fare: ride.fare ?? 0,
    expiresAt: expiresAt.toISOString(),
  });

  emitEvent('admin:live', 'admin:live', {
    type: 'OFFER_SENT',
    timestamp: new Date().toISOString(),
    data: {
      offerId,
      rideId: String(ride._id),
      captainId,
      radiusKm: chosenRadius,
      distanceToPickupKm: chosenDistance,
      expiresAt: expiresAt.toISOString(),
    },
  });

  return { status: 'OFFER_SENT', offer };
}

export async function startDispatch(rideId) {
  const key = String(rideId);
  if (dispatchingRides.has(key)) {
    throw new AppError(409, 'DISPATCH_IN_PROGRESS', 'Dispatch is already starting for this ride');
  }

  dispatchingRides.add(key);
  try {
    const ride = await fetchRideById(rideId);
    if (!ride) {
      throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
    }
    if (ride.status !== 'SEARCHING') {
      throw new AppError(409, 'RIDE_ALREADY_ASSIGNED', `Ride is already in status ${ride.status}`);
    }

    const activeOffer = await hasActivePendingOfferForRide(rideId);
    if (activeOffer) {
      return { status: 'OFFER_SENT', offer: activeOffer };
    }

    emitEvent('admin:live', 'admin:live', {
      type: 'DISPATCH_STARTED',
      timestamp: new Date().toISOString(),
      data: { rideId: String(ride._id), pickup: ride.pickup },
    });

    // Enforce 3-minute overall dispatch deadline
    if (!dispatchDeadlineTimers.has(key)) {
      const deadlineTimer = setTimeout(async () => {
        dispatchDeadlineTimers.delete(key);
        try {
          const latestRide = await fetchRideById(rideId);
          if (latestRide && latestRide.status === 'SEARCHING') {
            const { RideModel } = await resolveExternalModels();
            if (RideModel && isDbConnected()) {
              await Offer.updateMany(
                { rideId, status: 'PENDING' },
                { $set: { status: 'EXPIRED', respondedAt: new Date() } }
              );
            } else {
              for (const o of mockStore.offers.values()) {
                if (String(o.rideId) === key && o.status === 'PENDING') {
                  o.status = 'EXPIRED';
                  o.respondedAt = new Date();
                }
              }
            }
            await markRideNoCaptain(latestRide);
          }
        } catch (err) {
          console.error('[Dispatch] Overall deadline handler error:', err);
        }
      }, env.dispatchMaxDurationMs);
      dispatchDeadlineTimers.set(key, deadlineTimer);
    }

    return await dispatchNextCaptain(rideId, 0);
  } finally {
    dispatchingRides.delete(key);
  }
}

async function handleOfferTimeout(offerId, rideId) {
  const { RideModel } = await resolveExternalModels();
  const now = new Date();

  let expiredOffer = null;
  if (RideModel && isDbConnected()) {
    expiredOffer = await Offer.findOneAndUpdate(
      { _id: offerId, status: 'PENDING' },
      { $set: { status: 'EXPIRED', respondedAt: now } },
      { new: true }
    );
  } else {
    const db = readLocalDb();
    const o = db.offers.find((item) => String(item._id) === String(offerId));
    if (o && o.status === 'PENDING') {
      o.status = 'EXPIRED';
      o.respondedAt = now.toISOString();
      expiredOffer = o;
      writeLocalDb(db);
    }
  }

  if (!expiredOffer) return;

  emitEvent('admin:live', 'admin:live', {
    type: 'OFFER_EXPIRED',
    timestamp: now.toISOString(),
    data: { offerId: String(offerId), rideId },
  });

  await dispatchNextCaptain(rideId, 0);
}

/**
 * Atomically accepts an offer, locks the captain, and assigns the ride.
 * Uses MongoDB transactions when supported, otherwise safe conditional atomic updates with rollback.
 */
export async function acceptOffer(offerId, captainUserId) {
  const { RideModel, CaptainModel } = await resolveExternalModels();
  const now = new Date();

  // Resolve captain identity for ownership check
  let captainDoc = null;
  if (CaptainModel && isDbConnected()) {
    captainDoc = await CaptainModel.findOne({ userId: captainUserId });
  } else {
    const db = readLocalDb();
    captainDoc = db.captains.find((c) => String(c.userId) === String(captainUserId)) || getMockCaptainByUserId(captainUserId);
  }

  if (!captainDoc) {
    throw new AppError(403, 'FORBIDDEN', 'No captain profile associated with this account');
  }

  const captainId = String(captainDoc._id);

  // Local JSON DB path when DB is offline
  if (!RideModel || !CaptainModel || !isDbConnected()) {
    const db = readLocalDb();
    const capInDb = db.captains.find((c) => String(c.userId) === String(captainUserId));
    if (!capInDb) {
      throw new AppError(403, 'FORBIDDEN', 'No captain profile associated with this account');
    }
    const cid = String(capInDb._id);
    const offer = db.offers.find((o) => String(o._id) === String(offerId));
    if (!offer) {
      throw new AppError(404, 'NOT_FOUND', 'Offer not found');
    }
    if (String(offer.captainId) !== cid) {
      throw new AppError(403, 'FORBIDDEN', 'This offer does not belong to you');
    }
    if (offer.status === 'EXPIRED' || new Date(offer.expiresAt) <= now) {
      offer.status = 'EXPIRED';
      writeLocalDb(db);
      throw new AppError(409, 'OFFER_EXPIRED', 'Offer has expired');
    }
    if (offer.status !== 'PENDING') {
      throw new AppError(409, 'OFFER_EXPIRED', `Offer is no longer pending (${offer.status})`);
    }
    if (!capInDb.isAvailable || capInDb.activeRideId) {
      throw new AppError(409, 'CAPTAIN_BUSY', 'Captain is already assigned to another ride');
    }

    const ride = db.rides.find((r) => String(r._id) === String(offer.rideId));
    if (!ride || ride.status !== 'SEARCHING' || ride.captainId) {
      throw new AppError(409, 'RIDE_ALREADY_ASSIGNED', 'Ride is no longer available');
    }

    const nowIso = now.toISOString();
    offer.status = 'ACCEPTED';
    offer.respondedAt = nowIso;
    capInDb.isAvailable = false;
    capInDb.activeRideId = ride._id;
    capInDb.updatedAt = nowIso;
    ride.status = 'ASSIGNED';
    ride.captainId = cid;
    ride.assignedAt = nowIso;
    ride.updatedAt = nowIso;
    writeLocalDb(db);

    clearRideTimer(ride._id);
    clearDispatchDeadlineTimer(ride._id);
    const eta = estimateEtaMinutes(offer.distanceToPickupKm);
    const capUser = getLocalUserById(capInDb.userId);

    emitEvent(`user:${ride.riderId}`, 'ride:update', {
      rideId: ride._id,
      status: 'ASSIGNED',
      captain: {
        id: capInDb._id,
        name: capUser?.name || null,
        phone: capUser?.phone || null,
        rating: capInDb.rating ?? null,
        vehicleNumber: capInDb.vehicleNumber,
        vehicleModel: capInDb.vehicleModel,
        location: capInDb.location,
      },
      eta,
      otp: ride.otp,
    });

    emitEvent('admin:live', 'admin:live', {
      type: 'RIDE_ASSIGNED',
      timestamp: nowIso,
      data: { rideId: ride._id, captainId: cid, offerId: offer._id },
    });

    return { ride, offer, eta };
  }

  // Real Mongoose path
  const preOffer = await Offer.findById(offerId);
  if (!preOffer) {
    throw new AppError(404, 'NOT_FOUND', 'Offer not found');
  }
  if (String(preOffer.captainId) !== captainId) {
    throw new AppError(403, 'FORBIDDEN', 'This offer does not belong to you');
  }
  if (preOffer.status === 'EXPIRED' || preOffer.expiresAt <= now) {
    if (preOffer.status === 'PENDING') {
      await Offer.updateOne({ _id: offerId, status: 'PENDING' }, { $set: { status: 'EXPIRED', respondedAt: now } });
    }
    throw new AppError(409, 'OFFER_EXPIRED', 'Offer has expired');
  }

  const runAtomicAssignment = async (session = null) => {
    const opts = session ? { new: true, session } : { new: true };

    const acceptedOffer = await Offer.findOneAndUpdate(
      { _id: offerId, captainId, status: 'PENDING', expiresAt: { $gt: now } },
      { $set: { status: 'ACCEPTED', respondedAt: now } },
      opts
    );

    if (!acceptedOffer) {
      throw new AppError(409, 'OFFER_EXPIRED', 'Offer has expired or is no longer pending');
    }

    const lockedCaptain = await CaptainModel.findOneAndUpdate(
      {
        _id: captainId,
        approvalStatus: 'APPROVED',
        isBlocked: { $ne: true },
        isOnline: true,
        isAvailable: true,
        activeRideId: null,
      },
      { $set: { isAvailable: false, activeRideId: acceptedOffer.rideId } },
      opts
    );

    if (!lockedCaptain) {
      if (!session) {
        await Offer.updateOne({ _id: offerId }, { $set: { status: 'CANCELLED' } });
      }
      throw new AppError(409, 'CAPTAIN_BUSY', 'Captain is already assigned to another ride');
    }

    const assignedRide = await RideModel.findOneAndUpdate(
      { _id: acceptedOffer.rideId, status: 'SEARCHING', captainId: null },
      { $set: { status: 'ASSIGNED', captainId, assignedAt: now } },
      opts
    );

    if (!assignedRide) {
      if (!session) {
        await CaptainModel.updateOne(
          { _id: captainId, activeRideId: acceptedOffer.rideId },
          { $set: { isAvailable: true, activeRideId: null } }
        );
        await Offer.updateOne({ _id: offerId }, { $set: { status: 'CANCELLED' } });
      }
      throw new AppError(409, 'RIDE_ALREADY_ASSIGNED', 'Ride is already assigned or cancelled');
    }

    return { acceptedOffer, lockedCaptain, assignedRide };
  };

  let result;
  if (supportsTransactions()) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        result = await runAtomicAssignment(session);
      });
    } finally {
      await session.endSession();
    }
  } else {
    result = await runAtomicAssignment(null);
  }

  const { acceptedOffer, lockedCaptain, assignedRide } = result;
  clearRideTimer(assignedRide._id);
  clearDispatchDeadlineTimer(assignedRide._id);

  const eta = estimateEtaMinutes(acceptedOffer.distanceToPickupKm);
  const captainUser = lockedCaptain.userId
    ? await User.findById(lockedCaptain.userId).select('name phone').lean()
    : null;

  emitEvent(`user:${assignedRide.riderId}`, 'ride:update', {
    rideId: String(assignedRide._id),
    status: 'ASSIGNED',
    captain: {
      id: String(lockedCaptain._id),
      name: captainUser?.name || null,
      phone: captainUser?.phone || null,
      rating: lockedCaptain.rating ?? null,
      vehicleNumber: lockedCaptain.vehicleNumber,
      vehicleModel: lockedCaptain.vehicleModel,
      location: lockedCaptain.location,
    },
    eta,
    otp: assignedRide.otp,
  });

  emitEvent('admin:live', 'admin:live', {
    type: 'RIDE_ASSIGNED',
    timestamp: now.toISOString(),
    data: {
      rideId: String(assignedRide._id),
      captainId: String(lockedCaptain._id),
      offerId: String(acceptedOffer._id),
    },
  });

  return { ride: assignedRide, offer: acceptedOffer, eta };
}

export async function declineOffer(offerId, captainUserId) {
  const { RideModel, CaptainModel } = await resolveExternalModels();
  const now = new Date();

  let captainDoc = null;
  if (CaptainModel && isDbConnected()) {
    captainDoc = await CaptainModel.findOne({ userId: captainUserId });
  } else {
    const db = readLocalDb();
    captainDoc = db.captains.find((c) => String(c.userId) === String(captainUserId)) || getMockCaptainByUserId(captainUserId);
  }

  if (!captainDoc) {
    throw new AppError(403, 'FORBIDDEN', 'No captain profile associated with this account');
  }

  const captainId = String(captainDoc._id);
  let declinedOffer = null;

  if (!RideModel || !isDbConnected()) {
    const db = readLocalDb();
    const capInDb = db.captains.find((c) => String(c.userId) === String(captainUserId));
    if (!capInDb) throw new AppError(403, 'FORBIDDEN', 'No captain profile associated with this account');
    const offer = db.offers.find((o) => String(o._id) === String(offerId));
    if (!offer) throw new AppError(404, 'NOT_FOUND', 'Offer not found');
    if (String(offer.captainId) !== String(capInDb._id)) {
      throw new AppError(403, 'FORBIDDEN', 'This offer does not belong to you');
    }
    if (offer.status !== 'PENDING') {
      throw new AppError(409, 'OFFER_EXPIRED', `Offer is already ${offer.status}`);
    }
    offer.status = 'DECLINED';
    offer.respondedAt = now.toISOString();
    declinedOffer = offer;
    writeLocalDb(db);
  } else {
    declinedOffer = await Offer.findOneAndUpdate(
      { _id: offerId, captainId, status: 'PENDING' },
      { $set: { status: 'DECLINED', respondedAt: now } },
      { new: true }
    );
    if (!declinedOffer) {
      throw new AppError(409, 'OFFER_EXPIRED', 'Offer not found or no longer pending');
    }
  }

  clearRideTimer(declinedOffer.rideId);

  emitEvent('admin:live', 'admin:live', {
    type: 'OFFER_DECLINED',
    timestamp: now.toISOString(),
    data: { offerId: String(offerId), rideId: String(declinedOffer.rideId), captainId },
  });

  // Immediately try the next eligible captain
  const nextResult = await dispatchNextCaptain(String(declinedOffer.rideId), 0);
  return { declinedOffer, next: nextResult };
}

export async function getDispatchStatus(rideId) {
  const ride = await fetchRideById(rideId);
  if (!ride) {
    throw new AppError(404, 'NOT_FOUND', `Ride ${rideId} not found`);
  }

  const { RideModel } = await resolveExternalModels();
  let offers = [];
  if (RideModel && isDbConnected()) {
    offers = await Offer.find({ rideId }).sort({ createdAt: 1 }).lean();
  } else {
    const db = readLocalDb();
    offers = db.offers.filter((o) => String(o.rideId) === String(rideId));
  }

  return {
    rideId: String(ride._id),
    rideStatus: ride.status,
    captainId: ride.captainId ? String(ride.captainId) : null,
    offers,
  };
}

/**
 * Resolves the active PENDING offerId for a captain + ride when socket clients emit { rideId } without offerId.
 */
export async function resolvePendingOfferIdForCaptain(captainUserId, rideId) {
  const { RideModel, CaptainModel } = await resolveExternalModels();
  const now = new Date();
  let captainDoc = null;
  if (CaptainModel && isDbConnected()) {
    captainDoc = await CaptainModel.findOne({ userId: captainUserId }).select('_id').lean();
  } else {
    captainDoc = getMockCaptainByUserId(captainUserId);
  }
  if (!captainDoc) return null;

  const captainId = String(captainDoc._id);
  if (RideModel && isDbConnected()) {
    const offer = await Offer.findOne({
      captainId,
      ...(rideId ? { rideId } : {}),
      status: 'PENDING',
      expiresAt: { $gt: now },
    })
      .select('_id')
      .lean();
    return offer ? String(offer._id) : null;
  }

  for (const offer of mockStore.offers.values()) {
    if (
      String(offer.captainId) === captainId &&
      (!rideId || String(offer.rideId) === String(rideId)) &&
      offer.status === 'PENDING' &&
      new Date(offer.expiresAt) > now
    ) {
      return String(offer._id);
    }
  }
  return null;
}

/**
 * When a captain goes offline while an offer is PENDING, expire it immediately and advance dispatch.
 */
export async function handleCaptainWentOffline(captainId) {
  const { RideModel } = await resolveExternalModels();
  const now = new Date();
  const affectedRideIds = [];

  if (RideModel && isDbConnected()) {
    const pendingOffers = await Offer.find({ captainId, status: 'PENDING' }).lean();
    for (const o of pendingOffers) {
      const updated = await Offer.findOneAndUpdate(
        { _id: o._id, status: 'PENDING' },
        { $set: { status: 'EXPIRED', respondedAt: now } },
        { new: true }
      );
      if (updated) {
        clearRideTimer(updated.rideId);
        affectedRideIds.push(String(updated.rideId));
      }
    }
  } else {
    for (const o of mockStore.offers.values()) {
      if (String(o.captainId) === String(captainId) && o.status === 'PENDING') {
        o.status = 'EXPIRED';
        o.respondedAt = now;
        clearRideTimer(o.rideId);
        affectedRideIds.push(String(o.rideId));
      }
    }
  }

  for (const rideId of affectedRideIds) {
    await dispatchNextCaptain(rideId, 0);
  }
}

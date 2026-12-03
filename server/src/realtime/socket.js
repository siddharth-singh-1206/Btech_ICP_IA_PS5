import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { verifyToken } from '../middlewares/auth.middleware.js';
import User from '../models/User.js';
import { isDbConnected } from '../config/db.js';
import { readLocalDb } from '../config/localDb.js';
import {
  acceptOffer,
  declineOffer,
  getMockCaptainByUserId,
  getMockRide,
  resolvePendingOfferIdForCaptain,
  setRealtimeEmitter,
  updateCaptainLocation,
  upsertMockCaptain,
} from '../services/dispatch.service.js';
import { setRideRealtimeEmitter } from '../services/ride.service.js';
import Ride from '../models/Ride.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function resolveCaptainIdForUser(user) {
  const captainPath = path.resolve(__dirname, '../models/Captain.js');
  if (fs.existsSync(captainPath) && isDbConnected()) {
    const mod = await import('../models/Captain.js');
    const CaptainModel = mod.default || mod.Captain;
    const cap = await CaptainModel.findOne({ userId: user._id }).select('_id').lean();
    return cap ? String(cap._id) : null;
  }

  // Local JSON DB fallback when DB is offline
  const db = readLocalDb();
  const localCap = db.captains.find((c) => String(c.userId) === String(user._id));
  if (localCap) return String(localCap._id);

  // Fallback to mock store when Captain.js is not yet created
  let cap = getMockCaptainByUserId(user._id);
  if (!cap) {
    cap = upsertMockCaptain({
      userId: user._id,
      name: user.name,
      phone: user.phone,
    });
  }
  return String(cap._id);
}

export function initSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.clientUrl,
      credentials: true,
    },
  });

  // Wire dispatch service & ride service emitters -> Socket.io rooms
  const emitToRoom = (room, event, payload) => {
    io.to(room).emit(event, payload);
  };
  setRealtimeEmitter(emitToRoom);
  setRideRealtimeEmitter(emitToRoom);

  // Throttle ride:location updates to Rider (~2 seconds)
  const lastRideLocationEmit = new Map();

  // JWT Socket Authentication Middleware
  io.use(async (socket, next) => {
    try {
      const authToken = socket.handshake.auth?.token;
      const headerToken = socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '');
      const token = authToken || headerToken;

      if (!token) {
        return next(new Error('UNAUTHORIZED: Missing JWT token'));
      }

      const decoded = verifyToken(token);
      if (isDbConnected()) {
        const user = await User.findById(decoded.sub);
        if (!user || !user.isActive) {
          return next(new Error('UNAUTHORIZED: Invalid or inactive user'));
        }
        socket.user = user;
      } else if (env.nodeEnv !== 'production') {
        // Allows socket testing in mock mode if DB is offline
        socket.user = { _id: decoded.sub, role: decoded.role, email: decoded.email, name: 'User' };
      } else {
        return next(new Error('DB_UNAVAILABLE: Database connection is unavailable'));
      }

      next();
    } catch (err) {
      next(new Error('UNAUTHORIZED: Invalid or expired token'));
    }
  });

  io.on('connection', async (socket) => {
    const userId = String(socket.user._id);
    const role = socket.user.role;

    socket.join(`user:${userId}`);

    if (role === 'ADMIN') {
      socket.join('admin:live');
    }

    if (role === 'CAPTAIN') {
      const captainId = await resolveCaptainIdForUser(socket.user);
      if (captainId) {
        socket.captainId = captainId;
        socket.join(`captain:${captainId}`);
      }
    }

    // Captain -> Server: live location update (strictly scoped to socket's own captain)
    socket.on('captain:location', async (payload = {}, ack) => {
      try {
        if (role !== 'CAPTAIN') {
          throw new Error('FORBIDDEN: Only captains can emit captain:location');
        }
        const { lat, lng, heading = 0, speed = 0 } = payload;
        const updated = await updateCaptainLocation(socket.user._id, { lat, lng, heading, speed });

        // Forward live captain position to Rider on active ride (throttled to ~2s)
        if (updated?.activeRideId) {
          const activeRideId = String(updated.activeRideId);
          const nowMs = Date.now();
          const lastSent = lastRideLocationEmit.get(activeRideId) || 0;
          if (nowMs - lastSent >= 2000) {
            lastRideLocationEmit.set(activeRideId, nowMs);
            let riderId = null;
            if (isDbConnected()) {
              const activeRide = await Ride.findById(activeRideId).select('riderId status').lean();
              if (activeRide && ['ASSIGNED', 'ARRIVING', 'IN_PROGRESS'].includes(activeRide.status)) {
                riderId = String(activeRide.riderId);
              }
            } else {
              const mockRide = getMockRide(activeRideId);
              if (mockRide) riderId = String(mockRide.riderId);
            }
            if (riderId) {
              io.to(`user:${riderId}`).emit('ride:location', {
                rideId: activeRideId,
                captainId: String(updated._id),
                lat,
                lng,
                heading,
                speed,
                updatedAt: new Date(nowMs).toISOString(),
              });
            }
          }
        }

        io.to('admin:live').emit('admin:live', {
          type: 'CAPTAIN_LOCATION',
          timestamp: new Date().toISOString(),
          data: {
            captainId: String(updated._id),
            userId,
            lat,
            lng,
            heading,
            speed,
          },
        });

        // Forward live location to the rider of the captain's active ride
        if (updated.activeRideId) {
          let activeRide = null;
          if (isDbConnected()) {
            const ridePath = path.resolve(__dirname, '../models/Ride.js');
            if (fs.existsSync(ridePath)) {
              const rideMod = await import('../models/Ride.js');
              const RideModel = rideMod.default || rideMod.Ride;
              activeRide = await RideModel.findById(updated.activeRideId)
                .select('riderId status')
                .lean();
            }
          } else {
            const db = readLocalDb();
            activeRide = db.rides.find((r) => String(r._id) === String(updated.activeRideId)) || null;
          }
          if (activeRide && ['ASSIGNED', 'ARRIVING', 'IN_PROGRESS'].includes(activeRide.status)) {
            io.to(`user:${activeRide.riderId}`).emit('ride:location', {
              rideId: String(updated.activeRideId),
              location: { lat, lng, heading, speed },
            });
          }
        }

        if (typeof ack === 'function') ack({ success: true });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ success: false, error: { code: err.code || 'VALIDATION_ERROR', message: err.message } });
        }
      }
    });

    // Captain -> Server: accept offer
    socket.on('offer:accept', async (payload = {}, ack) => {
      try {
        if (role !== 'CAPTAIN') {
          throw new Error('FORBIDDEN: Only captains can accept offers');
        }
        const offerId = payload.offerId || (await resolvePendingOfferIdForCaptain(socket.user._id, payload.rideId));
        if (!offerId) {
          throw new Error('Offer not found or expired');
        }
        const result = await acceptOffer(offerId, socket.user._id);
        if (typeof ack === 'function') ack({ success: true, data: result });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({
            success: false,
            error: { code: err.code || 'OFFER_ERROR', message: err.message },
          });
        }
      }
    });

    // Captain -> Server: decline offer
    socket.on('offer:decline', async (payload = {}, ack) => {
      try {
        if (role !== 'CAPTAIN') {
          throw new Error('FORBIDDEN: Only captains can decline offers');
        }
        const offerId = payload.offerId || (await resolvePendingOfferIdForCaptain(socket.user._id, payload.rideId));
        if (!offerId) {
          throw new Error('Offer not found or expired');
        }
        const result = await declineOffer(offerId, socket.user._id);
        if (typeof ack === 'function') ack({ success: true, data: result });
      } catch (err) {
        if (typeof ack === 'function') {
          ack({
            success: false,
            error: { code: err.code || 'OFFER_ERROR', message: err.message },
          });
        }
      }
    });

    // Optional room subscription for ride updates (restricted to ADMIN; riders receive updates on user:<id>)
    socket.on('ride:join', ({ rideId } = {}) => {
      if (role === 'ADMIN' && rideId) socket.join(`ride:${rideId}`);
    });
  });

  return io;
}

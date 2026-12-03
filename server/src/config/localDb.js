import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_DB_FILE = path.resolve(__dirname, '../../data/local-db.json');
const LOCAL_USERS_FILE = path.resolve(__dirname, '../../data/local-users.json');

function createDefaultDb() {
  const now = new Date().toISOString();
  return {
    captains: [
      {
        _id: '65f000000000000000000201',
        userId: '65f000000000000000000101',
        approvalStatus: 'APPROVED',
        rejectionReason: null,
        reviewedBy: '65f000000000000000000000',
        reviewedAt: now,
        isBlocked: false,
        isOnline: false,
        isAvailable: true,
        activeRideId: null,
        vehicleNumber: 'KA-01-AA-1001',
        vehicleModel: 'Honda Activa 6G',
        vehicleColour: 'Yellow/Black',
        drivingLicence: {
          fileName: 'arjun-licence.png',
          contentType: 'image/png',
          dataUrl: '',
        },
        location: { type: 'Point', coordinates: [77.6066, 12.9756] },
        heading: 0,
        speed: 0,
        lastLocationAt: now,
        rating: 4.9,
        createdAt: now,
        updatedAt: now,
      },
    ],
    rides: [],
    offers: [],
    wallets: [],
    transactions: [],
    ratings: [],
    settings: {
      key: 'default',
      baseFare: 20,
      perKmFare: 8,
      perMinuteFare: 1,
      minimumFare: 25,
      captainSharePercentage: 80,
      surgeCap: 2,
      cancellationFee: 15,
    },
  };
}

export function readLocalDb() {
  if (!fs.existsSync(LOCAL_DB_FILE)) {
    fs.mkdirSync(path.dirname(LOCAL_DB_FILE), { recursive: true });
    const initial = createDefaultDb();
    fs.writeFileSync(LOCAL_DB_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }

  try {
    const raw = fs.readFileSync(LOCAL_DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const defaults = createDefaultDb();
    const captains = Array.isArray(parsed.captains) ? parsed.captains : defaults.captains;
    if (!captains.some((c) => String(c.userId) === '65f000000000000000000302')) {
      const now = new Date().toISOString();
      captains.push({
        _id: '65f000000000000000000312',
        userId: '65f000000000000000000302',
        approvalStatus: 'APPROVED',
        rejectionReason: null,
        reviewedBy: '65f000000000000000000303',
        reviewedAt: now,
        isBlocked: false,
        isOnline: false,
        isAvailable: true,
        activeRideId: null,
        vehicleNumber: 'KA-01-CAP-01',
        vehicleModel: 'Honda Activa 6G',
        vehicleColour: 'Yellow/Black',
        drivingLicence: {
          fileName: 'captain-licence.png',
          contentType: 'image/png',
          dataUrl: '',
        },
        location: { type: 'Point', coordinates: [77.5946, 12.9716] },
        heading: 0,
        speed: 0,
        lastLocationAt: now,
        rating: 4.9,
        createdAt: now,
        updatedAt: now,
      });
    }
    return {
      captains,
      rides: Array.isArray(parsed.rides) ? parsed.rides : [],
      offers: Array.isArray(parsed.offers) ? parsed.offers : [],
      wallets: Array.isArray(parsed.wallets) ? parsed.wallets : [],
      transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
      ratings: Array.isArray(parsed.ratings) ? parsed.ratings : [],
      settings: parsed.settings || defaults.settings,
    };
  } catch {
    return createDefaultDb();
  }
}

export function writeLocalDb(db) {
  fs.mkdirSync(path.dirname(LOCAL_DB_FILE), { recursive: true });
  fs.writeFileSync(LOCAL_DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

export function newLocalId() {
  return String(new mongoose.Types.ObjectId());
}

export function getLocalUsersList() {
  if (!fs.existsSync(LOCAL_USERS_FILE)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCAL_USERS_FILE, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function getLocalUserById(userId) {
  return getLocalUsersList().find((u) => String(u._id) === String(userId)) || null;
}

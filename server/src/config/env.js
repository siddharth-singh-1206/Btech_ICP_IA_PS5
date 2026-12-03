import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from repo root or server/ directory
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const parseRadii = (raw) => {
  if (!raw) return [2, 4, 6];
  const parsed = raw
    .split(',')
    .map((v) => Number(v.trim()))
    .filter((v) => Number.isFinite(v) && v > 0);
  return parsed.length > 0 ? parsed : [2, 4, 6];
};

export const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  mongodbUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/rapido-lite',
  jwtSecret: process.env.JWT_SECRET || 'rapido_lite_dev_secret_change_me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:5173',
  dispatchOfferTtlMs: Number(process.env.DISPATCH_OFFER_TTL_MS) || 15000,
  dispatchMaxDurationMs: Number(process.env.DISPATCH_MAX_DURATION_MS) || 180000,
  dispatchRadiiKm: parseRadii(process.env.DISPATCH_RADII_KM),
  captainStaleMs: Number(process.env.CAPTAIN_STALE_MS) || 30000,
};

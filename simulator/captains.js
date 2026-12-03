import { io } from 'socket.io-client';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const SERVER_URL = process.env.SIM_SERVER_URL || `http://localhost:${process.env.PORT || 5000}`;
const EMIT_INTERVAL_MS = Number(process.env.SIM_EMIT_INTERVAL_MS) || 3000;
const ACCEPT_PROBABILITY = Number(process.env.SIM_ACCEPT_PROBABILITY) || 0.75;
const JWT_SECRET = process.env.JWT_SECRET || 'rapido_lite_dev_secret_change_me';

// 5 mock routes in Bengaluru (MG Road, Indiranagar, Koramangala, Cubbon Park, Shivajinagar)
const SIM_CAPTAINS = [
  {
    id: '65f000000000000000000101',
    name: 'Captain Arjun',
    email: 'captain1@rapido.local',
    route: [
      { lat: 12.9756, lng: 77.6066 },
      { lat: 12.9762, lng: 77.6085 },
      { lat: 12.9770, lng: 77.6105 },
      { lat: 12.9765, lng: 77.6122 },
    ],
  },
  {
    id: '65f000000000000000000102',
    name: 'Captain Vikram',
    email: 'captain2@rapido.local',
    route: [
      { lat: 12.9784, lng: 77.6408 },
      { lat: 12.9775, lng: 77.6380 },
      { lat: 12.9765, lng: 77.6350 },
      { lat: 12.9755, lng: 77.6320 },
    ],
  },
  {
    id: '65f000000000000000000103',
    name: 'Captain Sneha',
    email: 'captain3@rapido.local',
    route: [
      { lat: 12.9352, lng: 77.6245 },
      { lat: 12.9380, lng: 77.6220 },
      { lat: 12.9410, lng: 77.6195 },
      { lat: 12.9440, lng: 77.6170 },
    ],
  },
  {
    id: '65f000000000000000000104',
    name: 'Captain Rohan',
    email: 'captain4@rapido.local',
    route: [
      { lat: 12.9698, lng: 77.5848 },
      { lat: 12.9715, lng: 77.5880 },
      { lat: 12.9732, lng: 77.5912 },
      { lat: 12.9748, lng: 77.5945 },
    ],
  },
  {
    id: '65f000000000000000000105',
    name: 'Captain Priya',
    email: 'captain5@rapido.local',
    route: [
      { lat: 12.9901, lng: 77.5956 },
      { lat: 12.9875, lng: 77.5975 },
      { lat: 12.9845, lng: 77.5995 },
      { lat: 12.9815, lng: 77.6015 },
    ],
  },
];

async function loginOrFallbackToken(captain) {
  try {
    const res = await fetch(`${SERVER_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: captain.email, password: 'Captain@123' }),
    });
    const body = await res.json();
    if (res.ok && body?.data?.token) {
      return body.data.token;
    }
  } catch {
    // Fallback below if DB is not seeded/running
  }

  return jwt.sign(
    { sub: captain.id, role: 'CAPTAIN', email: captain.email },
    JWT_SECRET,
    { expiresIn: '1d' }
  );
}

async function startCaptainSim(captain) {
  const token = await loginOrFallbackToken(captain);
  const socket = io(SERVER_URL, {
    auth: { token },
    reconnection: true,
  });

  let stepIndex = 0;

  socket.on('connect', () => {
    console.log(`[Sim] ${captain.name} connected (${socket.id})`);
    const pos = captain.route[stepIndex];
    socket.emit('captain:location', { lat: pos.lat, lng: pos.lng, heading: 90, speed: 28 });
  });

  socket.on('connect_error', (err) => {
    console.error(`[Sim] ${captain.name} connection error:`, err.message);
  });

  socket.on('offer:new', (offer) => {
    const shouldAccept = Math.random() < ACCEPT_PROBABILITY;
    const delayMs = 1500 + Math.floor(Math.random() * 2000);

    console.log(
      `[Sim] ${captain.name} received offer ${offer.offerId} (ride ${offer.rideId}, ${offer.distanceToPickup} km) -> will ${shouldAccept ? 'ACCEPT' : 'DECLINE'} in ${delayMs}ms`
    );

    setTimeout(() => {
      const event = shouldAccept ? 'offer:accept' : 'offer:decline';
      socket.emit(event, { offerId: offer.offerId, rideId: offer.rideId }, (ack) => {
        console.log(`[Sim] ${captain.name} ${event} ack:`, ack?.success ? 'OK' : ack?.error?.message);
      });
    }, delayMs);
  });

  const interval = setInterval(() => {
    if (!socket.connected) return;
    stepIndex = (stepIndex + 1) % captain.route.length;
    const pos = captain.route[stepIndex];
    socket.emit('captain:location', {
      lat: pos.lat,
      lng: pos.lng,
      heading: (stepIndex * 90) % 360,
      speed: 25,
    });
  }, EMIT_INTERVAL_MS);

  return { socket, interval };
}

async function main() {
  console.log(`[Sim] Starting ${SIM_CAPTAINS.length} captains -> ${SERVER_URL} (interval=${EMIT_INTERVAL_MS}ms, acceptProb=${ACCEPT_PROBABILITY})`);
  const instances = await Promise.all(SIM_CAPTAINS.map(startCaptainSim));

  process.on('SIGINT', () => {
    console.log('\n[Sim] Shutting down simulated captains...');
    for (const { socket, interval } of instances) {
      clearInterval(interval);
      socket.disconnect();
    }
    process.exit(0);
  });
}

main();

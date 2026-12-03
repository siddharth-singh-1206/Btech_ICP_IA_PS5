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
const ACCEPT_PROBABILITY = Number(process.env.SIM_ACCEPT_PROBABILITY) || 0.6;
const CAPTAIN_COUNT = Number(process.env.SIM_CAPTAIN_COUNT) || 20;
const JWT_SECRET = process.env.JWT_SECRET || 'rapido_lite_dev_secret_change_me';

// 20 mock routes distributed around Bengaluru
const SIM_CAPTAINS = Array.from({ length: CAPTAIN_COUNT }, (_, idx) => {
  const num = idx + 1;
  const angle = (idx / CAPTAIN_COUNT) * Math.PI * 2;
  const radiusDeg = 0.008 + (idx % 4) * 0.006;
  const baseLat = 12.9716 + Math.sin(angle) * radiusDeg;
  const baseLng = 77.5946 + Math.cos(angle) * radiusDeg;
  return {
    id: `65f000000000000000000${String(100 + num).padStart(3, '0')}`,
    name: `Captain ${num}`,
    email: `captain${num}@rapido.local`,
    route: [
      { lat: Number(baseLat.toFixed(5)), lng: Number(baseLng.toFixed(5)) },
      { lat: Number((baseLat + 0.0015).toFixed(5)), lng: Number((baseLng + 0.0012).toFixed(5)) },
      { lat: Number((baseLat + 0.0028).toFixed(5)), lng: Number((baseLng - 0.0008).toFixed(5)) },
      { lat: Number((baseLat + 0.0010).toFixed(5)), lng: Number((baseLng - 0.0018).toFixed(5)) },
    ],
  };
});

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
    const delayMs = 2000 + Math.floor(Math.random() * 6000);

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

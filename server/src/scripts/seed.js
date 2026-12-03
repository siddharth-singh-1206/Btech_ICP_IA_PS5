import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import User from '../models/User.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SEED_CAPTAINS = [
  { name: 'Captain Arjun', email: 'captain1@rapido.local', phone: '9000000001', vehicleNumber: 'KA-01-AA-1001', vehicleModel: 'Honda Activa 6G', lat: 12.9756, lng: 77.6066 },
  { name: 'Captain Vikram', email: 'captain2@rapido.local', phone: '9000000002', vehicleNumber: 'KA-01-AA-1002', vehicleModel: 'TVS Jupiter', lat: 12.9784, lng: 77.6408 },
  { name: 'Captain Sneha', email: 'captain3@rapido.local', phone: '9000000003', vehicleNumber: 'KA-01-AA-1003', vehicleModel: 'Suzuki Access 125', lat: 12.9352, lng: 77.6245 },
  { name: 'Captain Rohan', email: 'captain4@rapido.local', phone: '9000000004', vehicleNumber: 'KA-01-AA-1004', vehicleModel: 'Bajaj Pulsar 150', lat: 12.9698, lng: 77.5848 },
  { name: 'Captain Priya', email: 'captain5@rapido.local', phone: '9000000005', vehicleNumber: 'KA-01-AA-1005', vehicleModel: 'Ola S1 Pro', lat: 12.9901, lng: 77.5956 },
];

async function upsertUser({ name, email, phone, password, role }) {
  const passwordHash = await User.hashPassword(password);
  return User.findOneAndUpdate(
    { email },
    { $set: { name, email, phone, passwordHash, role, isActive: true } },
    { upsert: true, new: true }
  );
}

async function runSeed() {
  await connectDB();

  const admin = await upsertUser({
    name: 'Rapido Admin',
    email: 'admin@rapido.local',
    phone: '9000000000',
    password: 'Admin@123',
    role: 'ADMIN',
  });

  const rider = await upsertUser({
    name: 'Demo Rider',
    email: 'rider@rapido.local',
    phone: '9000000099',
    password: 'Rider@123',
    role: 'RIDER',
  });

  const captainUsers = [];
  for (const cap of SEED_CAPTAINS) {
    const user = await upsertUser({
      name: cap.name,
      email: cap.email,
      phone: cap.phone,
      password: 'Captain@123',
      role: 'CAPTAIN',
    });
    captainUsers.push({ user, meta: cap });
  }

  // Conditionally seed Person 4's Captain profiles if Captain.js exists
  const captainModelPath = path.resolve(__dirname, '../models/Captain.js');
  if (fs.existsSync(captainModelPath)) {
    const mod = await import('../models/Captain.js');
    const CaptainModel = mod.default || mod.Captain;
    for (const { user, meta } of captainUsers) {
      await CaptainModel.findOneAndUpdate(
        { userId: user._id },
        {
          $set: {
            userId: user._id,
            approvalStatus: 'APPROVED',
            isOnline: true,
            isAvailable: true,
            activeRideId: null,
            vehicleNumber: meta.vehicleNumber,
            vehicleModel: meta.vehicleModel,
            location: { type: 'Point', coordinates: [meta.lng, meta.lat] },
            lastLocationAt: new Date(),
          },
        },
        { upsert: true, new: true }
      );
    }
    console.log(`[Seed] Seeded ${captainUsers.length} Captain profiles.`);
  } else {
    console.log('[Seed] server/src/models/Captain.js not found yet — seeded Captain User accounts only.');
  }

  console.log('[Seed] Admin:', admin.email, '| Rider:', rider.email, '| Captains:', captainUsers.length);
  await mongoose.disconnect();
}

runSeed().catch((err) => {
  console.error('[Seed] Failed:', err.message);
  process.exit(1);
});

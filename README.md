# Rapido-Lite — Bike Taxi Platform (PS05)

Full-stack MERN + Socket.io bike taxi platform with real-time geospatial captain matching, sequential offer dispatch, OTP verification, fare locking, wallet & ledger, and a 20-captain simulator.

---

## Prerequisites
- **Node.js** v20+ (tested on v24.18.0)
- **npm** v10+
- **MongoDB** (local `mongod` or MongoDB Atlas URI)

---

## Installation

```bash
# 1. Server dependencies
cd server
npm install

# 2. Client dependencies
cd ../client
npm install

# 3. Simulator dependencies
cd ../simulator
npm install
```

---

## Environment Configuration

Copy `.env.example` to `.env` in the repository root and configure your MongoDB URI and JWT secret:

```bash
cp .env.example .env
```

Key variables:
- `PORT=5000`
- `MONGODB_URI=mongodb://127.0.0.1:27017/rapido-lite`
- `JWT_SECRET=<your-secret>`
- `CLIENT_URL=http://localhost:5173`
- `DISPATCH_OFFER_TTL_MS=15000`
- `DISPATCH_MAX_DURATION_MS=180000`
- `DISPATCH_RADII_KM=2,4,6`
- `CAPTAIN_STALE_MS=30000`
- `VITE_API_URL=http://localhost:5000/api`
- `VITE_SOCKET_URL=http://localhost:5000`

---

## Running the Application

### 1. Seed Database (1 Admin, 1 Rider, 20 Approved Online Captains)
```bash
cd server
npm run seed
```

### 2. Start Backend Server
```bash
cd server
npm run dev
```
Server runs on `http://localhost:5000` (health check: `GET /api/health`).

### 3. Start Frontend Client
```bash
cd client
npm run dev
```
Client runs on `http://localhost:5173`.

### 4. Start 20-Captain Simulator
```bash
node simulator/captains.js
```

---

## Demo Credentials (Created by `server/src/scripts/seed.js`)
- **Admin**: `admin@rapido.local` / `Admin@123`
- **Rider**: `rider@rapido.local` / `Rider@123`
- **Captains (1–20)**: `captain1@rapido.local` .. `captain20@rapido.local` / `Captain@123`

---

## Running Tests

```bash
# Backend unit tests (Fare, OTP, Validators)
cd server
node --test tests/fare-otp-validators.unit.test.js

# Backend integration tests (requires MongoDB)
node --test tests/ride-wallet.integration.test.js

# Frontend production build check
cd client
npm run build
```

---

## P0 Demo Checklist
- [x] Rider & Captain registration/login with bcrypt + JWT
- [x] Captain onboarding + Admin approval & blocking
- [x] Real-time `captain:location` updates & stale detection (30s)
- [x] Sequential dispatch (`2 km -> 4 km -> 6 km`, 15s offer TTL, 3-min max, `NO_CAPTAIN`)
- [x] Atomic offer acceptance (`409 OFFER_EXPIRED`, no double booking)
- [x] Ride state machine (`SEARCHING -> ASSIGNED -> ARRIVING -> IN_PROGRESS -> COMPLETED`)
- [x] 4-digit hashed OTP verification (max 5 attempts)
- [x] Fare estimation + 20% fare-lock rule + Wallet/Ledger settlement
- [x] Rider, Captain, and Admin live Socket.io dashboards
- [x] 20-captain simulator

See [SPEC.md](SPEC.md) for full REST API, Mongoose schema, and Socket.io contracts.

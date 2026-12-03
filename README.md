# Rapido-Lite

Rapido-Lite is a full-stack MERN bike-taxi prototype. It combines a React/Vite client, an Express and MongoDB API, real-time Socket.IO dispatch, and a simulator for 20 captains.

## Features

- JWT registration and login with Rider, Captain, and Admin roles.
- Geospatial captain matching with sequential offers, expiry enforcement, stale-location detection, and atomic offer acceptance.
- Fare estimation, geohash-based surge pricing, fare locking, OTP verification, ride completion, payments, wallet/ledger, and ratings.
- Rider pickup/drop selection, route estimates, active-ride tracking, trip sharing, SOS, history, and wallet screens.
- Captain onboarding, approval/availability APIs, live offer experience, and active-ride screens.
- Admin live operations, ride/captain statistics, captain approval and blocking, pricing settings, SOS/dispute APIs, and refunds.
- Leaflet/OpenStreetMap maps with OSRM routing and an approximate fallback.

## Technology

- Client: React 18, Vite, React Router, Tailwind CSS, Leaflet, Axios, Socket.IO client
- Server: Node.js ES modules, Express, Mongoose, MongoDB, Socket.IO
- Simulator: Node.js and Socket.IO client

## Repository layout

```text
client/       React application and map components
server/       Express API, MongoDB models, dispatch, ride, fare, and wallet services
simulator/    Simulated captain accounts and location/offer events
SPEC.md       Shared system specification and API/socket contracts
.env.example  Example environment configuration
```

There is no root `package.json`; install dependencies from each package directory.

## Requirements

- Node.js 20 or newer and npm 10 or newer
- MongoDB, running locally or available through a connection URI

## Local setup

### Configure the server

From the repository root in PowerShell:

```powershell
Copy-Item .\.env.example .\.env
```

Review `.env` before running the app. Set a private `JWT_SECRET` for any shared or deployed environment. The server loads configuration from the repository-root `.env` or `server\.env`.

The default values use:

- API: `http://localhost:5000`
- MongoDB: `mongodb://127.0.0.1:27017/rapido-lite`
- Client: `http://localhost:5173`
- Dispatch offer expiry: 15 seconds
- Maximum dispatch duration: 3 minutes

### Install dependencies and seed demo accounts

In a PowerShell terminal:

```powershell
Set-Location .\server
npm install
npm run seed
```

The seed command creates or updates one Admin, one Rider, and 20 approved, online Captain accounts. Use only a local or disposable development database when seeding.

Install client dependencies in another terminal:

```powershell
Set-Location .\client
npm install
```

Install simulator dependencies if you plan to run simulated captains:

```powershell
Set-Location .\simulator
npm install
```

### Start the server and client

Start the API in one terminal:

```powershell
Set-Location .\server
npm run dev
```

Start the client in another terminal:

```powershell
Set-Location .\client
$env:VITE_API_URL = 'http://localhost:5000/api'
$env:VITE_SOCKET_URL = 'http://localhost:5000'
npm run dev
```

Open `http://localhost:5173`. Check the server at `http://localhost:5000/api/health`.

### Optional: run the captain simulator

After the server and MongoDB are running and simulator dependencies are installed:

```powershell
Set-Location .\simulator
node .\captains.js
```

The simulator connects to `http://localhost:5000` by default, emits locations, and responds to offers using the configured acceptance probability. Optional settings include `SIM_SERVER_URL`, `SIM_EMIT_INTERVAL_MS`, and `SIM_ACCEPT_PROBABILITY`; set them in the shell or `simulator\.env`.

## Demo accounts

The seed script sets these local-development credentials:

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@rapido.local` | `Admin@123` |
| Rider | `rider@rapido.local` | `Rider@123` |
| Captains | `captain1@rapido.local` through `captain20@rapido.local` | `Captain@123` |

These are public demo credentials, not production credentials. Do not reuse them outside a disposable local environment.

## Application routes

- `/login` — shared sign-in screen
- `/rider` — Rider home and booking flow
- `/ride/estimate` and `/ride/:id` — fare estimate and active ride
- `/history` and `/wallet` — Rider history and wallet
- `/track/:token` — public shared-trip tracking
- `/captain/onboard` — Captain application
- `/captain`, `/captain/ride/:id`, `/captain/earnings` — Captain dashboard, active ride, and earnings
- `/admin` — Admin dashboard

## API overview

API routes are mounted under `/api` (not `/api/v1`). Successful responses use `{ "success": true, "data": {}, "message": "..." }`; errors use `{ "success": false, "error": { "code": "...", "message": "..." } }`.

| Area | Routes |
| --- | --- |
| Health and authentication | `GET /api/health`; `POST /api/auth/register`; `POST /api/auth/login`; `GET /api/auth/me` |
| Dispatch | `POST /api/dispatch/rides/:rideId/start`; `GET /api/dispatch/rides/:rideId/status`; `POST /api/dispatch/offers/:offerId/accept`; `POST /api/dispatch/offers/:offerId/decline` |
| Rides | `POST /api/rides/estimate`; `POST /api/rides`; `GET /api/rides/:rideId`; `GET /api/rides/history`; `GET /api/rides/track/:token`; `POST /api/rides/:rideId/arrive`; `POST /api/rides/:rideId/verify-otp`; `POST /api/rides/:rideId/start`; `POST /api/rides/:rideId/complete`; `POST /api/rides/:rideId/cancel`; `POST /api/rides/:rideId/pay`; `POST /api/rides/:rideId/rating`; `POST /api/rides/:rideId/share`; `POST /api/rides/:rideId/sos`; `POST /api/rides/:rideId/dispute` |
| Captain | `POST /api/captains/onboard`; `GET /api/captains/me`; `PATCH /api/captains/availability` |
| Admin | `GET /api/admin/live`; `GET /api/admin/stats`; `GET /api/admin/captains`; `PATCH /api/admin/captains/:id/approval`; `PATCH /api/admin/captains/:id/block`; `GET/PATCH /api/admin/settings`; `GET /api/admin/sos`; `GET /api/admin/disputes`; `POST /api/admin/disputes/:rideId/refund` |
| Wallet | `GET /api/wallet`; `GET /api/wallet/transactions`; `GET /api/wallet/earnings` |

Protected routes require a Bearer JWT. Captain availability is updated through `PATCH /api/captains/availability` with `{ "isOnline": true|false }`.

## Realtime events

Clients authenticate their Socket.IO connection with the JWT in `auth.token`.

- Captain to server: `captain:location`, `offer:accept`, `offer:decline`
- Server to Captain: `offer:new`, `ride:update`
- Server to Rider: `ride:update`
- Server to Admin: `admin:live`

The server enforces offer expiry; the Captain countdown is only a UI indicator.

## Validation and tests

Build the client:

```powershell
Set-Location .\client
npm run build
```

Run backend unit tests:

```powershell
Set-Location .\server
node --test .\tests\fare-otp-validators.unit.test.js
```

The ride/wallet integration tests require a **separate disposable MongoDB database** because they clear test collections. Set `TEST_MONGODB_URI` before running them:

```powershell
Set-Location .\server
$env:TEST_MONGODB_URI = 'mongodb://127.0.0.1:27017/rapido-lite-test'
node --test .\tests\ride-wallet.integration.test.js
Remove-Item Env:\TEST_MONGODB_URI
```

## Current limitations

- Captain active-ride arrival remains disabled in the UI, and the Captain earnings screen remains unavailable. The corresponding ride-arrival and wallet-earnings APIs exist, but these screens have not yet been connected to them.
- Admin SOS, dispute, and refund APIs exist; a dedicated dashboard workflow for these operations is not currently wired into the Admin screen.

# Rapido-Lite

Rapido-Lite is a MERN bike-taxi prototype. It combines a React/Vite client, an Express and MongoDB API, real-time Socket.IO dispatch, and a captain-location simulator.

## Features

- JWT-based registration and login with Rider, Captain, and Admin roles.
- Sequential ride dispatch with nearby-captain offers and server-enforced offer expiry.
- Fare estimation, ride OTP verification, ride completion, payment/wallet operations, and ratings.
- Captain onboarding, approval and availability APIs, an offer experience, and an active-ride screen.
- Admin captain management and pricing-settings APIs.
- Leaflet/OpenStreetMap map components, OSRM route lookup with a clearly labelled approximate fallback, and simulated captain locations.

Some screens and integrations are still incomplete; see [Current limitations](#current-limitations).

## Technology

- Client: React 18, Vite, React Router, Leaflet, Axios, Socket.IO client
- Server: Node.js ES modules, Express, Mongoose, MongoDB, Socket.IO
- Simulator: Node.js, Socket.IO client

## Repository layout

```text
client/       React application and map components
server/       Express API, MongoDB models, dispatch and ride services
simulator/    Simulated captain accounts and location/offer events
SPEC.md       Shared system contracts and module ownership
.env.example  Example server and client environment values
```

There is no root `package.json`; install dependencies from each package directory.

## Requirements

- Node.js 18 or newer and npm
- MongoDB, running locally or available through a connection URI

## Local setup

### 1. Configure the server

From the repository root in PowerShell:

```powershell
Copy-Item .\.env.example .\.env
```

Review `.env` before running the app. In particular, set a private `JWT_SECRET` for any shared or deployed environment. The server loads configuration from the repository-root `.env` or `server\.env`.

The default local values in `.env.example` use:

- API: `http://localhost:5000`
- MongoDB: `mongodb://127.0.0.1:27017/rapido-lite`
- Client: `http://localhost:5173`

### 2. Install dependencies and seed demo accounts

In a PowerShell terminal:

```powershell
Set-Location .\server
npm install
npm run seed
```

Seeding connects to MongoDB and creates or updates demo Rider, Admin, and Captain accounts. Seeded Captain profiles are approved and online. **Use only a local or disposable development database when seeding.**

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

### 3. Start the server and client

Start the API in a terminal:

```powershell
Set-Location .\server
npm run dev
```

Start the client in another terminal. Vite reads its `VITE_` variables from the process environment; set them in this terminal if the API is not at the defaults:

```powershell
Set-Location .\client
$env:VITE_API_URL = 'http://localhost:5000/api'
$env:VITE_SOCKET_URL = 'http://localhost:5000'
npm run dev
```

Open `http://localhost:5173`. Check the server at `http://localhost:5000/api/health`.

### 4. Optional: run the captain simulator

After the server and MongoDB are running and dependencies are installed:

```powershell
Set-Location .\simulator
node .\captains.js
```

The simulator connects to `http://localhost:5000` by default, emits captain locations, and responds to offers using the configured acceptance probability. It tries the seeded Captain accounts first. Optional simulator settings include `SIM_SERVER_URL`, `SIM_EMIT_INTERVAL_MS`, and `SIM_ACCEPT_PROBABILITY`; set them in the shell or in `simulator\.env`.

## Demo accounts

The seed script sets these local-development credentials:

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@rapido.local` | `Admin@123` |
| Rider | `rider@rapido.local` | `Rider@123` |
| Captain | `captain1@rapido.local` | `Captain@123` |

These are public demo credentials, not production credentials. Do not reuse them outside a disposable local environment.

## Application routes

- `/login` — shared sign-in screen
- `/captain/onboard` — Captain application
- `/captain` — Captain home and offer experience
- `/captain/ride/:id` — active ride
- `/captain/earnings` — earnings screen
- `/admin` — Admin dashboard
- `/rider` — currently a placeholder route; Rider page components exist but are not yet wired into the app shell

## API overview

API routes are mounted under `/api` (not `/api/v1`). Successful responses use `{ "success": true, "data": {}, "message": "..." }`; errors use `{ "success": false, "error": { "code": "...", "message": "..." } }`.

| Area | Routes |
| --- | --- |
| Health and authentication | `GET /api/health`; `POST /api/auth/register`; `POST /api/auth/login`; `GET /api/auth/me` |
| Dispatch | `POST /api/dispatch/rides/:rideId/start`; `GET /api/dispatch/rides/:rideId/status`; `POST /api/dispatch/offers/:offerId/accept`; `POST /api/dispatch/offers/:offerId/decline` |
| Rides | `POST /api/rides/estimate`; `POST /api/rides`; `GET /api/rides/:rideId`; `GET /api/rides/history`; `POST /api/rides/:rideId/arrive`; `POST /api/rides/:rideId/verify-otp`; `POST /api/rides/:rideId/start`; `POST /api/rides/:rideId/complete` |
| Captain | `POST /api/captains/onboard`; `GET /api/captains/me`; `PATCH /api/captains/availability` |
| Admin | `GET /api/admin/live`; `GET /api/admin/stats`; `GET /api/admin/captains`; `PATCH /api/admin/captains/:id/approval`; `PATCH /api/admin/captains/:id/block`; `GET/PATCH /api/admin/settings` |
| Wallet | `GET /api/wallet`; `GET /api/wallet/transactions`; `GET /api/wallet/earnings` |

Protected routes require a Bearer JWT. Captain availability is currently updated through `PATCH /api/captains/availability` with `{ "isOnline": true|false }`.

## Realtime events

Clients authenticate their Socket.IO connection with the JWT in `auth.token`.

- Captain client to server: `captain:location`, `offer:accept`, `offer:decline`
- Server to Captain: `offer:new`, `ride:update`
- Server to Rider: `ride:update`
- Server to Admin: `admin:live`

The dispatch server enforces offer expiry; the Captain countdown is only a UI indicator.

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

- The `/rider` route still renders a placeholder even though Rider UI components are present.
- Captain active-ride arrival is still disabled in the UI, and the earnings page is still marked unavailable. The corresponding ride-arrival and wallet-earnings APIs exist, but the Captain UI has not yet been connected to them.
- Admin live data currently reports ride details and ride-based KPI metrics as unavailable.
- Admin pricing settings are stored by the Admin API, but the fare calculation service currently reads its pricing values from environment variables; saved Admin settings do not yet change calculated fares.

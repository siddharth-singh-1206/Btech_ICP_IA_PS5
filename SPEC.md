# Rapido-Lite — Shared System Specification (`SPEC.md`)

## 1. Team Module Ownership
- **Person 1 (Team Lead)**: Shared backend foundation, Auth/JWT, Dispatch Engine, Captain Matching, Socket.io realtime layer, Simulator, Client shell/routing/API client.
- **Person 2**: Ride lifecycle, fare calculation, OTP generation/verification, wallet & ledger.
- **Person 3**: Maps (Leaflet + OpenStreetMap), routing, Rider application.
- **Person 4**: Captain application, Admin dashboard, Captain approval & availability.

---

## 2. Standard API Response Format

### Success
```json
{
  "success": true,
  "data": {},
  "message": "Human readable message"
}
```

### Error
```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human readable error"
  }
}
```

Common Error Codes:
- `400 VALIDATION_ERROR`
- `401 UNAUTHORIZED`
- `403 FORBIDDEN`
- `404 NOT_FOUND`
- `409 OFFER_EXPIRED`
- `409 RIDE_ALREADY_ASSIGNED`
- `409 CAPTAIN_BUSY`
- `409 DISPATCH_IN_PROGRESS`
- `503 DB_UNAVAILABLE`
- `500 INTERNAL_ERROR`

---

## 3. Data Models (Mongoose)

### 3.1 `User` (Owner: Person 1 — `server/src/models/User.js`)
```js
{
  name: String,           // required
  email: String,          // required, unique, lowercase
  phone: String,          // required, unique
  passwordHash: String,   // required (bcrypt)
  role: { type: String, enum: ['RIDER', 'CAPTAIN', 'ADMIN'], required: true },
  isActive: { type: Boolean, default: true },
  createdAt, updatedAt
}
```

### 3.2 `Captain` (Owner: Person 4 — `server/src/models/Captain.js`)
> **Required fields/interfaces for Person 1 Dispatch Engine:**
```js
{
  userId: ObjectId (ref: 'User', unique, required),
  approvalStatus: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' },
  isOnline: { type: Boolean, default: false },
  isAvailable: { type: Boolean, default: true }, // false while on an active ride
  activeRideId: { type: ObjectId, ref: 'Ride', default: null },
  vehicleNumber: String,
  vehicleModel: String,
  location: {
    type: { type: String, enum: ['Point'], default: 'Point' },
    coordinates: { type: [Number], default: [0, 0] } // [lng, lat]
  },
  heading: { type: Number, default: 0 },
  speed: { type: Number, default: 0 },
  lastLocationAt: { type: Date, default: null }
}
```
- Must have `2dsphere` index on `location` for geospatial queries (or Person 1's Haversine fallback when using in-memory/non-indexed datasets).
- Atomic lock requirement: `Captain.findOneAndUpdate({ _id, isOnline: true, isAvailable: true, activeRideId: null, approvalStatus: 'APPROVED' }, { $set: { isAvailable: false, activeRideId: rideId } }, { new: true })`.

### 3.3 `Ride` (Owner: Person 2 — `server/src/models/Ride.js`)
> **Required fields/enums for Person 1 Dispatch Engine:**
```js
{
  riderId: ObjectId (ref: 'User', required),
  captainId: ObjectId (ref: 'Captain', default: null),
  pickup: {
    address: String,
    lat: Number,
    lng: Number
  },
  drop: {
    address: String,
    lat: Number,
    lng: Number
  },
  distanceKm: Number,
  fare: Number,
  otp: String,
  status: {
    type: String,
    enum: [
      'SEARCHING',
      'ASSIGNED',
      'ARRIVING',
      'IN_PROGRESS',
      'COMPLETED',
      'CANCELLED',
      'NO_CAPTAIN'
    ],
    default: 'SEARCHING'
  },
  assignedAt: Date,
  startedAt: Date,
  completedAt: Date
}
```

### 3.4 `Offer` (Owner: Person 1 — `server/src/models/Offer.js`)
```js
{
  rideId: ObjectId (ref: 'Ride', required),
  captainId: ObjectId (ref: 'Captain', required),
  radiusKm: { type: Number, enum: [2, 4, 6], required: true },
  distanceToPickupKm: { type: Number, required: true },
  status: {
    type: String,
    enum: ['PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED'],
    default: 'PENDING'
  },
  expiresAt: { type: Date, required: true },
  respondedAt: { type: Date, default: null }
}
```

---

## 4. REST API Contracts

### 4.1 Auth & Health (Owner: Person 1)
- `GET /api/health` -> `{ status: 'ok', db: 'connected' | 'disconnected' }`
- `POST /api/auth/register` -> `{ name, email, phone, password, role }` -> `{ user, token }`
- `POST /api/auth/login` -> `{ email, password }` -> `{ user, token }`
- `GET /api/auth/me` (Bearer JWT) -> `{ user }`

### 4.2 Dispatch (Owner: Person 1)
- `POST /api/dispatch/rides/:rideId/start` (JWT: RIDER / ADMIN / internal) -> Starts sequential dispatch (`2km -> 4km -> 6km`, 15s offer TTL).
- `GET /api/dispatch/rides/:rideId/status` (JWT) -> Current dispatch state & offers for a ride.
- `POST /api/dispatch/offers/:offerId/accept` (JWT: CAPTAIN) -> Atomically accepts offer, locks captain, assigns ride. Returns `409 OFFER_EXPIRED` if expired.
- `POST /api/dispatch/offers/:offerId/decline` (JWT: CAPTAIN) -> Marks offer `DECLINED` and immediately advances dispatch to the next eligible captain.

### 4.3 Person 2 Contracts (Rides, Fare, OTP, Wallet)
- `POST /api/rides/estimate` -> `{ pickup, drop }` -> `{ distanceKm, durationMin, fare }`
- `POST /api/rides` -> `{ pickup, drop }` -> Creates `Ride` in `SEARCHING` and triggers dispatch.
- `GET /api/rides/:rideId` -> Ride details.
- `POST /api/rides/:rideId/verify-otp` -> `{ otp }` -> Transitions to `IN_PROGRESS`.
- `POST /api/rides/:rideId/complete` -> Completes ride, settles wallet/ledger, frees captain.

### 4.4 Person 4 Contracts (Captain & Admin)
- `PATCH /api/captains/availability` -> `{ isOnline }`
- `GET /api/captains/me` -> Captain profile
- `GET /api/admin/captains` -> List captains
- `PATCH /api/admin/captains/:id/approval` -> `{ approvalStatus: 'APPROVED' | 'REJECTED' }`

---

## 5. Socket.io Event Contracts

**Authentication**: Clients connect with `auth: { token: "<JWT>" }` (or `Authorization: Bearer <JWT>` header).
Rooms joined automatically on connect:
- `user:<userId>`
- `captain:<captainId>` (for `CAPTAIN` role)
- `admin:live` (for `ADMIN` role)
- `ride:<rideId>` (via `ride:join` or automatic when rider/captain is associated)

### Captain -> Server
- `captain:location`
  - Payload: `{ lat, lng, heading, speed }`
  - Server verifies socket user is `CAPTAIN` and updates only that captain's own coordinates & `lastLocationAt`.
- `offer:accept`
  - Payload: `{ offerId, rideId }` (ack callback supported)
- `offer:decline`
  - Payload: `{ offerId, rideId }` (ack callback supported)

### Server -> Captain
- `offer:new`
  - Payload: `{ offerId, rideId, pickup, drop, distanceToPickup, fare, expiresAt }`

### Server -> Rider
- `ride:update`
  - Payload: `{ rideId, status, captain, eta, otp }`

### Server -> Admin
- `admin:live`
  - Payload: `{ type, timestamp, data }` (e.g., `CAPTAIN_LOCATION`, `DISPATCH_STARTED`, `OFFER_SENT`, `RIDE_ASSIGNED`, `NO_CAPTAIN`)

---

## 6. Frontend Routes (Owner: Person 1 shell — `client/src/App.jsx`)
- `/login` — Shared login/register
- `/rider` — Person 3 Rider application
- `/captain` — Person 4 Captain application
- `/admin` — Person 4 Admin dashboard

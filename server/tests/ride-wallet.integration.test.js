import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import mongoose from 'mongoose';
import { io as ioClient } from 'socket.io-client';
import app, { finalizeAppErrorHandlers, mountTeammateRoutes } from '../src/app.js';
import { connectDB } from '../src/config/db.js';
import { initSocketServer } from '../src/realtime/socket.js';
import { setRideRealtimeEmitter } from '../src/services/ride.service.js';
import { upsertMockCaptain } from '../src/services/dispatch.service.js';
import User from '../src/models/User.js';
import Ride from '../src/models/Ride.js';
import Offer from '../src/models/Offer.js';
import Transaction from '../src/models/Transaction.js';
import Wallet from '../src/models/Wallet.js';
import Rating from '../src/models/Rating.js';
import Estimate from '../src/models/Estimate.js';

// Test-only in-memory Captain schema matching SPEC.md §3.2 (without creating Person 4's file on disk)
const testCaptainSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', unique: true, required: true },
    approvalStatus: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' },
    isOnline: { type: Boolean, default: false },
    isAvailable: { type: Boolean, default: true },
    activeRideId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ride', default: null },
    vehicleNumber: String,
    vehicleModel: String,
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], default: [0, 0] },
    },
    heading: { type: Number, default: 0 },
    speed: { type: Number, default: 0 },
    lastLocationAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const CaptainModel = mongoose.models.Captain || mongoose.model('Captain', testCaptainSchema);

let httpServer;
let baseUrl;
let ioServer;

let rider1;
let rider1Token;
let rider2;
let rider2Token;
let captain1User;
let captain1Profile;
let captain1Token;
let captain2User;
let captain2Profile;
let captain2Token;

async function apiReq(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json();
  return { status: res.status, json };
}

/**
 * Mirrors Person 1's atomic assignment contract in dispatch.service.js
 * (needed in tests until Person 4 creates server/src/models/Captain.js on disk).
 */
async function simulateDispatchAssign(rideId, captainProfile) {
  const now = new Date();
  await CaptainModel.findOneAndUpdate(
    { _id: captainProfile._id, isAvailable: true, activeRideId: null },
    { $set: { isAvailable: false, activeRideId: rideId } },
    { new: true }
  );
  const assignedRide = await Ride.findOneAndUpdate(
    { _id: rideId, status: { $in: ['SEARCHING', 'NO_CAPTAIN'] } },
    { $set: { status: 'ASSIGNED', captainId: captainProfile._id, assignedAt: now } },
    { new: true }
  );
  ioServer.to(`user:${assignedRide.riderId}`).emit('ride:update', {
    rideId: String(assignedRide._id),
    status: 'ASSIGNED',
    captain: {
      id: String(captainProfile._id),
      vehicleNumber: captainProfile.vehicleNumber,
      vehicleModel: captainProfile.vehicleModel,
      location: captainProfile.location,
    },
    eta: 2,
    otp: assignedRide.otp,
  });
  return assignedRide;
}

before(async () => {
  const uri = process.env.TEST_MONGODB_URI || process.env.MONGODB_URI;
  assert.ok(uri, 'TEST_MONGODB_URI or MONGODB_URI must be set for integration tests');

  await connectDB(uri);
  await Promise.all([
    User.deleteMany({}),
    CaptainModel.deleteMany({}),
    Ride.deleteMany({}),
    Offer.deleteMany({}),
    Estimate.deleteMany({}),
    Wallet.deleteMany({}),
    Transaction.deleteMany({}),
    Rating.deleteMany({}),
  ]);

  await mountTeammateRoutes();
  finalizeAppErrorHandlers();

  httpServer = http.createServer(app);
  ioServer = initSocketServer(httpServer);
  setRideRealtimeEmitter((room, event, payload) => {
    ioServer.to(room).emit(event, payload);
  });

  await new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => {
      const addr = httpServer.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  const r1 = await apiReq('/api/auth/register', {
    method: 'POST',
    body: { name: 'Rider One', email: 'rider1@test.local', phone: '9111111111', password: 'Password@1', role: 'RIDER' },
  });
  assert.equal(r1.status, 201);
  rider1 = r1.json.data.user;
  rider1Token = r1.json.data.token;

  const r2 = await apiReq('/api/auth/register', {
    method: 'POST',
    body: { name: 'Rider Two', email: 'rider2@test.local', phone: '9222222222', password: 'Password@1', role: 'RIDER' },
  });
  assert.equal(r2.status, 201);
  rider2 = r2.json.data.user;
  rider2Token = r2.json.data.token;

  const c1 = await apiReq('/api/auth/register', {
    method: 'POST',
    body: { name: 'Captain One', email: 'cap1@test.local', phone: '9333333333', password: 'Password@1', role: 'CAPTAIN' },
  });
  assert.equal(c1.status, 201);
  captain1User = c1.json.data.user;
  captain1Token = c1.json.data.token;

  const c2 = await apiReq('/api/auth/register', {
    method: 'POST',
    body: { name: 'Captain Two', email: 'cap2@test.local', phone: '9444444444', password: 'Password@1', role: 'CAPTAIN' },
  });
  assert.equal(c2.status, 201);
  captain2User = c2.json.data.user;
  captain2Token = c2.json.data.token;

  captain1Profile = await CaptainModel.create({
    userId: captain1User._id,
    approvalStatus: 'APPROVED',
    isOnline: true,
    isAvailable: true,
    activeRideId: null,
    vehicleNumber: 'KA-01-TEST-1',
    vehicleModel: 'Honda Activa',
    location: { type: 'Point', coordinates: [77.6066, 12.9756] },
    lastLocationAt: new Date(),
  });

  captain2Profile = await CaptainModel.create({
    userId: captain2User._id,
    approvalStatus: 'APPROVED',
    isOnline: true,
    isAvailable: true,
    activeRideId: null,
    vehicleNumber: 'KA-01-TEST-2',
    vehicleModel: 'TVS Jupiter',
    location: { type: 'Point', coordinates: [77.63, 12.978] },
    lastLocationAt: new Date(),
  });
});

after(async () => {
  if (ioServer) ioServer.close();
  if (httpServer) await new Promise((r) => httpServer.close(r));
  await mongoose.disconnect();
});

describe('End-to-End Ride Lifecycle, Fare, OTP, Dispatch, Wallet, Payment, Ratings', () => {
  it('handles NO_CAPTAIN when no captains are eligible in dispatch engine', async () => {
    const noCapRes = await apiReq('/api/rides', {
      method: 'POST',
      token: rider1Token,
      body: {
        pickup: { address: 'MG Road', lat: 12.9716, lng: 77.5946 },
        drop: { address: 'Koramangala', lat: 12.9352, lng: 77.6245 },
      },
    });
    assert.equal(noCapRes.status, 201);
    assert.equal(noCapRes.json.data.ride.status, 'NO_CAPTAIN');
    assert.equal(noCapRes.json.data.dispatch.status, 'NO_CAPTAIN');
  });

  it('completes full ride lifecycle: estimate -> create -> dispatch offer -> arrive -> OTP -> complete -> pay -> rating -> earnings', async () => {
    const riderSocket = ioClient(baseUrl, { auth: { token: rider1Token } });
    const receivedUpdates = [];
    await new Promise((resolve) => riderSocket.on('connect', resolve));
    riderSocket.on('ride:update', (msg) => receivedUpdates.push(msg));

    // Register a mock captain in Person 1 dispatch so startDispatch emits an Offer in MongoDB
    upsertMockCaptain({
      captainId: captain1Profile._id,
      userId: captain1User._id,
      name: 'Captain One',
      lat: 12.9756,
      lng: 77.6066,
    });

    // 1. Estimate fare
    const estRes = await apiReq('/api/rides/estimate', {
      method: 'POST',
      token: rider1Token,
      body: {
        pickup: { address: 'MG Road', lat: 12.9756, lng: 77.6066 },
        drop: { address: 'Indiranagar', lat: 12.9784, lng: 77.6408 },
      },
    });
    assert.equal(estRes.status, 200);
    assert.equal(estRes.json.success, true);
    const { estimateId, fare: estimatedFare } = estRes.json.data;
    assert.ok(estimateId);
    assert.ok(estimatedFare > 0);

    // 2. Create ride (tampered frontend fare=1 must be ignored)
    const createRes = await apiReq('/api/rides', {
      method: 'POST',
      token: rider1Token,
      body: {
        pickup: { address: 'MG Road', lat: 12.9756, lng: 77.6066 },
        drop: { address: 'Indiranagar', lat: 12.9784, lng: 77.6408 },
        estimateId,
        paymentMethod: 'CASH',
        fare: 1,
      },
    });
    assert.equal(createRes.status, 201);
    const ride = createRes.json.data.ride;
    assert.equal(ride.fare, estimatedFare);
    assert.equal(ride.status, 'SEARCHING');
    assert.match(ride.otp, /^\d{4}$/);
    assert.equal(createRes.json.data.dispatch.status, 'OFFER_SENT');

    // Cannot complete ride before starting
    const earlyComplete = await apiReq(`/api/rides/${ride._id}/complete`, {
      method: 'POST',
      token: captain1Token,
    });
    assert.equal(earlyComplete.status, 403); // not yet assigned

    // 3. Assign ride to captain1 (matching Person 1's atomic assignment contract)
    await simulateDispatchAssign(ride._id, captain1Profile);

    // Captain viewing ride details must NOT see OTP
    const capViewRes = await apiReq(`/api/rides/${ride._id}`, { token: captain1Token });
    assert.equal(capViewRes.status, 200);
    assert.equal(capViewRes.json.data.ride.otp, undefined);

    // Unauthorized rider2 cannot view rider1's ride
    const unauthView = await apiReq(`/api/rides/${ride._id}`, { token: rider2Token });
    assert.equal(unauthView.status, 403);

    // 4. Captain 1 cannot bypass OTP by calling /start
    const bypassStart = await apiReq(`/api/rides/${ride._id}/start`, {
      method: 'POST',
      token: captain1Token,
    });
    assert.equal(bypassStart.status, 400);
    assert.equal(bypassStart.json.error.code, 'OTP_NOT_VERIFIED');

    // 5. Captain 1 marks ARRIVING
    const arriveRes = await apiReq(`/api/rides/${ride._id}/arrive`, {
      method: 'POST',
      token: captain1Token,
    });
    assert.equal(arriveRes.status, 200);
    assert.equal(arriveRes.json.data.ride.status, 'ARRIVING');

    // Unauthorized captain2 cannot verify OTP
    const wrongCapOtp = await apiReq(`/api/rides/${ride._id}/verify-otp`, {
      method: 'POST',
      token: captain2Token,
      body: { otp: ride.otp },
    });
    assert.equal(wrongCapOtp.status, 403);

    // Wrong OTP increments attempts and rejects
    const badOtp = ride.otp === '9999' ? '1111' : '9999';
    const badOtpRes = await apiReq(`/api/rides/${ride._id}/verify-otp`, {
      method: 'POST',
      token: captain1Token,
      body: { otp: badOtp },
    });
    assert.equal(badOtpRes.status, 400);
    assert.equal(badOtpRes.json.error.code, 'INVALID_OTP');

    // Concurrent valid OTP verification: only ONE succeeds, second gets 409
    const [v1, v2] = await Promise.all([
      apiReq(`/api/rides/${ride._id}/verify-otp`, {
        method: 'POST',
        token: captain1Token,
        body: { otp: ride.otp },
      }),
      apiReq(`/api/rides/${ride._id}/verify-otp`, {
        method: 'POST',
        token: captain1Token,
        body: { otp: ride.otp },
      }),
    ]);
    assert.deepEqual([v1.status, v2.status].sort(), [200, 409]);

    // 6. Complete ride (within 20% distance -> fare stays locked)
    const completeRes = await apiReq(`/api/rides/${ride._id}/complete`, {
      method: 'POST',
      token: captain1Token,
      body: { actualDistanceKm: ride.distanceKm * 1.1 },
    });
    assert.equal(completeRes.status, 200);
    assert.equal(completeRes.json.data.ride.status, 'COMPLETED');
    assert.equal(completeRes.json.data.ride.finalFare, estimatedFare);
    assert.equal(completeRes.json.data.ride.fareLocked, true);
    assert.equal(completeRes.json.data.ride.paymentStatus, 'PENDING');

    // Duplicate completion is rejected
    const dupComplete = await apiReq(`/api/rides/${ride._id}/complete`, {
      method: 'POST',
      token: captain1Token,
    });
    assert.equal(dupComplete.status, 409);

    // Captain is freed in DB
    const refreshedCap = await CaptainModel.findById(captain1Profile._id);
    assert.equal(refreshedCap.isAvailable, true);
    assert.equal(refreshedCap.activeRideId, null);

    // 7. Payment validation: mismatched amount rejected, simulated failure keeps unpaid, valid payment succeeds
    const badAmtPay = await apiReq(`/api/rides/${ride._id}/pay`, {
      method: 'POST',
      token: rider1Token,
      body: { paymentMethod: 'CASH', amount: 1 },
    });
    assert.equal(badAmtPay.status, 400);

    const failPay = await apiReq(`/api/rides/${ride._id}/pay`, {
      method: 'POST',
      token: rider1Token,
      body: { paymentMethod: 'MOCK_ONLINE', simulateFailure: true },
    });
    assert.equal(failPay.status, 402);

    const payRes = await apiReq(`/api/rides/${ride._id}/pay`, {
      method: 'POST',
      token: rider1Token,
      body: { paymentMethod: 'CASH' },
    });
    assert.equal(payRes.status, 200);
    assert.equal(payRes.json.data.ride.paymentStatus, 'PAID');

    // Duplicate payment rejected
    const dupPay = await apiReq(`/api/rides/${ride._id}/pay`, {
      method: 'POST',
      token: rider1Token,
      body: { paymentMethod: 'CASH' },
    });
    assert.equal(dupPay.status, 409);

    // 8. Rider & Captain ratings + duplicate rating protection
    const rateRes = await apiReq(`/api/rides/${ride._id}/rating`, {
      method: 'POST',
      token: rider1Token,
      body: { rating: 5, feedback: 'Smooth ride' },
    });
    assert.equal(rateRes.status, 201);

    const capRateRes = await apiReq(`/api/rides/${ride._id}/rating`, {
      method: 'POST',
      token: captain1Token,
      body: { rating: 5, feedback: 'Polite rider' },
    });
    assert.equal(capRateRes.status, 201);

    const dupRateRes = await apiReq(`/api/rides/${ride._id}/rating`, {
      method: 'POST',
      token: rider1Token,
      body: { rating: 4 },
    });
    assert.equal(dupRateRes.status, 409);

    // 9. Captain earnings & single earning entry
    const earningsRes = await apiReq('/api/wallet/earnings', { token: captain1Token });
    assert.equal(earningsRes.status, 200);
    assert.equal(earningsRes.json.data.totalCompletedRides, 1);
    assert.equal(
      earningsRes.json.data.totalEarnings,
      completeRes.json.data.ride.fareBreakdown.captainShare
    );

    // 10. Ride history isolation
    const r1Hist = await apiReq('/api/rides/history?page=1&limit=10', { token: rider1Token });
    assert.equal(r1Hist.status, 200);
    assert.equal(r1Hist.json.data.rides.length, 2); // NO_CAPTAIN ride + COMPLETED ride
    assert.equal(r1Hist.json.data.rides[0].otp, undefined);

    const r2Hist = await apiReq('/api/rides/history?page=1&limit=10', { token: rider2Token });
    assert.equal(r2Hist.status, 200);
    assert.equal(r2Hist.json.data.rides.length, 0);

    await new Promise((r) => setTimeout(r, 100));
    const eventStatuses = receivedUpdates.map((u) => u.status);
    assert.ok(eventStatuses.includes('ASSIGNED'));
    assert.ok(eventStatuses.includes('ARRIVING'));
    assert.ok(eventStatuses.includes('IN_PROGRESS'));
    assert.ok(eventStatuses.includes('COMPLETED'));

    riderSocket.disconnect();
  });

  it('enforces OTP expiry, 5-attempt lockout, and cancellation without captain earnings', async () => {
    const rRes = await apiReq('/api/rides', {
      method: 'POST',
      token: rider1Token,
      body: {
        pickup: { address: 'MG Road', lat: 12.9756, lng: 77.6066 },
        drop: { address: 'Koramangala', lat: 12.9352, lng: 77.6245 },
      },
    });
    const rideId = rRes.json.data.ride._id;
    await simulateDispatchAssign(rideId, captain2Profile);

    const rideDoc = await Ride.findById(rideId);
    const wrongOtp = rideDoc.otp === '0000' ? '1111' : '0000';
    for (let i = 1; i <= 4; i++) {
      const attempt = await apiReq(`/api/rides/${rideId}/verify-otp`, {
        method: 'POST',
        token: captain2Token,
        body: { otp: wrongOtp },
      });
      assert.equal(attempt.status, 400);
    }
    const fifthAttempt = await apiReq(`/api/rides/${rideId}/verify-otp`, {
      method: 'POST',
      token: captain2Token,
      body: { otp: wrongOtp },
    });
    assert.equal(fifthAttempt.status, 429);

    // Correct OTP blocked after 5 attempts
    const lockedAttempt = await apiReq(`/api/rides/${rideId}/verify-otp`, {
      method: 'POST',
      token: captain2Token,
      body: { otp: rideDoc.otp },
    });
    assert.equal(lockedAttempt.status, 429);

    // Test expired OTP
    await Ride.updateOne(
      { _id: rideId },
      { $set: { otpAttempts: 0, otpExpiresAt: new Date(Date.now() - 60000) } }
    );
    const expiredRes = await apiReq(`/api/rides/${rideId}/verify-otp`, {
      method: 'POST',
      token: captain2Token,
      body: { otp: rideDoc.otp },
    });
    assert.equal(expiredRes.status, 400);
    assert.equal(expiredRes.json.error.code, 'OTP_EXPIRED');

    // Cancel ride -> releases captain and creates NO captain earnings
    const cancelRes = await apiReq(`/api/rides/${rideId}/cancel`, {
      method: 'POST',
      token: rider1Token,
      body: { reason: 'Changed mind' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.data.ride.status, 'CANCELLED');

    const capAfterCancel = await CaptainModel.findById(captain2Profile._id);
    assert.equal(capAfterCancel.isAvailable, true);
    assert.equal(capAfterCancel.activeRideId, null);

    const cap2Earnings = await apiReq('/api/wallet/earnings', { token: captain2Token });
    assert.equal(cap2Earnings.json.data.totalEarnings, 0);
    assert.equal(cap2Earnings.json.data.totalCompletedRides, 0);

    // Cannot rate or pay a cancelled ride
    const rateCancelled = await apiReq(`/api/rides/${rideId}/rating`, {
      method: 'POST',
      token: rider1Token,
      body: { rating: 3 },
    });
    assert.equal(rateCancelled.status, 409);

    const payCancelled = await apiReq(`/api/rides/${rideId}/pay`, {
      method: 'POST',
      token: rider1Token,
      body: { paymentMethod: 'CASH' },
    });
    assert.equal(payCancelled.status, 409);
  });

  it('handles wallet credit, debit, insufficient balance, concurrency, and WALLET ride settlement + recalculation', async () => {
    // Credit rider2 wallet with idempotency
    const cred1 = await apiReq('/api/wallet/credit', {
      method: 'POST',
      token: rider2Token,
      body: { amount: 100, idempotencyKey: 'topup-1' },
    });
    assert.equal(cred1.status, 201);
    assert.equal(cred1.json.data.wallet.balance, 100);

    const dupCred = await apiReq('/api/wallet/credit', {
      method: 'POST',
      token: rider2Token,
      body: { amount: 100, idempotencyKey: 'topup-1' },
    });
    assert.equal(dupCred.status, 409);

    const overDebit = await apiReq('/api/wallet/debit', {
      method: 'POST',
      token: rider2Token,
      body: { amount: 250 },
    });
    assert.equal(overDebit.status, 400);
    assert.equal(overDebit.json.error.code, 'INSUFFICIENT_BALANCE');

    // Concurrent debits of 60 each when balance is 100: only ONE succeeds
    const [d1, d2] = await Promise.all([
      apiReq('/api/wallet/debit', { method: 'POST', token: rider2Token, body: { amount: 60 } }),
      apiReq('/api/wallet/debit', { method: 'POST', token: rider2Token, body: { amount: 60 } }),
    ]);
    assert.deepEqual([d1.status, d2.status].sort(), [200, 400]);

    // Balance is now 40. Register captain2 in mockStore so dispatch finds a captain, then create a WALLET ride (> 40)
    upsertMockCaptain({
      captainId: captain2Profile._id,
      userId: captain2User._id,
      name: 'Captain Two',
      lat: 12.9756,
      lng: 77.6066,
    });
    const rWallet = await apiReq('/api/rides', {
      method: 'POST',
      token: rider2Token,
      body: {
        pickup: { address: 'MG Road', lat: 12.9756, lng: 77.6066 },
        drop: { address: 'Airport', lat: 13.1986, lng: 77.7066 },
        paymentMethod: 'WALLET',
      },
    });
    assert.equal(rWallet.status, 201);
    const ride = rWallet.json.data.ride;
    assert.ok(ride.fare > 40);

    await simulateDispatchAssign(ride._id, captain2Profile);
    const verifyWalletRide = await apiReq(`/api/rides/${ride._id}/verify-otp`, {
      method: 'POST',
      token: captain2Token,
      body: { otp: ride.otp },
    });
    assert.equal(verifyWalletRide.status, 200, JSON.stringify(verifyWalletRide.json));

    // Complete with >20% extra distance -> fare unlocked & recalculated higher; wallet has insufficient balance -> stays PENDING
    const compWallet = await apiReq(`/api/rides/${ride._id}/complete`, {
      method: 'POST',
      token: captain2Token,
      body: { actualDistanceKm: ride.distanceKm * 1.5, actualDurationMin: ride.durationMin * 2 },
    });
    assert.equal(compWallet.status, 200, JSON.stringify(compWallet.json));
    assert.equal(compWallet.json.data.ride.fareLocked, false);
    assert.ok(compWallet.json.data.ride.finalFare > ride.estimatedFare);
    assert.equal(compWallet.json.data.ride.paymentStatus, 'PENDING');

    // Top up wallet and pay via WALLET
    const topup = await apiReq('/api/wallet/credit', {
      method: 'POST',
      token: rider2Token,
      body: { amount: 1000, idempotencyKey: 'topup-2' },
    });
    assert.equal(topup.status, 201);

    const payWallet = await apiReq(`/api/rides/${ride._id}/pay`, {
      method: 'POST',
      token: rider2Token,
      body: { paymentMethod: 'WALLET' },
    });
    assert.equal(payWallet.status, 200);
    assert.equal(payWallet.json.data.ride.paymentStatus, 'PAID');

    const txRes = await apiReq('/api/wallet/transactions', { token: rider2Token });
    assert.equal(txRes.status, 200);
    assert.ok(txRes.json.data.transactions.length >= 4);

    // Date-filtered captain earnings
    const futureFrom = new Date(Date.now() + 86400000).toISOString();
    const emptyEarnings = await apiReq(`/api/wallet/earnings?from=${encodeURIComponent(futureFrom)}`, {
      token: captain2Token,
    });
    assert.equal(emptyEarnings.status, 200);
    assert.equal(emptyEarnings.json.data.periodEarnings, 0);
  });
});

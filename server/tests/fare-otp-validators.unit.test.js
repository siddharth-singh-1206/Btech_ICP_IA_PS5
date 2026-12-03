import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRICING_CONFIG,
  calculateCommissionSplit,
  calculateFareMetrics,
  calculateFinalFareOnCompletion,
  clampSurgeMultiplier,
  computeFareFromDistanceAndTime,
} from '../src/services/fare.service.js';
import { generateOtpPayload, hashOtp, verifyOtpHash } from '../src/services/otp.service.js';
import {
  assertValidObjectId,
  validatePaginationAndDateQuery,
  validatePaymentBody,
  validatePickupAndDrop,
  validateRatingBody,
  validateVerifyOtpBody,
} from '../src/validators/ride.validator.js';
import { validateWalletAmountBody } from '../src/validators/wallet.validator.js';

describe('Fare Calculation Unit Tests', () => {
  it('computes base, distance, time, and minimum fare correctly', () => {
    const minResult = computeFareFromDistanceAndTime({ distanceKm: 0.2, durationMin: 1, surgeMultiplier: 1 });
    assert.equal(minResult.fare, PRICING_CONFIG.minFare);
    assert.equal(minResult.breakdown.minFareApplied, true);

    const stdResult = computeFareFromDistanceAndTime({ distanceKm: 5, durationMin: 12, surgeMultiplier: 1 });
    const expected = Math.round(
      PRICING_CONFIG.baseFare + 5 * PRICING_CONFIG.perKmRate + 12 * PRICING_CONFIG.perMinRate
    );
    assert.equal(stdResult.fare, expected);
    assert.equal(stdResult.breakdown.minFareApplied, false);
  });

  it('clamps surge multiplier to configured maximum cap', () => {
    assert.equal(clampSurgeMultiplier(0.5), 1);
    assert.equal(clampSurgeMultiplier(1.4), 1.4);
    assert.equal(clampSurgeMultiplier(5.0), PRICING_CONFIG.maxSurgeMultiplier);
  });

  it('rejects invalid pickup/drop coordinates and resists spoofed tiny route distances', async () => {
    await assert.rejects(
      () =>
        calculateFareMetrics({
          pickup: { lat: 999, lng: 77.5946 },
          drop: { lat: 12.9716, lng: 77.6412 },
        }),
      (err) => err.code === 'VALIDATION_ERROR'
    );

    // MG Road to Indiranagar (~4.5 km straight-line) with spoofed routeDistanceKm=0.1
    const metrics = await calculateFareMetrics({
      pickup: { lat: 12.9756, lng: 77.6066 },
      drop: { lat: 12.9784, lng: 77.6408 },
      routeDistanceKm: 0.1,
    });
    assert.ok(metrics.distanceKm >= 3.5, 'Should fall back to Haversine when route distance is spoofed low');
  });

  it('applies 20% tolerance fare-locking rule at completion', () => {
    const ride = {
      distanceKm: 10,
      durationMin: 24,
      estimatedFare: 124,
      fare: 124,
      surgeMultiplier: 1.2,
      fareBreakdown: { baseFare: 20, distanceCharge: 80, timeCharge: 24, surgeMultiplier: 1.2 },
    };

    // Within 20% (11.5 km is +15%) -> fare stays locked at 124
    const locked = calculateFinalFareOnCompletion({
      ride,
      actualDistanceKm: 11.5,
      actualDurationMin: 26,
    });
    assert.equal(locked.fareLocked, true);
    assert.equal(locked.finalFare, 124);
    assert.equal(
      Number((locked.breakdown.captainShare + locked.breakdown.platformCommission).toFixed(2)),
      locked.finalFare
    );

    // Outside 20% (15 km is +50%) -> recalculates using locked surge 1.2
    const unlocked = calculateFinalFareOnCompletion({
      ride,
      actualDistanceKm: 15,
      actualDurationMin: 36,
    });
    assert.equal(unlocked.fareLocked, false);
    assert.ok(unlocked.finalFare > 124);
    assert.equal(
      Number((unlocked.breakdown.captainShare + unlocked.breakdown.platformCommission).toFixed(2)),
      unlocked.finalFare
    );
  });

  it('splits commission cleanly without rounding drift', () => {
    const split = calculateCommissionSplit(137);
    assert.equal(split.commissionRate, PRICING_CONFIG.commissionRate);
    assert.equal(Number((split.platformCommission + split.captainShare).toFixed(2)), 137);
  });
});

describe('OTP Service Unit Tests', () => {
  it('generates 4-digit OTP and verifies constant-time HMAC hash', () => {
    const payload = generateOtpPayload();
    assert.match(payload.otp, /^\d{4}$/);
    assert.equal(payload.otpHash, hashOtp(payload.otp));
    assert.equal(verifyOtpHash(payload.otp, payload.otpHash), true);
    assert.equal(verifyOtpHash('0000', payload.otpHash), payload.otp === '0000');
  });
});

describe('Validator Unit Tests', () => {
  it('validates ObjectIds, coordinates, OTP, payment, rating, pagination, wallet amounts', () => {
    assert.throws(() => assertValidObjectId('not-an-id', 'rideId'), (e) => e.code === 'VALIDATION_ERROR');
    assert.throws(
      () => validatePickupAndDrop({ pickup: { lat: 12.9, lng: 'bad' }, drop: { lat: 12.9, lng: 77.6 } }),
      (e) => e.code === 'VALIDATION_ERROR'
    );
    assert.throws(() => validateVerifyOtpBody({ otp: '12a4' }), (e) => e.code === 'VALIDATION_ERROR');
    assert.throws(() => validatePaymentBody({ amount: -50 }), (e) => e.code === 'VALIDATION_ERROR');
    assert.throws(() => validateRatingBody({ rating: 6 }), (e) => e.code === 'VALIDATION_ERROR');
    assert.throws(() => validatePaginationAndDateQuery({ page: 0 }), (e) => e.code === 'VALIDATION_ERROR');
    assert.throws(() => validatePaginationAndDateQuery({ limit: 100 }), (e) => e.code === 'VALIDATION_ERROR');
    assert.throws(
      () => validatePaginationAndDateQuery({ from: '2026-12-10', to: '2026-12-01' }),
      (e) => e.code === 'VALIDATION_ERROR'
    );
    assert.throws(() => validateWalletAmountBody({ amount: -10 }), (e) => e.code === 'VALIDATION_ERROR');
  });
});

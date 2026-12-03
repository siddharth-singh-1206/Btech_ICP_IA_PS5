import React from 'react';
import { formatDistanceKm, formatDurationMin } from '../../../map/MapUtils.js';

const PAYMENT_OPTIONS = [
  { id: 'CASH', label: 'Cash', desc: 'Pay captain directly' },
  { id: 'UPI', label: 'UPI', desc: 'Instant UPI transfer' },
  { id: 'WALLET', label: 'Wallet', desc: 'Rapido-lite balance' },
];

export default function FareCard({
  pickupAddress = '',
  dropAddress = '',
  distanceKm,
  durationMin,
  fare,
  surge,
  breakdown = null,
  paymentMethod = 'CASH',
  onPaymentMethodChange,
  isLoading = false,
  isBooking = false,
  isExpired = false,
  error = '',
  onRetry,
  onContinueToBook,
  isRouteFallback = false,
  routeWarning = '',
}) {
  const hasValidFare =
    !isLoading &&
    !isExpired &&
    !error &&
    fare !== null &&
    fare !== undefined &&
    !Number.isNaN(Number(fare));
  const showSurge = surge !== null && surge !== undefined && Number(surge) > 1;
  const breakdownItems = breakdown
    ? [
        { label: 'Base Fare', value: breakdown.baseFare },
        { label: 'Distance Fare', value: breakdown.distanceFare },
        { label: 'Time Fare', value: breakdown.timeFare },
        { label: 'Surge', value: breakdown.surgeAmount },
        { label: 'Discount', value: breakdown.discount ? -Math.abs(Number(breakdown.discount)) : null },
      ].filter((item) => item.value !== null && item.value !== undefined && Number(item.value) !== 0)
    : [];

  return (
    <div className="bg-[#FFFFFF] rounded-t-3xl border-t border-neutral-200 shadow-[0_-8px_28px_rgba(17,17,17,0.10)] px-4 pt-3 pb-6 sm:px-6">
      <div className="max-w-lg mx-auto space-y-4">
        <div className="w-10 h-1.5 rounded-full bg-neutral-300 mx-auto" aria-hidden="true" />

        {/* Addresses Summary */}
        <div className="bg-neutral-50 border border-neutral-200 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-start gap-2.5">
            <span
              className="mt-1.5 w-2.5 h-2.5 rounded-full bg-[#16A34A] shrink-0"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                Pickup
              </p>
              <p className="text-sm font-medium text-[#111111] truncate">
                {pickupAddress || 'Selected pickup location'}
              </p>
            </div>
          </div>

          <div className="border-t border-neutral-200/80" />

          <div className="flex items-start gap-2.5">
            <span
              className="mt-1.5 w-2.5 h-2.5 rounded-sm bg-[#111111] ring-2 ring-[#FFD400] shrink-0"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                Destination
              </p>
              <p className="text-sm font-medium text-[#111111] truncate">
                {dropAddress || 'Selected destination'}
              </p>
            </div>
          </div>
        </div>

        {/* Distance & ETA */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-neutral-50 border border-neutral-200 px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              Distance
            </p>
            <p className="text-sm font-bold text-[#111111] mt-0.5">
              {formatDistanceKm(distanceKm)}
            </p>
          </div>
          <div className="rounded-xl bg-neutral-50 border border-neutral-200 px-3.5 py-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              Est. Duration
            </p>
            <p className="text-sm font-bold text-[#111111] mt-0.5">
              {formatDurationMin(durationMin)}
            </p>
          </div>
        </div>

        {isRouteFallback && routeWarning && (
          <p className="text-xs text-neutral-700 bg-[#FFD400]/20 border border-[#FFD400] rounded-xl px-3 py-2">
            {routeWarning}
          </p>
        )}

        {/* Backend Fare Display / Loading / Error */}
        {isLoading ? (
          <div
            role="status"
            className="rounded-2xl border border-neutral-200 bg-neutral-50 p-4 flex items-center justify-center gap-2.5 text-sm font-medium text-[#111111]"
          >
            <span
              className="w-4 h-4 rounded-full border-2 border-[#111111] border-t-transparent animate-spin"
              aria-hidden="true"
            />
            Fetching fare estimate...
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-2xl border border-[#DC2626]/40 bg-[#DC2626]/5 p-4 space-y-2.5"
          >
            <p className="text-xs font-medium text-[#DC2626]">{error}</p>
            {typeof onRetry === 'function' && (
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[40px] px-4 rounded-xl bg-[#111111] text-[#FFD400] text-xs font-bold hover:bg-neutral-800 transition"
              >
                Retry Estimate
              </button>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border-2 border-[#111111] bg-[#FFD400]/15 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-neutral-700">
                  Bike Taxi Fare
                </p>
                {showSurge && (
                  <span className="inline-block mt-1 px-2 py-0.5 rounded-full bg-[#FFD400] text-[#111111] text-[11px] font-bold">
                    {Number(surge).toFixed(1)}x Surge Applied
                  </span>
                )}
              </div>
              <p className="text-2xl font-extrabold text-[#111111]">
                {hasValidFare ? `₹${Number(fare).toFixed(0)}` : isExpired ? 'Expired' : 'Unavailable'}
              </p>
            </div>

            {breakdownItems.length > 0 && (
              <div className="border-t border-[#111111]/15 pt-2 space-y-1">
                {breakdownItems.map((row) => (
                  <div key={row.label} className="flex items-center justify-between text-xs text-neutral-700">
                    <span>{row.label}</span>
                    <span className="font-semibold">
                      {Number(row.value) < 0
                        ? `-₹${Math.abs(Number(row.value)).toFixed(0)}`
                        : `₹${Number(row.value).toFixed(0)}`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Payment Method Selection */}
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-neutral-500 mb-2">
            Payment Method
          </p>
          <div className="grid grid-cols-3 gap-2">
            {PAYMENT_OPTIONS.map((opt) => {
              const selected = paymentMethod === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => typeof onPaymentMethodChange === 'function' && onPaymentMethodChange(opt.id)}
                  aria-pressed={selected}
                  className={`min-h-[48px] rounded-xl px-2.5 py-2 text-left border transition ${
                    selected
                      ? 'bg-[#111111] text-[#FFFFFF] border-[#111111]'
                      : 'bg-[#FFFFFF] text-[#111111] border-neutral-300 hover:bg-neutral-50'
                  }`}
                >
                  <span className="block text-xs font-bold">{opt.label}</span>
                  <span
                    className={`block text-[10px] truncate ${
                      selected ? 'text-[#FFD400]' : 'text-neutral-500'
                    }`}
                  >
                    {opt.desc}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Book Ride Button */}
        <button
          type="button"
          onClick={onContinueToBook}
          disabled={!hasValidFare || isBooking}
          className="w-full min-h-[50px] rounded-2xl bg-[#FFD400] text-[#111111] font-extrabold text-sm tracking-wide flex items-center justify-center gap-2 hover:brightness-95 disabled:bg-neutral-200 disabled:text-neutral-500 disabled:cursor-not-allowed transition shadow-sm"
        >
          {isBooking ? (
            <>
              <span
                className="w-4 h-4 rounded-full border-2 border-[#111111] border-t-transparent animate-spin"
                aria-hidden="true"
              />
              Booking Ride...
            </>
          ) : (
            'Book Ride'
          )}
        </button>
      </div>
    </div>
  );
}

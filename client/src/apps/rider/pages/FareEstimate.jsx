import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import RouteMap from '../components/RouteMap.jsx';
import FareCard from '../components/FareCard.jsx';
import { createRide, isEstimateExpired, requestFareEstimate } from '../services/rideService.js';
import { fetchRoute } from '../../../map/Routing.js';
import { isValidPoint } from '../../../map/MapUtils.js';

const ESTIMATE_STORAGE_KEY = 'rapido_fare_estimate_state';

function readStoredEstimateState() {
  try {
    const raw = sessionStorage.getItem(ESTIMATE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export default function FareEstimate() {
  const location = useLocation();
  const navigate = useNavigate();

  const resolvedState = useMemo(() => {
    if (location.state?.pickup && location.state?.drop) {
      return location.state;
    }
    return readStoredEstimateState() || {};
  }, [location.state]);

  const pickup = resolvedState.pickup || null;
  const drop = resolvedState.drop || null;
  const initialRouteInfo = resolvedState.routeInfo || null;

  const hasValidLocations = isValidPoint(pickup?.point) && isValidPoint(drop?.point);

  const [routeInfo, setRouteInfo] = useState(initialRouteInfo);
  const [estimate, setEstimate] = useState(null);
  const [isLoadingEstimate, setIsLoadingEstimate] = useState(false);
  const [estimateError, setEstimateError] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [isBooking, setIsBooking] = useState(false);
  const [bookingStatus, setBookingStatus] = useState('IDLE'); // IDLE | REQUESTING | SEARCHING | ASSIGNED | NO_CAPTAIN | ERROR
  const [bookingError, setBookingError] = useState('');
  const [bookedRide, setBookedRide] = useState(null);

  const loadEstimate = useCallback(async (signal) => {
    if (!hasValidLocations) return;

    setIsLoadingEstimate(true);
    setEstimateError('');
    setBookingError('');
    setBookingStatus('IDLE');
    try {
      const result = await requestFareEstimate(
        {
          pickup,
          drop,
          distanceKm: initialRouteInfo?.distanceKm,
          durationMin: initialRouteInfo?.durationMin,
        },
        { signal }
      );
      setEstimate(result);
    } catch (err) {
      if (err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') {
        return;
      }
      setEstimate(null);
      setEstimateError(err?.message || 'Unable to fetch fare estimate from server.');
    } finally {
      setIsLoadingEstimate(false);
    }
  }, [hasValidLocations, pickup, drop]);

  useEffect(() => {
    const controller = new AbortController();
    loadEstimate(controller.signal);
    return () => controller.abort();
  }, [loadEstimate]);

  // Fetch route geometry if navigated without precomputed routeInfo
  useEffect(() => {
    if (!hasValidLocations || initialRouteInfo?.geometry?.length >= 2) return;

    const controller = new AbortController();
    fetchRoute(pickup.point, drop.point, { signal: controller.signal })
      .then((res) => setRouteInfo(res))
      .catch(() => {});

    return () => controller.abort();
  }, [hasValidLocations, initialRouteInfo, pickup, drop]);

  async function handleContinueToBook() {
    if (isBooking || isLoadingEstimate || !estimate || estimate.fare === null || estimate.fare === undefined) {
      return;
    }

    if (isEstimateExpired(estimate)) {
      setEstimateError('Fare estimate has expired. Please refresh to get an updated fare.');
      return;
    }

    setIsBooking(true);
    setBookingStatus('REQUESTING');
    setBookingError('');

    try {
      const result = await createRide({
        estimateId: estimate.estimateId,
        paymentMethod,
        pickup,
        drop,
      });

      setBookedRide(result.ride);

      if (result.status === 'NO_CAPTAIN') {
        setBookingStatus('NO_CAPTAIN');
        setBookingError('No captains are available nearby right now. Please try again.');
        return;
      }

      setBookingStatus(result.status === 'ASSIGNED' ? 'ASSIGNED' : 'SEARCHING');

      navigate(`/ride/${result.rideId}`, {
        state: {
          ride: result.ride,
          pickup,
          drop,
          routeInfo,
          paymentMethod,
        },
      });
    } catch (err) {
      if (err?.code === 'NO_CAPTAIN' || err?.code === 'NO_CAPTAINS_AVAILABLE') {
        setBookingStatus('NO_CAPTAIN');
        setBookingError(err.message || 'No captains are available nearby right now.');
      } else {
        setBookingStatus('ERROR');
        setBookingError(err?.message || 'Unable to book ride. Please try again.');
      }
    } finally {
      setIsBooking(false);
    }
  }

  if (!hasValidLocations) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-sm w-full space-y-4">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-[#FFD400] text-[#111111] font-extrabold text-xl flex items-center justify-center">
            !
          </div>
          <h2 className="text-lg font-bold">Pickup &amp; Destination Required</h2>
          <p className="text-sm text-neutral-600">
            Please select both pickup and destination on the Rider Home map before requesting a fare estimate.
          </p>
          <button
            type="button"
            onClick={() => navigate('/rider')}
            className="w-full min-h-[48px] rounded-2xl bg-[#111111] text-[#FFD400] font-bold text-sm hover:bg-neutral-800 transition"
          >
            Back to Rider Home
          </button>
        </div>
      </div>
    );
  }

  const distanceKm = estimate?.distanceKm ?? routeInfo?.distanceKm ?? null;
  const durationMin = estimate?.durationMin ?? routeInfo?.durationMin ?? null;

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-20 bg-[#111111] text-[#FFFFFF] px-4 py-3 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="min-h-[38px] px-3 rounded-xl bg-white/10 text-xs font-semibold text-[#FFFFFF] hover:bg-white/20 transition"
          >
            ← Back
          </button>
          <h1 className="text-sm font-bold tracking-tight text-[#FFD400]">
            Fare Estimate
          </h1>
          <div className="w-14" aria-hidden="true" />
        </div>
      </header>

      {/* Route Map + Fare Card */}
      <main className="flex-1 flex flex-col bg-neutral-100">
        <section aria-label="Route map" className="relative flex-1 min-h-[260px]">
          <RouteMap
            pickup={pickup.point}
            drop={drop.point}
            routeGeometry={routeInfo?.geometry || []}
            isFallbackRoute={Boolean(routeInfo?.isFallback)}
          />
        </section>

        <section aria-label="Fare details" className="relative z-20">
          {bookingStatus === 'REQUESTING' && (
            <div className="max-w-lg mx-auto px-4 pt-2">
              <div
                role="status"
                className="px-3.5 py-2.5 rounded-xl bg-[#FFD400]/20 border border-[#FFD400] text-xs font-semibold text-[#111111] flex items-center gap-2"
              >
                <span
                  className="w-3.5 h-3.5 rounded-full border-2 border-[#111111] border-t-transparent animate-spin"
                  aria-hidden="true"
                />
                Confirming your ride booking...
              </div>
            </div>
          )}

          {bookingStatus === 'SEARCHING' && (
            <div className="max-w-lg mx-auto px-4 pt-2">
              <div
                role="status"
                className="px-3.5 py-3 rounded-xl bg-[#111111] text-[#FFD400] text-xs font-semibold flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-2">
                  <span
                    className="w-3.5 h-3.5 rounded-full border-2 border-[#FFD400] border-t-transparent animate-spin"
                    aria-hidden="true"
                  />
                  Searching for nearby captains...
                </span>
                {bookedRide?._id && <span className="text-[11px] text-white/80">Ride #{String(bookedRide._id).slice(-6)}</span>}
              </div>
            </div>
          )}

          {bookingStatus === 'ASSIGNED' && (
            <div className="max-w-lg mx-auto px-4 pt-2">
              <div
                role="status"
                className="px-3.5 py-2.5 rounded-xl bg-[#16A34A]/15 border border-[#16A34A]/40 text-xs font-semibold text-[#111111]"
              >
                Captain assigned! Opening active ride...
              </div>
            </div>
          )}

          {(bookingStatus === 'NO_CAPTAIN' || bookingStatus === 'ERROR') && bookingError && (
            <div className="max-w-lg mx-auto px-4 pt-2">
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded-xl bg-[#DC2626]/10 border border-[#DC2626]/40 text-xs font-medium text-[#DC2626] flex items-center justify-between gap-2"
              >
                <span>{bookingError}</span>
                <button
                  type="button"
                  onClick={loadEstimate}
                  className="shrink-0 px-2.5 py-1 rounded-lg bg-[#111111] text-[#FFD400] text-[11px] font-bold hover:bg-neutral-800 transition"
                >
                  Refresh
                </button>
              </div>
            </div>
          )}

          <FareCard
            pickupAddress={pickup.address}
            dropAddress={drop.address}
            distanceKm={distanceKm}
            durationMin={durationMin}
            fare={estimate?.fare ?? null}
            surge={estimate?.surge ?? null}
            breakdown={estimate?.breakdown ?? null}
            paymentMethod={paymentMethod}
            onPaymentMethodChange={setPaymentMethod}
            isLoading={isLoadingEstimate}
            isBooking={isBooking}
            isExpired={isEstimateExpired(estimate)}
            error={estimateError}
            onRetry={() => loadEstimate()}
            onContinueToBook={handleContinueToBook}
            isRouteFallback={Boolean(routeInfo?.isFallback)}
            routeWarning={routeInfo?.warning || ''}
          />
        </section>
      </main>
    </div>
  );
}

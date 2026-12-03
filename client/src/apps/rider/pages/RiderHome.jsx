import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PickupSelector from '../components/PickupSelector.jsx';
import DropSelector from '../components/DropSelector.jsx';
import RouteMap from '../components/RouteMap.jsx';
import {
  formatCoordinates,
  formatDistanceKm,
  formatDurationMin,
  isValidPoint,
  reverseGeocode,
  searchLocations,
} from '../../../map/MapUtils.js';
import { fetchRoute } from '../../../map/Routing.js';
import { getNearbyCaptains } from '../services/rideService.js';

const ESTIMATE_STORAGE_KEY = 'rapido_fare_estimate_state';

function readStoredEstimateState() {
  try {
    const raw = sessionStorage.getItem(ESTIMATE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export default function RiderHome() {
  const navigate = useNavigate();
  const initialDraft = readStoredEstimateState();

  const [pickupAddress, setPickupAddress] = useState(initialDraft?.pickup?.address || '');
  const [pickupPoint, setPickupPoint] = useState(initialDraft?.pickup?.point || null);
  const [pickupSuggestions, setPickupSuggestions] = useState([]);
  const [isSearchingPickup, setIsSearchingPickup] = useState(false);
  const [pickupError, setPickupError] = useState('');

  const [dropAddress, setDropAddress] = useState(initialDraft?.drop?.address || '');
  const [dropPoint, setDropPoint] = useState(initialDraft?.drop?.point || null);
  const [dropSuggestions, setDropSuggestions] = useState([]);
  const [isSearchingDrop, setIsSearchingDrop] = useState(false);
  const [dropError, setDropError] = useState('');

  const [activeField, setActiveField] = useState('drop');
  const [isWhereToOpen, setIsWhereToOpen] = useState(false);
  const [isLocating, setIsLocating] = useState(false);

  const [routeInfo, setRouteInfo] = useState(null);
  const [isRouting, setIsRouting] = useState(false);
  const [nearbyCaptains, setNearbyCaptains] = useState([]);
  const [statusMessage, setStatusMessage] = useState('');

  const destinationInputRef = useRef(null);
  const pickupInputRef = useRef(null);

  const canProceed = isValidPoint(pickupPoint) && isValidPoint(dropPoint);

  // Debounced Nominatim search for pickup suggestions
  useEffect(() => {
    const query = pickupAddress.trim();
    if (query.length < 2 || pickupPoint) {
      setPickupSuggestions([]);
      setIsSearchingPickup(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearchingPickup(true);
      setPickupError('');
      try {
        const results = await searchLocations(query, {
          limit: 5,
          signal: controller.signal,
        });
        setPickupSuggestions(results);
      } catch (err) {
        if (err?.name !== 'AbortError') {
          setPickupError(err.message || 'Unable to search pickup locations.');
          setPickupSuggestions([]);
        }
      } finally {
        setIsSearchingPickup(false);
      }
    }, 400);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [pickupAddress, pickupPoint]);

  // Debounced Nominatim search for destination suggestions
  useEffect(() => {
    const query = dropAddress.trim();
    if (query.length < 2 || dropPoint) {
      setDropSuggestions([]);
      setIsSearchingDrop(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearchingDrop(true);
      setDropError('');
      try {
        const results = await searchLocations(query, {
          limit: 5,
          signal: controller.signal,
        });
        setDropSuggestions(results);
      } catch (err) {
        if (err?.name !== 'AbortError') {
          setDropError(err.message || 'Unable to search destinations.');
          setDropSuggestions([]);
        }
      } finally {
        setIsSearchingDrop(false);
      }
    }, 400);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [dropAddress, dropPoint]);

  // Fetch actual nearby online captains around pickup point
  useEffect(() => {
    if (!isValidPoint(pickupPoint)) {
      setNearbyCaptains([]);
      return;
    }

    let active = true;
    const controller = new AbortController();

    async function loadNearby() {
      try {
        const list = await getNearbyCaptains(pickupPoint, { signal: controller.signal });
        if (active) setNearbyCaptains(list);
      } catch {
        if (active) setNearbyCaptains([]);
      }
    }

    loadNearby();
    const interval = setInterval(loadNearby, 15000);

    return () => {
      active = false;
      controller.abort();
      clearInterval(interval);
    };
  }, [pickupPoint]);

  // Fetch OSRM route whenever both pickup and destination coordinates are set
  useEffect(() => {
    if (!pickupPoint || !dropPoint) {
      setRouteInfo(null);
      return;
    }

    const controller = new AbortController();
    let active = true;

    async function loadRoute() {
      setIsRouting(true);
      try {
        const result = await fetchRoute(pickupPoint, dropPoint, {
          signal: controller.signal,
        });
        if (active) {
          setRouteInfo(result);
        }
      } catch (err) {
        if (err?.name !== 'AbortError' && active) {
          setStatusMessage(err.message || 'Unable to calculate route.');
        }
      } finally {
        if (active) {
          setIsRouting(false);
        }
      }
    }

    loadRoute();

    return () => {
      active = false;
      controller.abort();
    };
  }, [pickupPoint, dropPoint]);

  function handleWhereToClick() {
    setIsWhereToOpen(true);
    setActiveField('drop');
    setStatusMessage('');
    setTimeout(() => {
      destinationInputRef.current?.focus();
    }, 0);
  }

  async function resolveAndSetPickup(point) {
    setPickupPoint(point);
    setPickupError('');
    setStatusMessage('');
    try {
      const resolved = await reverseGeocode(point);
      setPickupAddress(resolved?.address || formatCoordinates(point));
    } catch {
      setPickupAddress(formatCoordinates(point));
    }
  }

  async function resolveAndSetDrop(point) {
    setDropPoint(point);
    setDropError('');
    setDropSuggestions([]);
    setIsWhereToOpen(true);
    setStatusMessage('');
    try {
      const resolved = await reverseGeocode(point);
      setDropAddress(resolved?.address || formatCoordinates(point));
    } catch {
      setDropAddress(formatCoordinates(point));
    }
  }

  function handleUseCurrentLocation() {
    if (!navigator.geolocation) {
      setPickupError('Geolocation is not supported by your browser.');
      return;
    }

    setIsLocating(true);
    setPickupError('');
    setStatusMessage('');

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const point = {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        };
        await resolveAndSetPickup(point);
        setIsLocating(false);
      },
      (err) => {
        setIsLocating(false);
        if (err?.code === 1) {
          setPickupError('Location permission denied. Enable GPS or tap the map to set pickup.');
        } else if (err?.code === 3) {
          setPickupError('Location request timed out. Tap the map or search your pickup.');
        } else {
          setPickupError('Current location unavailable. Tap the map to set pickup.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  function handleMapClick(point) {
    if (!pickupPoint || activeField === 'pickup') {
      resolveAndSetPickup(point);
      setActiveField('drop');
    } else {
      resolveAndSetDrop(point);
    }
  }

  function handleSelectPickupSuggestion(suggestion) {
    if (!suggestion) return;
    setPickupAddress(suggestion.address || '');
    setPickupPoint(suggestion.point || null);
    setPickupSuggestions([]);
    setPickupError('');
    setStatusMessage('');
  }

  function handleSelectDropSuggestion(suggestion) {
    if (!suggestion) return;
    setDropAddress(suggestion.address || '');
    setDropPoint(suggestion.point || null);
    setDropSuggestions([]);
    setDropError('');
    setIsWhereToOpen(true);
    setStatusMessage('');
  }

  function handleSwapLocations() {
    if (!pickupAddress && !dropAddress && !pickupPoint && !dropPoint) return;
    setPickupAddress(dropAddress);
    setPickupPoint(dropPoint);
    setDropAddress(pickupAddress);
    setDropPoint(pickupPoint);
    setPickupSuggestions([]);
    setDropSuggestions([]);
    setStatusMessage('');
  }

  function handleContinue(e) {
    e.preventDefault();
    if (!isValidPoint(pickupPoint)) {
      setPickupError('Please select a valid pickup location from search or the map.');
    }
    if (!isValidPoint(dropPoint)) {
      setIsWhereToOpen(true);
      setDropError('Please select a valid destination from search or the map.');
    }
    if (!canProceed) {
      setStatusMessage('Please select both pickup and destination on the map or search.');
      return;
    }

    const payload = {
      pickup: {
        address: pickupAddress.trim() || formatCoordinates(pickupPoint),
        point: pickupPoint,
      },
      drop: {
        address: dropAddress.trim() || formatCoordinates(dropPoint),
        point: dropPoint,
      },
      routeInfo,
    };

    try {
      sessionStorage.setItem(ESTIMATE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }

    navigate('/ride/estimate', { state: payload });
  }

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col">
      {/* Top Branding Header */}
      <header className="sticky top-0 z-20 bg-[#111111] text-[#FFFFFF] px-4 py-3 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[#FFD400] text-[#111111] font-extrabold text-base tracking-tight shadow-sm"
              aria-hidden="true"
            >
              R
            </span>
            <div className="leading-tight">
              <h1 className="text-base font-bold tracking-tight text-[#FFFFFF]">
                Rapido-lite
              </h1>
              <p className="text-[11px] font-medium text-[#FFD400]">
                Quick Bike Taxi
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate('/rider/history')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold text-[#FFFFFF] transition"
          >
            <span className="w-2 h-2 rounded-full bg-[#FFD400]" aria-hidden="true" />
            Rides &amp; Wallet
          </button>
        </div>
      </header>

      {/* Main Content: Interactive Map + Bottom-Sheet Booking Panel */}
      <main className="flex-1 flex flex-col relative bg-neutral-100">
        {/* Interactive Map Container */}
        <section
          aria-label="Map area"
          className="relative flex-1 min-h-[300px] sm:min-h-[380px] overflow-hidden"
        >
          <RouteMap
            pickup={pickupPoint}
            drop={dropPoint}
            nearbyCaptains={nearbyCaptains}
            routeGeometry={routeInfo?.geometry || []}
            isFallbackRoute={Boolean(routeInfo?.isFallback)}
            onPickupDragEnd={resolveAndSetPickup}
            onDropDragEnd={resolveAndSetDrop}
            onMapClick={handleMapClick}
          />

          {isValidPoint(pickupPoint) && (
            <div className="absolute bottom-4 left-3 z-10 px-3 py-1.5 rounded-full bg-[#111111]/90 text-[#FFD400] text-[11px] font-bold shadow-md">
              {nearbyCaptains.length > 0
                ? `${nearbyCaptains.length} bike${nearbyCaptains.length > 1 ? 's' : ''} nearby`
                : 'No bikes online nearby'}
            </div>
          )}

          {/* Tap-to-Set Mode Pill */}
          <div className="absolute top-3 left-3 z-10 inline-flex items-center rounded-full bg-[#FFFFFF]/95 border border-neutral-300 shadow-md p-1 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setActiveField('pickup')}
              className={`px-2.5 py-1 rounded-full transition ${
                activeField === 'pickup'
                  ? 'bg-[#16A34A] text-[#FFFFFF]'
                  : 'text-neutral-600 hover:text-[#111111]'
              }`}
            >
              Tap: Pickup
            </button>
            <button
              type="button"
              onClick={() => setActiveField('drop')}
              className={`px-2.5 py-1 rounded-full transition ${
                activeField === 'drop'
                  ? 'bg-[#111111] text-[#FFD400]'
                  : 'text-neutral-600 hover:text-[#111111]'
              }`}
            >
              Tap: Drop
            </button>
          </div>

          {/* Floating Locate Me Button */}
          <button
            type="button"
            onClick={handleUseCurrentLocation}
            disabled={isLocating}
            aria-label="Use current location"
            className="absolute bottom-4 right-4 z-[400] min-h-[44px] px-3.5 rounded-full bg-[#FFFFFF] text-[#111111] border border-neutral-300 shadow-md text-xs font-semibold flex items-center gap-1.5 hover:bg-neutral-50 active:scale-[0.98] disabled:opacity-60 transition"
          >
            {isLocating ? (
              <>
                <span
                  className="w-3.5 h-3.5 rounded-full border-2 border-[#111111] border-t-transparent animate-spin"
                  aria-hidden="true"
                />
                Locating...
              </>
            ) : (
              <>
                <span aria-hidden="true">◎</span>
                Locate
              </>
            )}
          </button>
        </section>

        {/* Bottom-Sheet Style Booking Panel */}
        <section
          aria-label="Ride booking panel"
          className="relative z-20 bg-[#FFFFFF] rounded-t-3xl border-t border-neutral-200 shadow-[0_-8px_28px_rgba(17,17,17,0.10)] px-4 pt-3 pb-6 sm:px-6"
        >
          <div className="max-w-lg mx-auto">
            {/* Sheet Drag Handle */}
            <div className="w-10 h-1.5 rounded-full bg-neutral-300 mx-auto mb-3.5" aria-hidden="true" />

            {/* Primary "Where to?" Interaction */}
            {!isWhereToOpen && !dropAddress ? (
              <button
                type="button"
                onClick={handleWhereToClick}
                className="w-full min-h-[52px] mb-4 px-4 rounded-2xl bg-[#FFD400] text-[#111111] flex items-center justify-between shadow-sm hover:brightness-95 active:scale-[0.99] transition"
              >
                <span className="flex items-center gap-3">
                  <span className="w-7 h-7 rounded-full bg-[#111111] text-[#FFD400] flex items-center justify-center text-sm font-bold">
                    →
                  </span>
                  <span className="text-base font-bold tracking-tight">
                    Where to?
                  </span>
                </span>
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[#111111]/10">
                  Book Bike
                </span>
              </button>
            ) : null}

            {/* Pickup & Destination Form */}
            <form onSubmit={handleContinue} className="space-y-3">
              <div className="flex items-start gap-2 bg-neutral-50 border border-neutral-200 rounded-2xl p-3">
                <div className="flex-1 min-w-0 space-y-3">
                  <PickupSelector
                    value={pickupAddress}
                    suggestions={pickupSuggestions}
                    onChange={(val) => {
                      setPickupAddress(val);
                      setPickupPoint(null);
                      setPickupError('');
                    }}
                    onSelectSuggestion={handleSelectPickupSuggestion}
                    onClear={() => {
                      setPickupAddress('');
                      setPickupPoint(null);
                      setPickupSuggestions([]);
                      setPickupError('');
                    }}
                    onFocus={() => setActiveField('pickup')}
                    onUseCurrentLocation={handleUseCurrentLocation}
                    isLoading={isLocating}
                    isSearching={isSearchingPickup}
                    error={pickupError}
                    inputRef={pickupInputRef}
                  />

                  <DropSelector
                    value={dropAddress}
                    suggestions={dropSuggestions}
                    onChange={(val) => {
                      setDropAddress(val);
                      setDropPoint(null);
                      setDropError('');
                    }}
                    onSelectSuggestion={handleSelectDropSuggestion}
                    onClear={() => {
                      setDropAddress('');
                      setDropPoint(null);
                      setDropSuggestions([]);
                      setDropError('');
                    }}
                    onFocus={() => {
                      setActiveField('drop');
                      setIsWhereToOpen(true);
                    }}
                    isLoading={isSearchingDrop}
                    error={dropError}
                    inputRef={destinationInputRef}
                  />
                </div>

                <button
                  type="button"
                  onClick={handleSwapLocations}
                  disabled={!pickupAddress && !dropAddress && !pickupPoint && !dropPoint}
                  aria-label="Swap pickup and destination"
                  title="Swap locations"
                  className="mt-6 min-w-[38px] min-h-[38px] rounded-xl bg-[#FFFFFF] border border-neutral-200 text-[#111111] text-sm font-bold hover:bg-neutral-100 disabled:opacity-40 transition shrink-0"
                >
                  ⇅
                </button>
              </div>

              {/* Route Distance & ETA Summary */}
              {isRouting && (
                <div className="px-3.5 py-2.5 rounded-xl bg-neutral-100 text-xs font-medium text-[#111111] flex items-center gap-2">
                  <span
                    className="w-3.5 h-3.5 rounded-full border-2 border-[#111111] border-t-transparent animate-spin"
                    aria-hidden="true"
                  />
                  Calculating route and ETA...
                </div>
              )}

              {!isRouting && routeInfo && (
                <div
                  className={`px-3.5 py-2.5 rounded-xl border text-xs ${
                    routeInfo.isFallback
                      ? 'bg-[#FFD400]/20 border-[#FFD400] text-[#111111]'
                      : 'bg-[#2563EB]/10 border-[#2563EB]/30 text-[#111111]'
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>Distance: {formatDistanceKm(routeInfo.distanceKm)}</span>
                    <span>ETA: {formatDurationMin(routeInfo.durationMin)}</span>
                  </div>
                  {routeInfo.isFallback && routeInfo.warning && (
                    <p className="mt-1 text-[11px] text-neutral-700">{routeInfo.warning}</p>
                  )}
                </div>
              )}

              {/* Empty / Info Feedback */}
              {statusMessage ? (
                <div
                  role="status"
                  className="px-3.5 py-2.5 rounded-xl bg-neutral-100 border border-neutral-200 text-xs font-medium text-[#111111]"
                >
                  {statusMessage}
                </div>
              ) : !canProceed ? (
                <div className="px-3.5 py-2.5 rounded-xl bg-[#FFD400]/15 border border-[#FFD400]/40 text-xs text-[#111111]">
                  Tap the map or search to set both <span className="font-semibold">pickup</span> and{' '}
                  <span className="font-semibold">destination</span>.
                </div>
              ) : null}

              {/* Primary Action CTA */}
              <button
                type="submit"
                disabled={!canProceed || isRouting}
                className="w-full min-h-[48px] rounded-2xl bg-[#111111] text-[#FFD400] font-bold text-sm tracking-wide flex items-center justify-center gap-2 hover:bg-neutral-800 disabled:bg-neutral-200 disabled:text-neutral-500 disabled:cursor-not-allowed transition"
              >
                Continue
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import LocationMap from '../components/LocationMap';
import OfferModal from '../components/OfferModal';
import { captainApi } from '../services/captainApi';
import { connectCaptainSocket } from '../services/captainSocket';

function getCaptainStatus(captain) {
  if (!captain) return '—';
  if (captain.activeRideId) return 'ON_TRIP';
  if (captain.isBlocked) return 'BLOCKED';
  return captain.isOnline ? 'ONLINE' : 'OFFLINE';
}

export default function CaptainHomePage() {
  const navigate = useNavigate();
  const [captain, setCaptain] = useState(null);
  const [earningsSummary, setEarningsSummary] = useState(null);
  const [position, setPosition] = useState(null);
  const [offer, setOffer] = useState(null);
  const [message, setMessage] = useState('');
  const [accepting, setAccepting] = useState(false);
  const [socketConnected, setSocketConnected] = useState(false);
  const socketRef = useRef(null);
  const latestLocationRef = useRef(null);
  const lastLocationSentAtRef = useRef(0);

  const refreshCaptain = useCallback(async () => {
    try {
      const [result, earnResult] = await Promise.all([
        captainApi.me(),
        captainApi.earnings().catch(() => null),
      ]);
      setCaptain(result.captain);
      if (earnResult) setEarningsSummary(earnResult);
      const coordinates = result.captain?.location?.coordinates;
      if (Array.isArray(coordinates) && coordinates.length === 2 && coordinates.some((coordinate) => coordinate !== 0)) {
        const location = {
          latitude: coordinates[1],
          longitude: coordinates[0],
          heading: result.captain.heading || 0,
          speed: result.captain.speed || 0,
        };
        latestLocationRef.current = location;
        setPosition(location);
      }
    } catch (error) {
      setMessage(error.message);
    }
  }, []);

  useEffect(() => { refreshCaptain(); }, [refreshCaptain]);

  const sendLocation = useCallback((socket, location, force = false) => {
    const now = Date.now();
    if (!socket.connected || (!force && now - lastLocationSentAtRef.current < 8000)) return;
    lastLocationSentAtRef.current = now;
    socket.timeout(5000).emit(
      'captain:location',
      { lat: location.latitude, lng: location.longitude, heading: location.heading || 0, speed: location.speed || 0 },
      (timeoutError, response) => {
        if (timeoutError) {
          setMessage('Location update timed out. Reconnecting to dispatch…');
        } else if (!response?.success) {
          setMessage(response?.error?.message || 'The server rejected the location update.');
        }
      }
    );
  }, []);

  useEffect(() => {
    if (!captain?.isOnline) {
      setSocketConnected(false);
      return undefined;
    }

    const socket = connectCaptainSocket();
    socketRef.current = socket;

    const handleConnect = () => {
      setSocketConnected(true);
      if (latestLocationRef.current) sendLocation(socket, latestLocationRef.current, true);
    };
    const handleDisconnect = () => {
      setSocketConnected(false);
      setMessage('Connection to dispatch was lost. Reconnecting…');
    };
    const handleConnectError = () => {
      setSocketConnected(false);
      setMessage('Could not authenticate with dispatch. Please sign in again or retry.');
    };
    const handleOffer = (incomingOffer) => {
      setMessage('');
      setOffer({
        ...incomingOffer,
        estimatedFare: incomingOffer.fare,
      });
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('offer:new', handleOffer);
    if (socket.connected) handleConnect();

    captainApi.pendingOffer()
      .then((res) => {
        if (res?.offer) handleOffer(res.offer);
      })
      .catch(() => {});

    const heartbeat = window.setInterval(() => {
      if (latestLocationRef.current && socket.connected) {
        sendLocation(socket, latestLocationRef.current, true);
      }
    }, 20000);

    return () => {
      window.clearInterval(heartbeat);
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('offer:new', handleOffer);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [captain?.isOnline, sendLocation]);

  useEffect(() => {
    if (!captain?.isOnline || !navigator.geolocation) return undefined;
    const watchId = navigator.geolocation.watchPosition(
      ({ coords }) => {
        const location = {
          latitude: coords.latitude,
          longitude: coords.longitude,
          heading: coords.heading || 0,
          speed: coords.speed || 0,
        };
        latestLocationRef.current = location;
        setPosition(location);
        const socket = socketRef.current;
        if (socket) sendLocation(socket, location);
      },
      () => setMessage('Location updates stopped. Check your browser location permission.'),
      { enableHighAccuracy: true, maximumAge: 5000 }
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [captain?.isOnline, sendLocation]);

  async function toggleOnline() {
    setMessage('');
    const nextIsOnline = !captain?.isOnline;
    if (nextIsOnline && captain?.approvalStatus !== 'APPROVED') {
      setMessage('Your application must be approved before you can go online.');
      return;
    }

    const updateAvailability = async (location = null) => {
      try {
        const result = await captainApi.setAvailability(nextIsOnline, location);
        setCaptain(result.captain);
      } catch (error) {
        setMessage(error.message);
      }
    };

    if (!nextIsOnline) {
      await updateAvailability();
      return;
    }
    if (!navigator.geolocation) {
      setMessage('Location is unavailable in this browser; you cannot go online.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const location = {
          latitude: coords.latitude,
          longitude: coords.longitude,
          heading: coords.heading || 0,
          speed: coords.speed || 0,
        };
        latestLocationRef.current = location;
        setPosition(location);
        updateAvailability(location);
      },
      () => setMessage('Location permission is needed to go online.'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  const handleOfferExpired = useCallback(() => {
    setOffer(null);
    setAccepting(false);
    setMessage('This offer expired. Please wait for another request.');
  }, []);

  function respondToOffer(eventName) {
    if (!offer || !socketRef.current?.connected || accepting) return;
    setAccepting(true);
    socketRef.current.timeout(5000).emit(
      eventName,
      { offerId: offer.offerId },
      (timeoutError, response) => {
        setAccepting(false);
        if (timeoutError) {
          setMessage('The server did not confirm your response. Check your connection and try again.');
          return;
        }
        if (!response?.success) {
          const code = response?.error?.code;
          if (code === 'OFFER_EXPIRED') {
            setOffer(null);
            setMessage('This offer expired. Please wait for another request.');
          } else {
            setMessage(response?.error?.message || 'The server rejected this offer response.');
          }
          return;
        }

        if (eventName === 'offer:decline') {
          setOffer(null);
          return;
        }

        const rideId = response.data?.ride?._id || response.data?.ride?.id;
        if (!rideId) {
          setMessage('The server accepted the offer but did not return a ride ID.');
          return;
        }
        setOffer(null);
        navigate(`/captain/ride/${rideId}`);
      }
    );
  }

  const status = getCaptainStatus(captain);
  const approvalLabel = captain?.isBlocked ? 'BLOCKED' : captain?.approvalStatus || 'LOADING';
  const mapPoints = position ? [{ ...position, title: 'Your location' }] : [];
  return (
    <main className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-bold text-gray-500">CAPTAIN HOME</p>
          <h1 className="text-3xl font-black">Hi, {captain?.name || 'Captain'}</h1>
        </div>
        <button
          type="button"
          onClick={toggleOnline}
          disabled={!captain || captain.isBlocked || status === 'ON_TRIP'}
          className={`min-h-14 min-w-40 rounded-2xl px-6 text-lg font-black ${
            captain?.isOnline ? 'bg-[#111111] text-white' : 'bg-[#FFD400] text-[#111111]'
          }`}
        >
          {captain?.isOnline ? 'Go offline' : 'Go online'}
        </button>
      </header>
      {message && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{message}</p>}
      {(captain?.approvalStatus !== 'APPROVED' || captain?.isBlocked) && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 font-semibold text-amber-900">
          Application status: {approvalLabel}. Approval is required before going online.
        </p>
      )}
      {captain?.isOnline && (
        <p role="status" className="text-sm text-gray-600">
          Dispatch connection: {socketConnected ? 'Connected' : 'Connecting…'}
        </p>
      )}
      {captain?.activeRideId && (
        <div className="rounded-2xl bg-[#111111] text-[#FFFFFF] p-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase text-[#FFD400]">Active Ride Assigned</p>
            <p className="text-sm font-semibold">Ride #{String(captain.activeRideId).slice(-6)}</p>
          </div>
          <button
            type="button"
            onClick={() => navigate(`/captain/ride/${captain.activeRideId}`)}
            className="rounded-xl bg-[#FFD400] px-4 py-2.5 text-sm font-black text-[#111111]"
          >
            Open Active Ride →
          </button>
        </div>
      )}
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl bg-white p-5"><p className="text-sm text-gray-500">Status</p><p className="mt-1 text-xl font-black">{status}</p></div>
        <div className="rounded-2xl bg-white p-5">
          <p className="text-sm text-gray-500">Wallet / Earnings</p>
          <p className="mt-1 text-xl font-black">
            {earningsSummary ? `₹${Number(earningsSummary.totalEarnings || 0).toFixed(0)}` : '₹0'}
          </p>
          <a className="text-sm underline" href="/captain/earnings">View earnings</a>
        </div>
        <div className="rounded-2xl bg-white p-5"><p className="text-sm text-gray-500">Rating</p><p className="mt-1 text-xl font-black">★ {captain?.rating ?? '—'}</p></div>
      </section>
      <section className="rounded-2xl bg-white p-4">
        <h2 className="mb-3 text-lg font-black">Your position</h2>
        <LocationMap points={mapPoints} center={position && [position.latitude, position.longitude]} />
      </section>
      <OfferModal
        offer={offer}
        accepting={accepting}
        connected={socketConnected}
        onAccept={() => respondToOffer('offer:accept')}
        onDecline={() => respondToOffer('offer:decline')}
        onExpire={handleOfferExpired}
      />
    </main>
  );
}

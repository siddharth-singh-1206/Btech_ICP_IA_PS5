import { useEffect, useState } from 'react';

export default function OfferModal({ offer, onAccept, onDecline, onExpire, accepting, connected }) {
  const [secondsLeft, setSecondsLeft] = useState(15);

  useEffect(() => {
    if (!offer) return undefined;
    const getSecondsLeft = () => offer.expiresAt
      ? Math.max(0, Math.ceil((new Date(offer.expiresAt).getTime() - Date.now()) / 1000))
      : 15;
    setSecondsLeft(getSecondsLeft());
    const interval = window.setInterval(() => setSecondsLeft(getSecondsLeft()), 1000);
    return () => window.clearInterval(interval);
  }, [offer?.offerId, offer?.expiresAt]);

  useEffect(() => {
    if (offer && secondsLeft === 0) onExpire();
  }, [offer, secondsLeft, onExpire]);

  if (!offer) return null;
  const expired = secondsLeft === 0;
  return (
    <div className="fixed inset-0 z-[1000] flex items-end justify-center bg-black/80 p-3 sm:items-center">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="offer-title"
        className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl"
      >
        <div className="mb-5 flex items-center justify-between">
          <div>
            <p className="text-sm font-bold uppercase tracking-widest text-gray-500">New ride request</p>
            <h2 id="offer-title" className="mt-1 text-2xl font-black text-[#111111]">Ride offer</h2>
          </div>
          <div className="grid h-16 w-16 place-items-center rounded-full bg-[#FFD400] text-xl font-black text-[#111111]" aria-live="polite">
            {secondsLeft}s
          </div>
        </div>
        <div className="space-y-4 rounded-2xl bg-gray-50 p-4 text-[#111111]">
          <div><p className="text-xs font-bold uppercase text-gray-500">Pickup</p><p className="font-semibold">{offer.pickup?.address || offer.pickup || 'Pickup location'}</p></div>
          <div><p className="text-xs font-bold uppercase text-gray-500">Drop</p><p className="font-semibold">{offer.drop?.address || offer.drop || 'Drop location'}</p></div>
          {offer.rider?.name && <p className="text-sm text-gray-600">Rider: {offer.rider.name}</p>}
          <div className="flex justify-between border-t border-gray-200 pt-3 text-sm">
            <span>Pickup distance: <strong>{offer.distanceToPickup ?? '—'} km</strong></span>
            <span>Estimated fare: <strong>₹{offer.fare ?? offer.estimatedFare ?? '—'}</strong></span>
          </div>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button type="button" disabled={accepting || expired || !connected} onClick={onDecline} className="min-h-14 rounded-2xl border-2 border-gray-200 text-lg font-bold text-gray-700 disabled:opacity-50">Decline</button>
          <button
            type="button"
            disabled={accepting || expired || !connected}
            onClick={onAccept}
            className="min-h-14 rounded-2xl bg-[#FFD400] text-lg font-black text-[#111111] disabled:opacity-60"
          >
            {accepting ? 'Confirming…' : expired ? 'Offer expired' : !connected ? 'Reconnecting…' : 'Accept ride'}
          </button>
        </div>
        <p className="mt-3 text-center text-xs text-gray-500">Offer expiry is enforced by the server. The countdown is only a display.</p>
      </section>
    </div>
  );
}

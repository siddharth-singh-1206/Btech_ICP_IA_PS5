import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getRideHistory, getWallet } from '../services/rideService.js';

export default function RideHistory() {
  const navigate = useNavigate();
  const [rides, setRides] = useState([]);
  const [wallet, setWallet] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  const loadData = useCallback(async (signal) => {
    setIsLoading(true);
    setError('');
    try {
      const [historyRes, walletRes] = await Promise.all([
        getRideHistory({ limit: 20 }, { signal }),
        getWallet({ signal }).catch(() => null),
      ]);
      setRides(Array.isArray(historyRes?.rides) ? historyRes.rides : []);
      if (walletRes) {
        setWallet(walletRes.wallet || null);
        setTransactions(Array.isArray(walletRes.transactions) ? walletRes.transactions : []);
      }
    } catch (err) {
      if (err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') return;
      setError(err?.message || 'Unable to load ride history.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col">
      <header className="sticky top-0 z-20 bg-[#111111] text-[#FFFFFF] px-4 py-3 shadow-sm">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate('/rider')}
            className="min-h-[38px] px-3 rounded-xl bg-white/10 text-xs font-semibold text-[#FFFFFF] hover:bg-white/20 transition"
          >
            ← Back
          </button>
          <h1 className="text-sm font-bold text-[#FFD400]">Rides &amp; Wallet</h1>
          <div className="w-14" aria-hidden="true" />
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto p-4 space-y-5">
        {wallet && (
          <section className="rounded-2xl bg-[#111111] text-[#FFFFFF] p-4 flex items-center justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-white/70 font-semibold">
                Wallet Balance
              </p>
              <p className="text-2xl font-extrabold text-[#FFD400] mt-0.5">
                ₹{Number(wallet.balance || 0).toFixed(2)}
              </p>
            </div>
            <span className="text-xs px-2.5 py-1 rounded-full bg-white/10">
              {wallet.currency || 'INR'}
            </span>
          </section>
        )}

        {isLoading && (
          <div className="py-10 text-center text-sm text-neutral-600">Loading ride history...</div>
        )}

        {error && (
          <div role="alert" className="rounded-xl border border-[#DC2626]/40 bg-[#DC2626]/5 p-4 text-xs text-[#DC2626] flex items-center justify-between">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => loadData()}
              className="px-3 py-1.5 rounded-lg bg-[#111111] text-[#FFD400] font-bold"
            >
              Retry
            </button>
          </div>
        )}

        {!isLoading && !error && (
          <section className="space-y-3">
            <h2 className="text-sm font-bold uppercase tracking-wider text-neutral-500">
              Past Rides ({rides.length})
            </h2>
            {rides.length === 0 ? (
              <div className="rounded-2xl border border-neutral-200 p-6 text-center text-sm text-neutral-500">
                No rides yet. Book your first bike ride from Rider Home.
              </div>
            ) : (
              <div className="space-y-2.5">
                {rides.map((r) => (
                  <button
                    key={r._id || r.id}
                    type="button"
                    onClick={() => navigate(`/ride/${r._id || r.id}`)}
                    className="w-full text-left rounded-2xl border border-neutral-200 p-3.5 hover:bg-neutral-50 transition space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-neutral-100">
                        {r.status}
                      </span>
                      <span className="text-sm font-extrabold">
                        ₹{Number(r.finalFare ?? r.fare ?? 0).toFixed(0)}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-700 truncate">
                      From: {r.pickup?.address || `${r.pickup?.lat}, ${r.pickup?.lng}`}
                    </p>
                    <p className="text-xs text-neutral-700 truncate">
                      To: {r.drop?.address || `${r.drop?.lat}, ${r.drop?.lng}`}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {transactions.length > 0 && (
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold uppercase tracking-wider text-neutral-500">
              Recent Wallet Transactions
            </h2>
            <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-2xl">
              {transactions.slice(0, 10).map((tx) => (
                <div key={tx._id || tx.id} className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold">{tx.description || tx.category || tx.type}</p>
                    <p className="text-neutral-500">{tx.type}</p>
                  </div>
                  <span className={`font-bold ${tx.type === 'CREDIT' ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                    {tx.type === 'CREDIT' ? '+' : '-'}₹{Number(tx.amount || 0).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

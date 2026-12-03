import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../services/api.js';

export default function RiderWallet() {
  const [balance, setBalance] = useState(0);
  const [transactions, setTransactions] = useState([]);
  const [amount, setAmount] = useState('100');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const loadWallet = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [walletRes, txRes] = await Promise.all([
        api.get('/wallet'),
        api.get('/wallet/transactions?limit=25'),
      ]);
      setBalance(walletRes?.data?.wallet?.balance ?? walletRes?.data?.balance ?? 0);
      setTransactions(txRes?.data?.transactions || txRes?.data?.items || []);
    } catch (err) {
      setError(err.message || 'Failed to load wallet');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWallet();
  }, [loadWallet]);

  async function handleTopup(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter a valid positive top-up amount');
      return;
    }
    setSubmitting(true);
    try {
      await api.post('/wallet/topup', { amount: num });
      setSuccess(`Added ₹${num} to your wallet.`);
      await loadWallet();
    } catch (err) {
      setError(err.message || 'Top-up failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <h1 className="mb-4 text-xl font-bold text-gray-900">Rider Wallet</h1>

      <div className="mb-6 rounded-lg border border-gray-200 bg-white p-5 shadow-sm">
        <p className="text-sm text-gray-500">Available Balance</p>
        <p className="mt-1 text-3xl font-bold text-gray-900">₹{loading ? '...' : balance}</p>

        <form onSubmit={handleTopup} className="mt-4 flex flex-wrap gap-2">
          <input
            type="number"
            min="1"
            step="1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-36 rounded border border-gray-300 px-3 py-2 text-sm"
            placeholder="Amount (₹)"
          />
          <button
            type="submit"
            disabled={submitting}
            className="rounded bg-[#FFD400] px-4 py-2 text-sm font-semibold text-gray-900 hover:bg-yellow-400 disabled:opacity-50"
          >
            {submitting ? 'Adding...' : 'Mock Top-Up'}
          </button>
        </form>
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
        {success && <p className="mt-2 text-sm text-green-700">{success}</p>}
      </div>

      <h2 className="mb-3 text-base font-semibold text-gray-800">Transaction Ledger</h2>
      {!loading && transactions.length === 0 ? (
        <div className="rounded border border-gray-200 bg-white p-4 text-sm text-gray-500">
          No transactions recorded yet.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b bg-gray-50 text-xs uppercase text-gray-600">
              <tr>
                <th className="px-4 py-2">Type</th>
                <th className="px-4 py-2">Direction</th>
                <th className="px-4 py-2">Amount</th>
                <th className="px-4 py-2">Balance After</th>
                <th className="px-4 py-2">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {transactions.map((tx) => (
                <tr key={tx._id || tx.id}>
                  <td className="px-4 py-2 font-medium">{tx.type}</td>
                  <td className="px-4 py-2">{tx.direction}</td>
                  <td className="px-4 py-2">₹{tx.amount}</td>
                  <td className="px-4 py-2">₹{tx.balanceAfter}</td>
                  <td className="px-4 py-2 text-xs text-gray-500">
                    {tx.createdAt ? new Date(tx.createdAt).toLocaleString() : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

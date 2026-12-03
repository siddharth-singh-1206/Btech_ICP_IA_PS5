import mongoose from 'mongoose';
import Wallet from '../models/Wallet.js';
import Transaction from '../models/Transaction.js';
import { env } from '../config/env.js';
import { isDbConnected, supportsTransactions } from '../config/db.js';
import { newLocalId, readLocalDb, writeLocalDb } from '../config/localDb.js';
import { AppError } from '../middlewares/error.middleware.js';

function roundCurrency(value) {
  return Number(Number(value).toFixed(2));
}

export async function runWithOptionalTransaction(work) {
  if (supportsTransactions()) {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await work(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  }
  return work(null);
}

export async function ensureWallet(userId, role = 'RIDER', session = null) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for wallet operations');
    }
    const db = readLocalDb();
    let wallet = db.wallets.find((w) => String(w.userId) === String(userId));
    if (!wallet) {
      const now = new Date().toISOString();
      wallet = {
        _id: newLocalId(),
        userId: String(userId),
        role,
        balance: 0,
        totalCredited: 0,
        totalDebited: 0,
        totalEarnings: 0,
        currency: 'INR',
        createdAt: now,
        updatedAt: now,
      };
      db.wallets.push(wallet);
      writeLocalDb(db);
    }
    return wallet;
  }

  const opts = {
    upsert: true,
    new: true,
    setDefaultsOnInsert: true,
    ...(session ? { session } : {}),
  };

  return Wallet.findOneAndUpdate(
    { userId },
    { $setOnInsert: { userId, role, balance: 0, currency: 'INR' } },
    opts
  );
}

export async function getWalletSummary(userId, role = 'RIDER') {
  return ensureWallet(userId, role);
}

export async function creditWallet({
  userId,
  role = 'RIDER',
  amount,
  type = 'WALLET_CREDIT',
  paymentMethod = 'SYSTEM',
  description = 'Wallet credit',
  idempotencyKey = undefined,
  rideId = null,
  riderId = null,
  captainId = null,
  captainUserId = null,
  metadata = {},
  session = null,
}) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for wallet credit');
    }
    const creditAmount = roundCurrency(amount);
    if (!Number.isFinite(creditAmount) || creditAmount <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Credit amount must be a positive number');
    }
    const db = readLocalDb();
    if (idempotencyKey && db.transactions.some((t) => t.idempotencyKey === idempotencyKey)) {
      throw new AppError(409, 'DUPLICATE_TRANSACTION', 'Duplicate wallet credit operation rejected');
    }
    let wallet = db.wallets.find((w) => String(w.userId) === String(userId));
    const now = new Date().toISOString();
    if (!wallet) {
      wallet = {
        _id: newLocalId(),
        userId: String(userId),
        role,
        balance: 0,
        totalCredited: 0,
        totalDebited: 0,
        totalEarnings: 0,
        currency: 'INR',
        createdAt: now,
        updatedAt: now,
      };
      db.wallets.push(wallet);
    }
    const balanceBefore = roundCurrency(wallet.balance);
    const balanceAfter = roundCurrency(balanceBefore + creditAmount);
    wallet.balance = balanceAfter;
    wallet.totalCredited = roundCurrency((wallet.totalCredited || 0) + creditAmount);
    if (type === 'CAPTAIN_EARNING') {
      wallet.totalEarnings = roundCurrency((wallet.totalEarnings || 0) + creditAmount);
    }
    wallet.updatedAt = now;

    const transaction = {
      _id: newLocalId(),
      userId: String(userId),
      walletId: wallet._id,
      rideId: rideId ? String(rideId) : null,
      riderId: riderId ? String(riderId) : null,
      captainId: captainId ? String(captainId) : null,
      captainUserId: captainUserId ? String(captainUserId) : null,
      type,
      direction: 'CREDIT',
      amount: creditAmount,
      balanceBefore,
      balanceAfter,
      paymentMethod,
      status: 'SUCCESS',
      idempotencyKey,
      description,
      metadata,
      createdAt: now,
    };
    db.transactions.push(transaction);
    writeLocalDb(db);
    return { wallet, transaction };
  }

  const creditAmount = roundCurrency(amount);
  if (!Number.isFinite(creditAmount) || creditAmount <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Credit amount must be a positive number');
  }

  if (idempotencyKey) {
    const existing = await Transaction.findOne({ idempotencyKey }, null, session ? { session } : {});
    if (existing) {
      throw new AppError(409, 'DUPLICATE_TRANSACTION', 'Duplicate wallet credit operation rejected');
    }
  }

  await ensureWallet(userId, role, session);

  const incFields = {
    balance: creditAmount,
    totalCredited: creditAmount,
  };
  if (type === 'CAPTAIN_EARNING') {
    incFields.totalEarnings = creditAmount;
  }

  const updatedWallet = await Wallet.findOneAndUpdate(
    { userId },
    { $inc: incFields },
    { new: true, ...(session ? { session } : {}) }
  );

  const balanceAfter = roundCurrency(updatedWallet.balance);
  const balanceBefore = roundCurrency(balanceAfter - creditAmount);

  try {
    const [transaction] = await Transaction.create(
      [
        {
          userId,
          walletId: updatedWallet._id,
          rideId,
          riderId,
          captainId,
          captainUserId,
          type,
          direction: 'CREDIT',
          amount: creditAmount,
          balanceBefore,
          balanceAfter,
          paymentMethod,
          status: 'SUCCESS',
          idempotencyKey,
          description,
          metadata,
        },
      ],
      session ? { session } : {}
    );

    return { wallet: updatedWallet, transaction };
  } catch (err) {
    if (!session) {
      const rollbackInc = {
        balance: -creditAmount,
        totalCredited: -creditAmount,
      };
      if (type === 'CAPTAIN_EARNING') {
        rollbackInc.totalEarnings = -creditAmount;
      }
      await Wallet.updateOne({ userId }, { $inc: rollbackInc });
    }
    if (err?.code === 11000) {
      throw new AppError(409, 'DUPLICATE_TRANSACTION', 'Duplicate wallet credit operation rejected');
    }
    throw err;
  }
}

export async function debitWallet({
  userId,
  role = 'RIDER',
  amount,
  type = 'WALLET_DEBIT',
  paymentMethod = 'WALLET',
  description = 'Wallet debit',
  idempotencyKey = undefined,
  rideId = null,
  riderId = null,
  captainId = null,
  captainUserId = null,
  metadata = {},
  session = null,
}) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for wallet debit');
    }
    const debitAmount = roundCurrency(amount);
    if (!Number.isFinite(debitAmount) || debitAmount <= 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Debit amount must be a positive number');
    }
    const db = readLocalDb();
    if (idempotencyKey && db.transactions.some((t) => t.idempotencyKey === idempotencyKey)) {
      throw new AppError(409, 'DUPLICATE_TRANSACTION', 'Duplicate wallet debit operation rejected');
    }
    let wallet = db.wallets.find((w) => String(w.userId) === String(userId));
    const now = new Date().toISOString();
    if (!wallet || roundCurrency(wallet.balance) < debitAmount) {
      throw new AppError(400, 'INSUFFICIENT_BALANCE', 'Insufficient wallet balance');
    }
    const balanceBefore = roundCurrency(wallet.balance);
    const balanceAfter = roundCurrency(balanceBefore - debitAmount);
    wallet.balance = balanceAfter;
    wallet.totalDebited = roundCurrency((wallet.totalDebited || 0) + debitAmount);
    wallet.updatedAt = now;

    const transaction = {
      _id: newLocalId(),
      userId: String(userId),
      walletId: wallet._id,
      rideId: rideId ? String(rideId) : null,
      riderId: riderId ? String(riderId) : null,
      captainId: captainId ? String(captainId) : null,
      captainUserId: captainUserId ? String(captainUserId) : null,
      type,
      direction: 'DEBIT',
      amount: debitAmount,
      balanceBefore,
      balanceAfter,
      paymentMethod,
      status: 'SUCCESS',
      idempotencyKey,
      description,
      metadata,
      createdAt: now,
    };
    db.transactions.push(transaction);
    writeLocalDb(db);
    return { wallet, transaction };
  }

  const debitAmount = roundCurrency(amount);
  if (!Number.isFinite(debitAmount) || debitAmount <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Debit amount must be a positive number');
  }

  if (idempotencyKey) {
    const existing = await Transaction.findOne({ idempotencyKey }, null, session ? { session } : {});
    if (existing) {
      throw new AppError(409, 'DUPLICATE_TRANSACTION', 'Duplicate wallet debit operation rejected');
    }
  }

  await ensureWallet(userId, role, session);

  const updatedWallet = await Wallet.findOneAndUpdate(
    { userId, balance: { $gte: debitAmount } },
    { $inc: { balance: -debitAmount, totalDebited: debitAmount } },
    { new: true, ...(session ? { session } : {}) }
  );

  if (!updatedWallet) {
    throw new AppError(400, 'INSUFFICIENT_BALANCE', 'Insufficient wallet balance');
  }

  const balanceAfter = roundCurrency(updatedWallet.balance);
  const balanceBefore = roundCurrency(balanceAfter + debitAmount);

  try {
    const [transaction] = await Transaction.create(
      [
        {
          userId,
          walletId: updatedWallet._id,
          rideId,
          riderId,
          captainId,
          captainUserId,
          type,
          direction: 'DEBIT',
          amount: debitAmount,
          balanceBefore,
          balanceAfter,
          paymentMethod,
          status: 'SUCCESS',
          idempotencyKey,
          description,
          metadata,
        },
      ],
      session ? { session } : {}
    );

    return { wallet: updatedWallet, transaction };
  } catch (err) {
    if (!session) {
      await Wallet.updateOne(
        { userId },
        { $inc: { balance: debitAmount, totalDebited: -debitAmount } }
      );
    }
    if (err?.code === 11000) {
      throw new AppError(409, 'DUPLICATE_TRANSACTION', 'Duplicate wallet debit operation rejected');
    }
    throw err;
  }
}

export async function getTransactionHistory({
  userId,
  page = 1,
  limit = 10,
  type,
  status,
  from,
  to,
}) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for transaction history');
    }
    const db = readLocalDb();
    let list = db.transactions.filter((t) => String(t.userId) === String(userId));
    if (type) list = list.filter((t) => t.type === type);
    if (status) list = list.filter((t) => t.status === status);
    list = [...list].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const total = list.length;
    const skip = (page - 1) * limit;
    return {
      transactions: list.slice(skip, skip + limit),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  const query = { userId };
  if (type) query.type = type;
  if (status) query.status = status;
  if (from || to) {
    query.createdAt = {};
    if (from) query.createdAt.$gte = new Date(from);
    if (to) query.createdAt.$lte = new Date(to);
  }

  const skip = (page - 1) * limit;
  const [transactions, total] = await Promise.all([
    Transaction.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Transaction.countDocuments(query),
  ]);

  return {
    transactions,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getCaptainEarnings({
  captainUserId,
  from,
  to,
  page = 1,
  limit = 10,
}) {
  if (!isDbConnected()) {
    if (env.nodeEnv === 'production') {
      throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is required for captain earnings');
    }
    const wallet = await ensureWallet(captainUserId, 'CAPTAIN');
    const db = readLocalDb();
    const allEarnings = db.transactions
      .filter((t) => String(t.captainUserId) === String(captainUserId) && t.type === 'CAPTAIN_EARNING' && t.status === 'SUCCESS')
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const total = allEarnings.length;
    const skip = (page - 1) * limit;
    const periodEarnings = roundCurrency(allEarnings.reduce((sum, t) => sum + Number(t.amount || 0), 0));
    return {
      totalEarnings: roundCurrency(wallet.totalEarnings || 0),
      walletBalance: roundCurrency(wallet.balance || 0),
      periodEarnings,
      totalCompletedRides: total,
      earnings: allEarnings.slice(skip, skip + limit),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  const wallet = await ensureWallet(captainUserId, 'CAPTAIN');

  const matchQuery = {
    captainUserId: new mongoose.Types.ObjectId(String(captainUserId)),
    type: 'CAPTAIN_EARNING',
    status: 'SUCCESS',
  };

  if (from || to) {
    matchQuery.createdAt = {};
    if (from) matchQuery.createdAt.$gte = new Date(from);
    if (to) matchQuery.createdAt.$lte = new Date(to);
  }

  const skip = (page - 1) * limit;
  const [earnings, total, aggregateTotals] = await Promise.all([
    Transaction.find(matchQuery)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('rideId', 'pickup drop distanceKm finalFare fare completedAt status')
      .lean(),
    Transaction.countDocuments(matchQuery),
    Transaction.aggregate([
      { $match: matchQuery },
      {
        $group: {
          _id: null,
          periodEarnings: { $sum: '$amount' },
          totalRides: { $sum: 1 },
        },
      },
    ]),
  ]);

  const summary = aggregateTotals[0] || { periodEarnings: 0, totalRides: 0 };

  return {
    totalEarnings: roundCurrency(wallet.totalEarnings),
    walletBalance: roundCurrency(wallet.balance),
    periodEarnings: roundCurrency(summary.periodEarnings),
    totalCompletedRides: summary.totalRides,
    earnings,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

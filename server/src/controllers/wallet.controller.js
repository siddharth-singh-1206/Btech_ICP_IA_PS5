import { AppError, sendSuccess } from '../middlewares/error.middleware.js';
import {
  creditWallet,
  debitWallet,
  getCaptainEarnings,
  getTransactionHistory,
  getWalletSummary,
} from '../services/wallet.service.js';
import { validateWalletAmountBody, validateWalletQuery } from '../validators/wallet.validator.js';

export async function getWalletHandler(req, res, next) {
  try {
    const wallet = await getWalletSummary(req.user._id, req.user.role);
    return sendSuccess(res, { wallet }, 'Wallet balance retrieved');
  } catch (err) {
    next(err);
  }
}

export async function creditWalletHandler(req, res, next) {
  try {
    const { amount, description, idempotencyKey, targetUserId } = validateWalletAmountBody(req.body);

    if (targetUserId && String(targetUserId) !== String(req.user._id) && req.user.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'You can only credit your own wallet');
    }

    const effectiveUserId = req.user.role === 'ADMIN' && targetUserId ? targetUserId : req.user._id;
    const result = await creditWallet({
      userId: effectiveUserId,
      role: req.user.role,
      amount,
      type: 'WALLET_CREDIT',
      paymentMethod: 'MOCK_ONLINE',
      description: description || 'Wallet top-up',
      idempotencyKey,
    });

    return sendSuccess(res, result, 'Wallet credited successfully', 201);
  } catch (err) {
    next(err);
  }
}

export async function debitWalletHandler(req, res, next) {
  try {
    const { amount, description, idempotencyKey, targetUserId } = validateWalletAmountBody(req.body);

    if (targetUserId && String(targetUserId) !== String(req.user._id) && req.user.role !== 'ADMIN') {
      throw new AppError(403, 'FORBIDDEN', 'You can only debit your own wallet');
    }

    const effectiveUserId = req.user.role === 'ADMIN' && targetUserId ? targetUserId : req.user._id;
    const result = await debitWallet({
      userId: effectiveUserId,
      role: req.user.role,
      amount,
      type: 'WALLET_DEBIT',
      paymentMethod: 'WALLET',
      description: description || 'Wallet debit',
      idempotencyKey,
    });

    return sendSuccess(res, result, 'Wallet debited successfully');
  } catch (err) {
    next(err);
  }
}

export async function getTransactionsHandler(req, res, next) {
  try {
    const { page, limit, type, status, from, to, targetUserId } = validateWalletQuery(req.query);
    const effectiveUserId =
      req.user.role === 'ADMIN' && targetUserId ? targetUserId : req.user._id;

    const history = await getTransactionHistory({
      userId: effectiveUserId,
      page,
      limit,
      type,
      status,
      from,
      to,
    });

    return sendSuccess(res, history, 'Transaction history retrieved');
  } catch (err) {
    next(err);
  }
}

export async function getCaptainEarningsHandler(req, res, next) {
  try {
    const { page, limit, from, to, targetUserId } = validateWalletQuery(req.query);
    const effectiveCaptainUserId =
      req.user.role === 'ADMIN' && targetUserId ? targetUserId : req.user._id;

    const earnings = await getCaptainEarnings({
      captainUserId: effectiveCaptainUserId,
      from,
      to,
      page,
      limit,
    });

    return sendSuccess(res, earnings, 'Captain earnings retrieved');
  } catch (err) {
    next(err);
  }
}

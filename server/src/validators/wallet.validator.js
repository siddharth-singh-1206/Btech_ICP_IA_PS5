import mongoose from 'mongoose';
import { AppError } from '../middlewares/error.middleware.js';
import { TRANSACTION_STATUSES, TRANSACTION_TYPES } from '../models/Transaction.js';
import { validatePaginationAndDateQuery } from './ride.validator.js';

const MAX_WALLET_TX_AMOUNT = 50000;

export function validateWalletAmountBody(body = {}) {
  const { amount, description = '', idempotencyKey, userId } = body;

  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'amount must be a positive finite number');
  }
  if (amount > MAX_WALLET_TX_AMOUNT) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `amount cannot exceed ${MAX_WALLET_TX_AMOUNT} in a single operation`
    );
  }
  if (description !== undefined && typeof description !== 'string') {
    throw new AppError(400, 'VALIDATION_ERROR', 'description must be a string');
  }
  if (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' || !idempotencyKey.trim())) {
    throw new AppError(400, 'VALIDATION_ERROR', 'idempotencyKey must be a non-empty string');
  }
  if (userId !== undefined && !mongoose.Types.ObjectId.isValid(String(userId))) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid userId');
  }

  return {
    amount: Number(amount.toFixed(2)),
    description: String(description || '').trim().slice(0, 300),
    idempotencyKey: idempotencyKey ? idempotencyKey.trim() : undefined,
    targetUserId: userId || null,
  };
}

export function validateWalletQuery(query = {}) {
  const base = validatePaginationAndDateQuery(query, TRANSACTION_STATUSES);

  let type;
  if (query.type !== undefined && query.type !== '') {
    if (!TRANSACTION_TYPES.includes(query.type)) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `type must be one of: ${TRANSACTION_TYPES.join(', ')}`
      );
    }
    type = query.type;
  }

  let targetUserId;
  if (query.userId !== undefined && query.userId !== '') {
    if (!mongoose.Types.ObjectId.isValid(String(query.userId))) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid userId');
    }
    targetUserId = query.userId;
  }

  return {
    ...base,
    type,
    targetUserId,
  };
}

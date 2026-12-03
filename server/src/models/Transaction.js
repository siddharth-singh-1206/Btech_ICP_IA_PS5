import mongoose from 'mongoose';

export const TRANSACTION_TYPES = [
  'WALLET_CREDIT',
  'WALLET_DEBIT',
  'RIDE_PAYMENT',
  'CAPTAIN_EARNING',
  'PLATFORM_COMMISSION',
  'REFUND',
];

export const TRANSACTION_DIRECTIONS = ['CREDIT', 'DEBIT', 'NEUTRAL'];
export const TRANSACTION_STATUSES = ['PENDING', 'SUCCESS', 'FAILED', 'REVERSED'];
export const TRANSACTION_METHODS = ['CASH', 'WALLET', 'MOCK_ONLINE', 'SYSTEM'];

const transactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    walletId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Wallet',
      default: null,
      index: true,
    },
    rideId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Ride',
      default: null,
      index: true,
    },
    riderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    captainId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Captain',
      default: null,
    },
    captainUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    type: {
      type: String,
      enum: TRANSACTION_TYPES,
      required: true,
      index: true,
    },
    direction: {
      type: String,
      enum: TRANSACTION_DIRECTIONS,
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: [0.01, 'Transaction amount must be positive'],
    },
    balanceBefore: {
      type: Number,
      default: null,
    },
    balanceAfter: {
      type: Number,
      default: null,
    },
    paymentMethod: {
      type: String,
      enum: TRANSACTION_METHODS,
      default: 'SYSTEM',
    },
    status: {
      type: String,
      enum: TRANSACTION_STATUSES,
      default: 'SUCCESS',
      index: true,
    },
    idempotencyKey: {
      type: String,
      default: undefined,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 300,
      default: '',
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

transactionSchema.index({ userId: 1, createdAt: -1 });
transactionSchema.index({ captainUserId: 1, type: 1, createdAt: -1 });
transactionSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });

// Prevent duplicate successful ride payments, captain earnings, or platform commissions per ride
transactionSchema.index(
  { rideId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: {
      rideId: { $type: 'objectId' },
      status: 'SUCCESS',
      type: { $in: ['RIDE_PAYMENT', 'CAPTAIN_EARNING', 'PLATFORM_COMMISSION'] },
    },
  }
);

const Transaction =
  mongoose.models.Transaction || mongoose.model('Transaction', transactionSchema);
export default Transaction;

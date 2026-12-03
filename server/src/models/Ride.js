import mongoose from 'mongoose';

export const RIDE_STATUSES = [
  'SEARCHING',
  'ASSIGNED',
  'ARRIVING',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_CAPTAIN',
];

export const PAYMENT_METHODS = ['CASH', 'WALLET', 'MOCK_ONLINE'];
export const PAYMENT_STATUSES = ['PENDING', 'PROCESSING', 'PAID', 'FAILED', 'REFUNDED'];

export const ALLOWED_RIDE_TRANSITIONS = {
  SEARCHING: ['ASSIGNED', 'CANCELLED', 'NO_CAPTAIN'],
  ASSIGNED: ['ARRIVING', 'IN_PROGRESS', 'CANCELLED'],
  ARRIVING: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_CAPTAIN: [],
};

const locationPointSchema = new mongoose.Schema(
  {
    address: { type: String, trim: true, default: '' },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
  },
  { _id: false }
);

const fareBreakdownSchema = new mongoose.Schema(
  {
    baseFare: { type: Number, default: 0 },
    distanceCharge: { type: Number, default: 0 },
    timeCharge: { type: Number, default: 0 },
    minFareApplied: { type: Boolean, default: false },
    surgeMultiplier: { type: Number, default: 1 },
    commissionRate: { type: Number, default: 0.2 },
    platformCommission: { type: Number, default: 0 },
    captainShare: { type: Number, default: 0 },
  },
  { _id: false }
);

const rideSchema = new mongoose.Schema(
  {
    riderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    captainId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Captain',
      default: null,
      index: true,
    },
    estimateId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Estimate',
      default: null,
    },
    pickup: {
      type: locationPointSchema,
      required: true,
    },
    drop: {
      type: locationPointSchema,
      required: true,
    },
    distanceKm: {
      type: Number,
      required: true,
      min: 0,
    },
    durationMin: {
      type: Number,
      default: 1,
      min: 1,
    },
    actualDistanceKm: {
      type: Number,
      default: null,
      min: 0,
    },
    actualDurationMin: {
      type: Number,
      default: null,
      min: 0,
    },
    fare: {
      type: Number,
      required: true,
      min: 0,
    },
    estimatedFare: {
      type: Number,
      required: true,
      min: 0,
    },
    finalFare: {
      type: Number,
      default: null,
      min: 0,
    },
    fareLocked: {
      type: Boolean,
      default: true,
    },
    surgeMultiplier: {
      type: Number,
      default: 1,
      min: 1,
    },
    fareBreakdown: {
      type: fareBreakdownSchema,
      default: () => ({}),
    },
    // Plain 4-digit OTP is kept only until verified/consumed so Person 1 dispatch can emit it to the rider on ASSIGNED.
    // Stripped automatically in toJSON/toObject so it is never leaked in generic API responses.
    otp: {
      type: String,
      default: null,
    },
    otpHash: {
      type: String,
      default: null,
    },
    otpExpiresAt: {
      type: Date,
      default: null,
    },
    otpAttempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    otpMaxAttempts: {
      type: Number,
      default: 5,
    },
    otpVerified: {
      type: Boolean,
      default: false,
    },
    otpVerifiedAt: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: RIDE_STATUSES,
      default: 'SEARCHING',
      index: true,
    },
    paymentMethod: {
      type: String,
      enum: PAYMENT_METHODS,
      default: 'CASH',
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: 'PENDING',
    },
    paidAt: {
      type: Date,
      default: null,
    },
    assignedAt: {
      type: Date,
      default: null,
    },
    arrivedAt: {
      type: Date,
      default: null,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    cancelledByRole: {
      type: String,
      enum: ['RIDER', 'CAPTAIN', 'ADMIN', 'SYSTEM', null],
      default: null,
    },
    cancellationReason: {
      type: String,
      trim: true,
      maxlength: 300,
      default: null,
    },
    ratingSubmitted: {
      type: Boolean,
      default: false,
    },
    captainRatingSubmitted: {
      type: Boolean,
      default: false,
    },
    shareToken: {
      type: String,
      unique: true,
      sparse: true,
      default: null,
    },
    shareTokenExpiresAt: {
      type: Date,
      default: null,
    },
    sosIncidents: [
      {
        reportedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        role: { type: String, enum: ['RIDER', 'CAPTAIN'] },
        lat: { type: Number },
        lng: { type: Number },
        note: { type: String, trim: true, maxlength: 300, default: 'Emergency SOS triggered' },
        createdAt: { type: Date, default: Date.now },
      },
    ],
    dispute: {
      status: {
        type: String,
        enum: ['NONE', 'OPEN', 'RESOLVED_REFUNDED', 'RESOLVED_REJECTED'],
        default: 'NONE',
      },
      reason: { type: String, trim: true, maxlength: 500, default: null },
      reportedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      reportedAt: { type: Date, default: null },
      resolvedAt: { type: Date, default: null },
      resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      refundAmount: { type: Number, default: 0 },
      refundTransactionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Transaction', default: null },
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.otp;
        delete ret.otpHash;
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.otp;
        delete ret.otpHash;
        delete ret.__v;
        return ret;
      },
    },
  }
);

rideSchema.index({ riderId: 1, createdAt: -1 });
rideSchema.index({ captainId: 1, createdAt: -1 });
rideSchema.index({ status: 1, createdAt: -1 });

const Ride = mongoose.models.Ride || mongoose.model('Ride', rideSchema);
export default Ride;

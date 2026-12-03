import mongoose from 'mongoose';

const pointSchema = new mongoose.Schema(
  {
    address: { type: String, trim: true, default: '' },
    lat: { type: Number, required: true, min: -90, max: 90 },
    lng: { type: Number, required: true, min: -180, max: 180 },
  },
  { _id: false }
);

const estimateSchema = new mongoose.Schema(
  {
    riderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    pickup: {
      type: pointSchema,
      required: true,
    },
    drop: {
      type: pointSchema,
      required: true,
    },
    distanceKm: {
      type: Number,
      required: true,
      min: 0,
    },
    durationMin: {
      type: Number,
      required: true,
      min: 1,
    },
    fare: {
      type: Number,
      required: true,
      min: 0,
    },
    surgeMultiplier: {
      type: Number,
      default: 1,
      min: 1,
    },
    fareBreakdown: {
      baseFare: { type: Number, default: 0 },
      distanceCharge: { type: Number, default: 0 },
      timeCharge: { type: Number, default: 0 },
      minFareApplied: { type: Boolean, default: false },
      surgeMultiplier: { type: Number, default: 1 },
      commissionRate: { type: Number, default: 0.2 },
      platformCommission: { type: Number, default: 0 },
      captainShare: { type: Number, default: 0 },
    },
    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },
    usedByRideId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Ride',
      default: null,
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

estimateSchema.index({ riderId: 1, createdAt: -1 });

const Estimate = mongoose.models.Estimate || mongoose.model('Estimate', estimateSchema);
export default Estimate;

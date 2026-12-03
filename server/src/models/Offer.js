import mongoose from 'mongoose';

export const OFFER_STATUSES = ['PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED'];

const offerSchema = new mongoose.Schema(
  {
    rideId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Ride',
      required: true,
      index: true,
    },
    captainId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Captain',
      required: true,
      index: true,
    },
    radiusKm: {
      type: Number,
      enum: [2, 4, 6],
      required: true,
    },
    distanceToPickupKm: {
      type: Number,
      required: true,
    },
    status: {
      type: String,
      enum: OFFER_STATUSES,
      default: 'PENDING',
      index: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    respondedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

offerSchema.index({ rideId: 1, captainId: 1 });
offerSchema.index({ status: 1, expiresAt: 1 });

const Offer = mongoose.models.Offer || mongoose.model('Offer', offerSchema);
export default Offer;

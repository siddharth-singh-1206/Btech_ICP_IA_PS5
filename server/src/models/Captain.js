import mongoose from 'mongoose';

const captainSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      unique: true,
      index: true,
    },
    approvalStatus: {
      type: String,
      enum: ['PENDING', 'APPROVED', 'REJECTED'],
      default: 'PENDING',
      index: true,
    },
    rejectionReason: { type: String, default: null, trim: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    isBlocked: { type: Boolean, default: false, index: true },
    isOnline: { type: Boolean, default: false, index: true },
    isAvailable: { type: Boolean, default: true, index: true },
    activeRideId: { type: mongoose.Schema.Types.ObjectId, ref: 'Ride', default: null },
    vehicleNumber: { type: String, required: true, uppercase: true, trim: true },
    vehicleModel: { type: String, required: true, trim: true },
    vehicleColour: { type: String, required: true, trim: true },
    drivingLicence: {
      fileName: { type: String, required: true, trim: true },
      contentType: { type: String, required: true, trim: true },
      dataUrl: { type: String, required: true, select: false },
    },
    location: {
      type: { type: String, enum: ['Point'], default: 'Point' },
      coordinates: { type: [Number], default: [0, 0] },
    },
    heading: { type: Number, default: 0 },
    speed: { type: Number, default: 0 },
    lastLocationAt: { type: Date, default: null },
    rating: { type: Number, min: 0, max: 5, default: null },
  },
  { timestamps: true }
);

captainSchema.index({ location: '2dsphere' });

const Captain = mongoose.models.Captain || mongoose.model('Captain', captainSchema);
export default Captain;

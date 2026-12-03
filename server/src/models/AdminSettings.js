import mongoose from 'mongoose';

const adminSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'default', unique: true },
    baseFare: { type: Number, min: 0, default: 25 },
    perKmFare: { type: Number, min: 0, default: 8 },
    perMinuteFare: { type: Number, min: 0, default: 1 },
    minimumFare: { type: Number, min: 0, default: 40 },
    captainSharePercentage: { type: Number, min: 0, max: 100, default: 80 },
    surgeCap: { type: Number, min: 1, default: 2 },
    cancellationFee: { type: Number, min: 0, default: 30 },
  },
  { timestamps: true }
);

const AdminSettings = mongoose.models.AdminSettings || mongoose.model('AdminSettings', adminSettingsSchema);
export default AdminSettings;

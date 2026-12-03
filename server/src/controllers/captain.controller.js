import Captain from '../models/Captain.js';
import { AppError, sendSuccess } from '../middlewares/error.middleware.js';
import { isDbConnected } from '../config/db.js';
import { validateOnboarding } from '../validators/captain.validator.js';
import { handleCaptainWentOffline } from '../services/dispatch.service.js';

function captainView(captain, user = captain.userId) {
  const activeRideId = captain.activeRideId ? String(captain.activeRideId) : null;
  return {
    id: String(captain._id),
    userId: String(user?._id || user),
    name: user?.name,
    email: user?.email,
    phone: user?.phone,
    approvalStatus: captain.approvalStatus,
    isBlocked: captain.isBlocked,
    isOnline: captain.isOnline,
    isAvailable: captain.isAvailable,
    activeRideId,
    status: activeRideId ? 'ON_TRIP' : captain.isBlocked ? 'BLOCKED' : captain.isOnline ? 'ONLINE' : 'OFFLINE',
    vehicleNumber: captain.vehicleNumber,
    vehicleModel: captain.vehicleModel,
    vehicleColour: captain.vehicleColour,
    location: captain.location,
    heading: captain.heading,
    speed: captain.speed,
    lastLocationAt: captain.lastLocationAt,
    rating: captain.rating,
    createdAt: captain.createdAt,
  };
}

function requireDatabase() {
  if (!isDbConnected()) {
    throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is unavailable');
  }
}

export async function onboard(req, res) {
  requireDatabase();
  const errors = validateOnboarding(req.body);
  if (Object.keys(errors).length) {
    throw new AppError(400, 'VALIDATION_ERROR', Object.values(errors).join(' '));
  }

  const existing = await Captain.exists({ userId: req.user._id });
  if (existing) throw new AppError(409, 'CAPTAIN_PROFILE_EXISTS', 'A captain profile already exists for this account');

  const { vehicleNumber, vehicleModel, vehicleColour, drivingLicence } = req.body;
  const captain = await Captain.create({
    userId: req.user._id,
    vehicleNumber: vehicleNumber.trim(),
    vehicleModel: vehicleModel.trim(),
    vehicleColour: vehicleColour.trim(),
    drivingLicence: {
      fileName: drivingLicence.fileName || 'licence-document',
      contentType: drivingLicence.contentType,
      dataUrl: drivingLicence.dataUrl,
    },
  });

  return sendSuccess(res, { captain: captainView(captain, req.user) }, 'Captain application submitted', 201);
}

export async function getMe(req, res) {
  requireDatabase();
  const captain = await Captain.findOne({ userId: req.user._id }).populate('userId', 'name email phone');
  if (!captain) throw new AppError(404, 'NOT_FOUND', 'Captain profile not found');
  return sendSuccess(res, { captain: captainView(captain, captain.userId) }, 'Captain profile');
}

export async function updateAvailability(req, res) {
  requireDatabase();
  if (typeof req.body.isOnline !== 'boolean') {
    throw new AppError(400, 'VALIDATION_ERROR', 'isOnline must be a boolean');
  }

  if (!req.body.isOnline) {
    const captain = await Captain.findOneAndUpdate(
      { userId: req.user._id },
      { $set: { isOnline: false } },
      { new: true }
    ).populate('userId', 'name email phone');
    if (!captain) throw new AppError(404, 'NOT_FOUND', 'Captain profile not found');
    await handleCaptainWentOffline(captain._id);
    return sendSuccess(res, { captain: captainView(captain, captain.userId) }, 'Captain is offline');
  }

  const captain = await Captain.findOneAndUpdate(
    {
      userId: req.user._id,
      approvalStatus: 'APPROVED',
      isBlocked: false,
      isAvailable: true,
      activeRideId: null,
    },
    { $set: { isOnline: true } },
    { new: true }
  ).populate('userId', 'name email phone');

  if (captain) {
    return sendSuccess(res, { captain: captainView(captain, captain.userId) }, 'Captain is online');
  }

  const profile = await Captain.findOne({ userId: req.user._id });
  if (!profile) throw new AppError(404, 'NOT_FOUND', 'Captain profile not found');
  if (profile.approvalStatus !== 'APPROVED' || profile.isBlocked) {
    throw new AppError(403, 'CAPTAIN_NOT_APPROVED', 'Only approved captains can go online');
  }
  throw new AppError(409, 'CAPTAIN_BUSY', 'Captain is not available for new rides');
}

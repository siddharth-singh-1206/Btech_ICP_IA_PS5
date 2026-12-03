import Captain from '../models/Captain.js';
import AdminSettings from '../models/AdminSettings.js';
import Ride from '../models/Ride.js';
import User from '../models/User.js';
import { AppError, sendSuccess } from '../middlewares/error.middleware.js';
import { isDbConnected } from '../config/db.js';

const settingFields = [
  'baseFare',
  'perKmFare',
  'perMinuteFare',
  'minimumFare',
  'captainSharePercentage',
  'surgeCap',
  'cancellationFee',
];

function requireDatabase() {
  if (!isDbConnected()) {
    throw new AppError(503, 'DB_UNAVAILABLE', 'Database connection is unavailable');
  }
}

function captainView(captain) {
  const user = captain.userId;
  const activeRideId = captain.activeRideId ? String(captain.activeRideId) : null;
  return {
    id: String(captain._id),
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
    lastLocationAt: captain.lastLocationAt,
    rating: captain.rating,
    createdAt: captain.createdAt,
  };
}

export async function listCaptains(req, res) {
  requireDatabase();
  const allowedStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'BLOCKED'];
  const query = {};
  if (req.query.approvalStatus) {
    if (!allowedStatuses.includes(req.query.approvalStatus)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid approvalStatus filter');
    }
    if (req.query.approvalStatus === 'BLOCKED') query.isBlocked = true;
    else {
      query.approvalStatus = req.query.approvalStatus;
      if (req.query.approvalStatus === 'APPROVED') query.isBlocked = false;
    }
  }
  const captains = await Captain.find(query).populate('userId', 'name email phone').sort({ createdAt: -1 });
  return sendSuccess(res, { captains: captains.map(captainView) }, 'Captain applications');
}

export async function updateCaptainApproval(req, res) {
  requireDatabase();
  const { approvalStatus } = req.body;
  if (!['APPROVED', 'REJECTED'].includes(approvalStatus)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'approvalStatus must be APPROVED or REJECTED');
  }

  const captain = await Captain.findByIdAndUpdate(
    req.params.id,
    {
      $set: {
        approvalStatus,
        isBlocked: false,
        ...(approvalStatus === 'REJECTED' ? { isOnline: false } : {}),
      },
    },
    { new: true, runValidators: true }
  ).populate('userId', 'name email phone');
  if (!captain) throw new AppError(404, 'NOT_FOUND', 'Captain not found');
  return sendSuccess(res, { captain: captainView(captain) }, 'Captain approval updated');
}

export async function setCaptainBlocked(req, res) {
  requireDatabase();
  if (typeof req.body.blocked !== 'boolean') {
    throw new AppError(400, 'VALIDATION_ERROR', 'blocked must be a boolean');
  }

  const captain = await Captain.findById(req.params.id);
  if (!captain) throw new AppError(404, 'NOT_FOUND', 'Captain not found');
  if (req.body.blocked && (captain.approvalStatus !== 'APPROVED' || captain.isBlocked)) {
    throw new AppError(409, 'CAPTAIN_NOT_APPROVED', 'Only approved captains can be blocked');
  }
  if (!req.body.blocked && !captain.isBlocked) {
    throw new AppError(409, 'CAPTAIN_NOT_BLOCKED', 'Captain is not blocked');
  }

  captain.isBlocked = req.body.blocked;
  if (req.body.blocked) captain.isOnline = false;
  await captain.save();
  await captain.populate('userId', 'name email phone');
  return sendSuccess(res, { captain: captainView(captain) }, req.body.blocked ? 'Captain blocked' : 'Captain unblocked');
}

export async function getLive(req, res) {
  requireDatabase();
  const statusQuery = req.query.status;
  const captainQuery = {};
  if (statusQuery === 'ONLINE') {
    captainQuery.isOnline = true;
    captainQuery.approvalStatus = 'APPROVED';
    captainQuery.isBlocked = false;
  }
  if (statusQuery === 'OFFLINE') {
    captainQuery.isOnline = false;
    captainQuery.activeRideId = null;
  }
  if (statusQuery === 'ON_TRIP') captainQuery.activeRideId = { $ne: null };
  if (statusQuery && !['ONLINE', 'OFFLINE', 'ON_TRIP'].includes(statusQuery)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid captain status filter');
  }

  const [captains, rides] = await Promise.all([
    Captain.find(captainQuery)
      .populate('userId', 'name email phone')
      .select('-drivingLicence')
      .lean(),
    Ride.find({ status: { $in: ['SEARCHING', 'ASSIGNED', 'ARRIVING', 'IN_PROGRESS'] } })
      .select('riderId captainId pickup drop status fare estimatedFare surgeMultiplier createdAt assignedAt')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean(),
  ]);

  return sendSuccess(
    res,
    {
      captains: captains.map(captainView),
      rides: rides.map((r) => ({ ...r, id: String(r._id) })),
      rideDataAvailable: true,
    },
    'Live captain locations and active rides'
  );
}

export async function getStats(_req, res) {
  requireDatabase();
  const [
    totalRiders,
    totalCaptains,
    approvedCaptains,
    pendingCaptains,
    onlineCaptains,
    activeRides,
    completedRides,
    cancelledRides,
    assignedRides,
  ] = await Promise.all([
    User.countDocuments({ role: 'RIDER' }),
    Captain.countDocuments(),
    Captain.countDocuments({ approvalStatus: 'APPROVED', isBlocked: false }),
    Captain.countDocuments({ approvalStatus: 'PENDING' }),
    Captain.countDocuments({ approvalStatus: 'APPROVED', isBlocked: false, isOnline: true }),
    Ride.countDocuments({ status: { $in: ['SEARCHING', 'ASSIGNED', 'ARRIVING', 'IN_PROGRESS'] } }),
    Ride.countDocuments({ status: 'COMPLETED' }),
    Ride.countDocuments({ status: 'CANCELLED' }),
    Ride.find({ assignedAt: { $ne: null } }).select('createdAt assignedAt').limit(200).lean(),
  ]);

  let averageMatchTime = 0;
  if (assignedRides.length > 0) {
    const totalSec = assignedRides.reduce((sum, r) => {
      const diff = (new Date(r.assignedAt).getTime() - new Date(r.createdAt).getTime()) / 1000;
      return sum + Math.max(0, diff);
    }, 0);
    averageMatchTime = Number((totalSec / assignedRides.length).toFixed(1));
  }

  return sendSuccess(
    res,
    {
      totalRiders,
      totalCaptains,
      approvedCaptains,
      pendingCaptains,
      onlineCaptains,
      activeRides,
      completedRides,
      cancelledRides,
      cancellations: cancelledRides,
      averageMatchTime,
    },
    'Platform statistics'
  );
}

export async function getSettings(_req, res) {
  requireDatabase();
  const settings = await AdminSettings.findOneAndUpdate(
    { key: 'default' },
    { $setOnInsert: { key: 'default' } },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  ).lean();
  return sendSuccess(res, { settings }, 'Pricing settings');
}

export async function updateSettings(req, res) {
  requireDatabase();
  const updates = {};
  for (const field of settingFields) {
    if (Object.prototype.hasOwnProperty.call(req.body, field)) {
      const value = req.body[field];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new AppError(400, 'VALIDATION_ERROR', `${field} must be a finite number`);
      }
      updates[field] = value;
    }
  }
  if (!Object.keys(updates).length) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Provide at least one pricing setting');
  }

  const invalid = Object.entries(updates).find(([field, value]) => (
    value < 0 ||
    (field === 'captainSharePercentage' && value > 100) ||
    (field === 'surgeCap' && value < 1)
  ));
  if (invalid) throw new AppError(400, 'VALIDATION_ERROR', `Invalid value for ${invalid[0]}`);

  const settings = await AdminSettings.findOneAndUpdate(
    { key: 'default' },
    { $set: updates, $setOnInsert: { key: 'default' } },
    { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
  );
  return sendSuccess(res, { settings }, 'Pricing settings updated');
}

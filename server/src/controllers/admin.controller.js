import Captain from '../models/Captain.js';
import AdminSettings from '../models/AdminSettings.js';
import Ride from '../models/Ride.js';
import User from '../models/User.js';
import { AppError, sendSuccess } from '../middlewares/error.middleware.js';
import { isDbConnected } from '../config/db.js';
import { creditWallet, runWithOptionalTransaction } from '../services/wallet.service.js';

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

export async function listSosIncidents(_req, res) {
  requireDatabase();
  const rides = await Ride.find({ 'sosIncidents.0': { $exists: true } })
    .select('riderId captainId pickup drop status sosIncidents')
    .sort({ updatedAt: -1 })
    .limit(50)
    .lean();

  const incidents = rides.flatMap((r) =>
    (r.sosIncidents || []).map((inc) => ({
      rideId: String(r._id),
      rideStatus: r.status,
      pickup: r.pickup,
      drop: r.drop,
      ...inc,
    }))
  );
  return sendSuccess(res, { incidents }, 'SOS incidents retrieved');
}

export async function listDisputes(_req, res) {
  requireDatabase();
  const rides = await Ride.find({ 'dispute.status': { $in: ['OPEN', 'RESOLVED_REFUNDED', 'RESOLVED_REJECTED'] } })
    .populate('riderId', 'name email phone')
    .select('riderId captainId pickup drop fare finalFare paymentStatus dispute completedAt')
    .sort({ 'dispute.reportedAt': -1 })
    .limit(50)
    .lean();

  return sendSuccess(
    res,
    { disputes: rides.map((r) => ({ rideId: String(r._id), ...r })) },
    'Ride disputes retrieved'
  );
}

export async function refundDispute(req, res) {
  requireDatabase();
  const { rideId } = req.params;
  const ride = await Ride.findById(rideId);
  if (!ride) throw new AppError(404, 'NOT_FOUND', 'Ride not found');
  if (!ride.dispute || ride.dispute.status !== 'OPEN') {
    throw new AppError(409, 'REFUND_NOT_ELIGIBLE', `Dispute is ${ride.dispute?.status || 'NONE'}, cannot refund`);
  }
  if (ride.paymentStatus === 'REFUNDED') {
    throw new AppError(409, 'ALREADY_REFUNDED', 'This ride has already been refunded');
  }

  const refundAmount = Number(req.body?.amount ?? ride.finalFare ?? ride.fare ?? 0);
  if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Refund amount must be positive');
  }

  const now = new Date();
  const result = await runWithOptionalTransaction(async (session) => {
    const opts = session ? { new: true, session } : { new: true };
    const updatedRide = await Ride.findOneAndUpdate(
      { _id: rideId, 'dispute.status': 'OPEN', paymentStatus: { $ne: 'REFUNDED' } },
      {
        $set: {
          paymentStatus: 'REFUNDED',
          'dispute.status': 'RESOLVED_REFUNDED',
          'dispute.resolvedAt': now,
          'dispute.resolvedBy': req.user._id,
          'dispute.refundAmount': refundAmount,
        },
      },
      opts
    );

    if (!updatedRide) {
      throw new AppError(409, 'ALREADY_REFUNDED', 'Dispute was already resolved or refunded');
    }

    const credit = await creditWallet({
      userId: updatedRide.riderId,
      role: 'RIDER',
      amount: refundAmount,
      type: 'REFUND',
      paymentMethod: 'WALLET',
      description: `Admin dispute refund for ride ${rideId}`,
      idempotencyKey: `refund_${rideId}`,
      rideId: updatedRide._id,
      riderId: updatedRide.riderId,
      session,
    });

    await Ride.updateOne(
      { _id: rideId },
      { $set: { 'dispute.refundTransactionId': credit.transaction._id } },
      session ? { session } : {}
    );

    return { ride: updatedRide, transaction: credit.transaction };
  });

  return sendSuccess(res, result, 'Dispute refunded to rider wallet');
}

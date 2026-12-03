import { Router } from 'express';
import { authenticate, authorize } from '../middlewares/auth.middleware.js';
import {
  cancelRideHandler,
  completeRideHandler,
  createRideHandler,
  createShareLinkHandler,
  estimateFareHandler,
  getPublicTrackedRideHandler,
  getRatingsHandler,
  getRideHandler,
  getRideHistoryHandler,
  markArrivingHandler,
  openDisputeHandler,
  payRideHandler,
  startRideHandler,
  submitRatingHandler,
  triggerSosHandler,
  verifyOtpHandler,
} from '../controllers/ride.controller.js';

const router = Router();

// Public read-only trip tracking (no auth required; token expires when ride ends)
router.get('/track/:token', getPublicTrackedRideHandler);

router.use(authenticate);

// Estimation & History (registered before /:rideId)
router.post('/estimate', authorize('RIDER', 'ADMIN'), estimateFareHandler);
router.get('/history', authorize('RIDER', 'CAPTAIN', 'ADMIN'), getRideHistoryHandler);

// Ride creation & lookup
router.post('/', authorize('RIDER', 'ADMIN'), createRideHandler);
router.get('/:rideId', authorize('RIDER', 'CAPTAIN', 'ADMIN'), getRideHandler);

// Ride lifecycle transitions
router.post('/:rideId/arrive', authorize('CAPTAIN'), markArrivingHandler);
router.patch('/:rideId/arrive', authorize('CAPTAIN'), markArrivingHandler);
router.post('/:rideId/verify-otp', authorize('CAPTAIN'), verifyOtpHandler);
router.post('/:rideId/start', authorize('CAPTAIN'), startRideHandler);
router.post('/:rideId/complete', authorize('CAPTAIN', 'ADMIN'), completeRideHandler);
router.post('/:rideId/cancel', authorize('RIDER', 'CAPTAIN', 'ADMIN'), cancelRideHandler);

// Payment, Ratings, Share, SOS & Disputes
router.post('/:rideId/pay', authorize('RIDER', 'CAPTAIN', 'ADMIN'), payRideHandler);
router.post('/:rideId/rating', authorize('RIDER', 'CAPTAIN'), submitRatingHandler);
router.get('/:rideId/rating', authorize('RIDER', 'CAPTAIN', 'ADMIN'), getRatingsHandler);
router.post('/:rideId/share', authorize('RIDER', 'ADMIN'), createShareLinkHandler);
router.post('/:rideId/sos', authorize('RIDER', 'CAPTAIN'), triggerSosHandler);
router.post('/:rideId/dispute', authorize('RIDER'), openDisputeHandler);

export default router;

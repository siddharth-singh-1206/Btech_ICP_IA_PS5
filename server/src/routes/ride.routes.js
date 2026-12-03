import { Router } from 'express';
import { authenticate, authorize } from '../middlewares/auth.middleware.js';
import {
  cancelRideHandler,
  completeRideHandler,
  createRideHandler,
  estimateFareHandler,
  getRatingsHandler,
  getRideHandler,
  getRideHistoryHandler,
  markArrivingHandler,
  payRideHandler,
  startRideHandler,
  submitRatingHandler,
  verifyOtpHandler,
} from '../controllers/ride.controller.js';

const router = Router();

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

// Payment & Ratings
router.post('/:rideId/pay', authorize('RIDER', 'CAPTAIN', 'ADMIN'), payRideHandler);
router.post('/:rideId/rating', authorize('RIDER', 'CAPTAIN'), submitRatingHandler);
router.get('/:rideId/rating', authorize('RIDER', 'CAPTAIN', 'ADMIN'), getRatingsHandler);

export default router;

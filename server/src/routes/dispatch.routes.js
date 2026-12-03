import { Router } from 'express';
import { authenticate, authorize } from '../middlewares/auth.middleware.js';
import {
  acceptOfferHandler,
  createMockRideHandler,
  declineOfferHandler,
  getDispatchStatusHandler,
  startRideDispatchHandler,
} from '../controllers/dispatch.controller.js';

const router = Router();

router.use(authenticate);

router.post('/rides/:rideId/start', authorize('RIDER', 'ADMIN'), startRideDispatchHandler);
router.get('/rides/:rideId/status', getDispatchStatusHandler);
router.post('/offers/:offerId/accept', authorize('CAPTAIN'), acceptOfferHandler);
router.post('/offers/:offerId/decline', authorize('CAPTAIN'), declineOfferHandler);

// Temporary mock route for testing dispatch prior to Person 2's Ride API integration
router.post('/mock-ride', authorize('RIDER', 'ADMIN'), createMockRideHandler);

export default router;

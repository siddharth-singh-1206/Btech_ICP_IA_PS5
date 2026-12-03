import { Router } from 'express';
import { authenticate, authorize } from '../middlewares/auth.middleware.js';
import { getMe, onboard, updateAvailability } from '../controllers/captain.controller.js';

const router = Router();
const asyncHandler = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

router.post('/onboard', authenticate, authorize('CAPTAIN'), asyncHandler(onboard));
router.get('/me', authenticate, authorize('CAPTAIN'), asyncHandler(getMe));
router.patch('/availability', authenticate, authorize('CAPTAIN'), asyncHandler(updateAvailability));

export default router;

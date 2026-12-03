import { Router } from 'express';
import { authenticate, authorize } from '../middlewares/auth.middleware.js';
import {
  getCaptainById,
  getLive,
  getSettings,
  getStats,
  listCaptains,
  setCaptainBlocked,
  updateCaptainApproval,
  updateSettings,
} from '../controllers/admin.controller.js';

const router = Router();
const asyncHandler = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

router.use(authenticate, authorize('ADMIN'));
router.get('/live', asyncHandler(getLive));
router.get('/stats', asyncHandler(getStats));
router.get('/settings', asyncHandler(getSettings));
router.patch('/settings', asyncHandler(updateSettings));
router.get('/captains', asyncHandler(listCaptains));
router.get('/captains/:id', asyncHandler(getCaptainById));
router.patch('/captains/:id/approval', asyncHandler(updateCaptainApproval));
router.patch('/captains/:id/block', asyncHandler(setCaptainBlocked));

export default router;

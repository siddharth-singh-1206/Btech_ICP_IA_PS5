import { Router } from 'express';
import { authenticate, authorize } from '../middlewares/auth.middleware.js';
import {
  creditWalletHandler,
  debitWalletHandler,
  getCaptainEarningsHandler,
  getTransactionsHandler,
  getWalletHandler,
} from '../controllers/wallet.controller.js';

const router = Router();

router.use(authenticate);

router.get('/', authorize('RIDER', 'CAPTAIN', 'ADMIN'), getWalletHandler);
router.post('/credit', authorize('RIDER', 'ADMIN'), creditWalletHandler);
router.post('/topup', authorize('RIDER', 'ADMIN'), creditWalletHandler);
router.post('/debit', authorize('RIDER', 'CAPTAIN', 'ADMIN'), debitWalletHandler);
router.get('/transactions', authorize('RIDER', 'CAPTAIN', 'ADMIN'), getTransactionsHandler);
router.get('/earnings', authorize('CAPTAIN', 'ADMIN'), getCaptainEarningsHandler);

export default router;

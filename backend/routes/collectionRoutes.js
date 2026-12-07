const transactional = require('../utils/transactionalHandler');
const express = require('express');
const multer = require('multer');
const path = require('path');
const asyncHandler = require('../utils/asyncHandler');
const collectionController = require('../controllers/collectionController');
const referenceController = require('../controllers/referenceController');
const { requireRole } = require('../middleware/auth');
const { ensureStagingDir, ensureUploadDir } = require('../config/uploads');

const resolvePaymentProofDir = () => (
  typeof ensureStagingDir === 'function' ? ensureStagingDir('payment-proofs') : ensureUploadDir('payment-proofs')
);

const uploadProof = multer({
  fileFilter: (req, file, callback) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isExtAllowed = ['.pdf', '.png', '.jpg', '.jpeg', '.webp'].includes(ext);
    const isMimeAllowed = /pdf|png|jpe?g|webp/i.test(file.mimetype || '') || String(file.mimetype || '').startsWith('image/');
    if (isExtAllowed && isMimeAllowed) {
      callback(null, true);
    } else {
      callback(new Error('Only PDF and image files are allowed for payment proof.'), false);
    }
  },
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  storage: multer.diskStorage({
    destination: (req, file, callback) => callback(null, resolvePaymentProofDir()),
    filename: (req, file, callback) => {
      const ext = path.extname(file.originalname || '.png').toLowerCase();
      const caseId = String(req.params.caseId || 'case').replace(/[^a-z0-9_-]/gi, '_');
      callback(null, `proof-${caseId}-${Date.now()}${ext}`);
    },
  }),
});

function paymentUploadMiddleware() {
  return (req, res, next) => {
    uploadProof.single('proofFile')(req, res, (error) => {
      if (error) {
        const publicError = new Error(error.message || 'Unable to upload payment proof file.');
        publicError.statusCode = 400;
        publicError.publicMessage = error.message;
        return next(publicError);
      }
      next();
    });
  };
}

const router = express.Router();

router.get('/', requireRole(['accountant', 'collection']), asyncHandler(referenceController.listCollections));
router.post('/list', requireRole(['accountant', 'collection']), asyncHandler(referenceController.listCollections));
router.get('/summary', requireRole(['collection']), asyncHandler(collectionController.getSummary));
router.post('/summary/fetch', requireRole(['collection']), asyncHandler(collectionController.getSummary));
router.get('/reports', requireRole(['collection']), asyncHandler(collectionController.getReports));
router.get('/:caseId/activity', requireRole(['collection']), asyncHandler(collectionController.getActivity));
router.get('/:caseId/bank-statements', requireRole(['collection']), asyncHandler(collectionController.getBankStatements));
router.get('/:caseId/documents', requireRole(['collection']), asyncHandler(collectionController.getDocuments));
router.get('/:caseId/account-aggregator-statements', requireRole(['collection']), asyncHandler(collectionController.getAccountAggregatorStatements));
router.post('/:caseId/call-log', requireRole(['collection']), asyncHandler(collectionController.createCallLog));
router.post('/:caseId/followups', requireRole(['collection']), asyncHandler(collectionController.createFollowup));
router.post('/:caseId/payment', requireRole(['collection']), paymentUploadMiddleware(), asyncHandler(transactional(collectionController.createPayment)));
router.post('/:caseId/reopen', requireRole(['collection']), asyncHandler(transactional(collectionController.reopenCase)));
router.post('/:caseId/noc/release', requireRole(['collection', 'accountant', 'superadmin', 'product-admin']), asyncHandler(collectionController.releaseNoc));
router.post('/:caseId/noc/revoke', requireRole(['collection', 'accountant', 'superadmin', 'product-admin']), asyncHandler(collectionController.revokeNoc));
router.post('/:caseId/ptp', requireRole(['collection']), asyncHandler(collectionController.createPtp));
router.patch('/:caseId/ptp/:ptpId', requireRole(['collection']), asyncHandler(collectionController.updatePtpStatus));

module.exports = router;

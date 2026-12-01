const express = require('express');
const router = express.Router();
const documentController = require('./document.controller');
const authMiddleware = require('../../middlewares/auth.middleware');
const { requireRoles, requireAdminPermission } = require('../../middlewares/role.middleware');
const upload = require('../../middlewares/upload.middleware');

// Public signed token download endpoint
router.get('/:documentId/download', documentController.downloadDocument);

router.use(authMiddleware);

router.post('/upload', upload.single('file'), documentController.uploadDocument);
router.post('/presigned-upload', documentController.getPresignedUploadUrl);
router.get('/:documentId/presigned-download', documentController.getPresignedDownloadUrl);
router.get('/:documentId/signed-url', documentController.getSignedUrl);

router.patch(
  '/:documentId/review',
  requireRoles(['OPERATOR', 'MANAGER', 'ADMIN']),
  requireAdminPermission('dossiers', 'manage'),
  documentController.reviewDocument
);
router.post(
  '/dossier/:dossierId/send-feedback',
  requireRoles(['OPERATOR', 'MANAGER', 'ADMIN']),
  requireAdminPermission('dossiers', 'manage'),
  documentController.sendFeedback
);
router.get('/dossier/:dossierId/export-checklist', documentController.exportChecklist);

// Additional (Exceptional / Ad-hoc) Document Requests
router.get('/dossier/:dossierId/additional-requests', documentController.listAdditionalDocumentRequests);
router.post(
  '/dossier/:dossierId/additional-requests',
  requireRoles(['OPERATOR', 'MANAGER', 'ADMIN']),
  requireAdminPermission('dossiers', 'manage'),
  documentController.createAdditionalDocumentRequests
);
router.patch(
  '/additional-requests/:requestId',
  requireRoles(['OPERATOR', 'MANAGER', 'ADMIN']),
  requireAdminPermission('dossiers', 'manage'),
  documentController.updateAdditionalDocumentRequest
);
router.post(
  '/additional-requests/:requestId/resend',
  requireRoles(['OPERATOR', 'MANAGER', 'ADMIN']),
  requireAdminPermission('dossiers', 'manage'),
  documentController.resendAdditionalDocumentNotification
);
router.delete(
  '/additional-requests/:requestId',
  requireRoles(['OPERATOR', 'MANAGER', 'ADMIN']),
  requireAdminPermission('dossiers', 'manage'),
  documentController.deleteAdditionalDocumentRequest
);

router.patch('/:documentId/family-sharing', documentController.toggleFamilySharing);
router.delete('/:documentId', documentController.deleteDocument);

module.exports = router;

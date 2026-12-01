const express = require('express');
const router = express.Router();
const adminController = require('./admin.controller');
const authMiddleware = require('../../middlewares/auth.middleware');
const { requireRoles, requireAdminPermission, requireAnyAdminPermission } = require('../../middlewares/role.middleware');

router.use(authMiddleware);
router.use(requireRoles(['OPERATOR', 'MANAGER', 'ADMIN']));

router.get(
  '/search',
  requireAnyAdminPermission([
    ['dossiers', 'view'],
    ['appointments', 'view'],
    ['users', 'view'],
    ['promo_codes', 'view'],
    ['destinations', 'view'],
  ]),
  adminController.globalSearch
);
router.get('/metrics', requireAdminPermission('dashboard', 'view'), adminController.getDashboardMetrics);
router.get('/analytics', requireAdminPermission('dashboard', 'view'), adminController.getDashboardAnalytics);
router.get('/dossiers', requireAdminPermission('dossiers', 'view'), adminController.getAllDossiers);
router.patch('/dossier/:dossierId/decision', requireAdminPermission('dossiers', 'manage'), adminController.updateDossierDecision);

// Financial Management
router.get('/agent-payouts', requireAdminPermission('financials', 'view'), adminController.getAgentPayouts);
router.patch('/agent-payouts/:payoutId', requireAdminPermission('financials', 'manage'), adminController.updateAgentPayoutStatus);
router.get('/bank-slips', requireAdminPermission('financials', 'view'), adminController.getBankSlips);
router.get('/bank-slips/:receiptId/file', requireAdminPermission('financials', 'view'), adminController.getBankSlipFile);
router.patch('/bank-slips/:receiptId/review', requireAdminPermission('financials', 'manage'), adminController.reviewBankSlip);
router.get('/wallets', requireAdminPermission('financials', 'view'), adminController.getUserWallets);
router.post('/wallets/:userId/adjust', requireAdminPermission('financials', 'manage'), adminController.adjustUserWallet);

// Audit Logs
router.get('/audit-logs', requireAdminPermission('audit_logs', 'view'), adminController.getAuditLogs);

// System Configuration & Settings
router.get('/settings', requireAdminPermission('settings', 'view'), adminController.getSettings);
router.patch('/settings', requireAdminPermission('settings', 'manage'), adminController.updateSettings);
router.get('/pricing-catalog', requireAdminPermission('settings', 'view'), adminController.getPricingCatalog);
router.put('/pricing-catalog', requireAdminPermission('settings', 'manage'), adminController.savePricingCatalog);
router.patch('/pricing-catalog', requireAdminPermission('settings', 'manage'), adminController.savePricingCatalog);
router.post('/countries', requireAdminPermission('settings', 'manage'), adminController.saveCountry);
router.post('/categories', requireAdminPermission('settings', 'manage'), adminController.saveVisaCategory);
router.post('/slots', requireAdminPermission('settings', 'manage'), adminController.saveTimeSlot);

// System Diagnostics & Background Cron Monitor
router.get('/integrations/health', requireAdminPermission('financials', 'view'), adminController.getIntegrationsHealth);
router.get('/cron-monitor', requireAdminPermission('financials', 'view'), adminController.getCronMonitorStatus);

module.exports = router;

const express = require('express');
const promoController = require('./promo.controller');
const authMiddleware = require('../../middlewares/auth.middleware');
const { requireRoles, requireAdminPermission } = require('../../middlewares/role.middleware');

// Portal User Router: /api/v1/promocodes
const portalPromoRouter = express.Router();
portalPromoRouter.use(authMiddleware);
portalPromoRouter.post('/validate', promoController.validatePromo);

// Admin Router: /api/v1/admin/promocodes
const adminPromoRouter = express.Router();
adminPromoRouter.use(authMiddleware);
adminPromoRouter.use(requireRoles(['OPERATOR', 'MANAGER', 'ADMIN']));

adminPromoRouter.get('/', requireAdminPermission('promo_codes', 'view'), promoController.listAdminPromos);
adminPromoRouter.get('/analytics', requireAdminPermission('promo_codes', 'view'), promoController.getAdminPromoAnalytics);
adminPromoRouter.post('/export/preview', requireAdminPermission('promo_codes', 'view'), promoController.previewAdminPromoExport);
adminPromoRouter.post('/export', requireAdminPermission('promo_codes', 'view'), promoController.exportAdminPromoReport);
adminPromoRouter.get('/:id', requireAdminPermission('promo_codes', 'view'), promoController.getAdminPromoDetail);
adminPromoRouter.get('/:id/redemptions', requireAdminPermission('promo_codes', 'view'), promoController.getAdminPromoRedemptions);

adminPromoRouter.post('/', requireAdminPermission('promo_codes', 'manage'), promoController.createAdminPromo);
adminPromoRouter.patch('/:id', requireAdminPermission('promo_codes', 'manage'), promoController.updateAdminPromo);
adminPromoRouter.patch('/:id/status', requireAdminPermission('promo_codes', 'manage'), promoController.toggleAdminPromoStatus);
adminPromoRouter.delete('/:id', requireAdminPermission('promo_codes', 'manage'), promoController.deleteAdminPromo);

module.exports = {
  portalPromoRouter,
  adminPromoRouter,
};

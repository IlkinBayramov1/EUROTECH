const serviceService = require('./service.service');
const ApiResponse = require('../../core/api.response');

async function getServiceCatalog(req, res) {
  try {
    const result = await serviceService.getServiceCatalog();
    return ApiResponse.success(
      res,
      {
        catalog: result.catalog,
        services: result.services,
        packages: result.packages,
        baseFees: result.baseFees,
        exchangeRate: result.exchangeRate,
        currency: result.currency,
      },
      'Service catalog retrieved successfully'
    );
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function updateDossierPackage(req, res) {
  try {
    const { dossierId } = req.params;
    const { packageId, groupBatchId } = req.body;
    const result = await serviceService.updateDossierPackage({
      dossierId: dossierId !== 'batch' ? dossierId : null,
      groupBatchId: groupBatchId || (dossierId === 'batch' ? req.body.batchId : null),
      packageId,
      user: req.user,
    });
    return ApiResponse.success(res, result, `Payment package updated to ${result.package?.name || packageId}`);
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function upgradeDossierPackage(req, res) {
  try {
    const { dossierId } = req.params;
    const { packageId, paymentMethod, promoCode, idempotencyKey } = req.body || {};
    const result = await serviceService.upgradeDossierPackage({
      dossierId,
      packageId,
      paymentMethod: paymentMethod || 'WALLET',
      promoCode: promoCode || null,
      idempotencyKey: idempotencyKey || null,
      user: req.user,
    });
    return ApiResponse.success(
      res,
      result,
      result?.zeroDueSettled
        ? `Package upgraded to ${result.package?.name || packageId}`
        : String(paymentMethod || 'WALLET').toUpperCase() === 'CARD'
          ? 'Payment intent created for package upgrade'
          : `Package upgraded to ${result.package?.name || packageId}`,
      201
    );
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function addService(req, res) {
  try {
    const { dossierId, applicantId, serviceType, metadataJson } = req.body;
    const service = await serviceService.addServiceToDossier({
      dossierId,
      applicantId,
      serviceType,
      metadataJson,
      user: req.user,
    });

    return ApiResponse.success(res, { service }, 'Service added successfully', 201);
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function checkoutServices(req, res) {
  try {
    const { dossierId, items, paymentMethod } = req.body;
    const result = await serviceService.checkoutServices({
      dossierId,
      user: req.user,
      items,
      paymentMethod: paymentMethod || null,
    });

    return ApiResponse.success(res, result, result.message || 'Services staged for payment', 201);
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function purchaseServices(req, res) {
  try {
    const { dossierId, items, paymentMethod, promoCode, idempotencyKey } = req.body || {};
    const result = await serviceService.purchaseAddonServices({
      dossierId,
      user: req.user,
      items,
      paymentMethod: paymentMethod || 'WALLET',
      promoCode: promoCode || null,
      idempotencyKey: idempotencyKey || null,
    });

    return ApiResponse.success(
      res,
      result,
      result?.zeroDueSettled
        ? 'Services activated successfully'
        : String(paymentMethod || 'WALLET').toUpperCase() === 'CARD'
          ? 'Payment intent created for selected services'
          : 'Services purchased and activated successfully',
      201
    );
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function removeService(req, res) {
  try {
    const { serviceId } = req.params;
    const result = await serviceService.removeServiceFromDossier(serviceId, req.user);

    return ApiResponse.success(res, result, 'Service removed successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

module.exports = {
  getServiceCatalog,
  updateDossierPackage,
  upgradeDossierPackage,
  addService,
  checkoutServices,
  purchaseServices,
  removeService,
};

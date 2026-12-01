const corporateService = require('./corporate.service');
const ApiResponse = require('../../core/api.response');

async function createBatch(req, res, next) {
  try {
    const batch = await corporateService.createBatch({
      userId: req.user.id,
      ...req.body,
    });
    return ApiResponse.success(res, { batch }, 'Corporate employee batch created successfully', 201);
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getBatches(req, res, next) {
  try {
    const batches = await corporateService.getCorporateBatches(req.user.id);
    return ApiResponse.success(res, { batches }, 'Corporate batches retrieved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function generateDelegationLink(req, res, next) {
  try {
    const { employeeId } = req.params;
    const { batchId } = req.body;
    const result = await corporateService.generateDelegationLink({
      corporateUserId: req.user.id,
      employeeId,
      batchId,
    });
    return ApiResponse.success(res, result, 'Delegation link generated successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getDelegationProfile(req, res, next) {
  try {
    const { token, batchId } = req.query;
    const profile = await corporateService.getDelegationProfile(token, batchId || null);
    return ApiResponse.success(res, { profile }, 'Delegation profile retrieved');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getEmployees(req, res, next) {
  try {
    const { search } = req.query;
    const employees = await corporateService.getEmployeeDirectory(req.user.id, search);
    return ApiResponse.success(res, { employees }, 'Employee directory retrieved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function addEmployee(req, res, next) {
  try {
    const employee = await corporateService.addEmployeeToDirectory({
      corporateUserId: req.user.id,
      ...req.body,
    });
    return ApiResponse.success(res, { employee }, 'Employee added to directory', 201);
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function generateInvoice(req, res, next) {
  try {
    const { batchId } = req.params;
    const { amount } = req.body;
    const result = await corporateService.generateProformaInvoice({
      batchId,
      corporateUserId: req.user.id,
      amount,
    });
    return ApiResponse.success(res, result, 'Proforma invoice generated successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function payWithWallet(req, res, next) {
  try {
    const { batchId } = req.params;
    const { amount, promoCode, source } = req.body || {};
    const result = await corporateService.payBatchWithWallet({
      batchId,
      corporateUserId: req.user.id,
      userRole: req.user.role,
      amount,
      promoCode: promoCode || null,
      source: source || null,
    });
    return ApiResponse.success(res, result, 'Batch paid from corporate wallet successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getInvoices(req, res, next) {
  try {
    const invoices = await corporateService.getCorporateInvoices(req.user.id);
    return ApiResponse.success(res, { invoices }, 'Corporate invoices retrieved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function remindEmployee(req, res, next) {
  try {
    const result = await corporateService.remindEmployee(req.user.id, req.params.employeeId);
    return ApiResponse.success(res, result, result.message);
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function topupWallet(req, res, next) {
  try {
    const { amount, currency, method, reference, promoCode } = req.body || {};
    if (promoCode && String(promoCode).trim()) {
      return ApiResponse.error(res, 'Promo codes cannot be applied to wallet top-up deposits.', 400);
    }
    const result = await corporateService.topupCorporateWallet({
      corporateUserId: req.user.id,
      amount,
      currency: currency || 'EUR',
      method,
      reference,
    });
    return ApiResponse.success(res, result, 'Corporate wallet balance topped up successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function submitBatch(req, res, next) {
  try {
    const result = await corporateService.submitBatch(req.user.id, req.params.batchId);
    return ApiResponse.success(res, result, 'Batch submitted for processing successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function saveEmployeeForm(req, res, next) {
  try {
    const result = await corporateService.saveEmployeeFormInBatch(
      req.user.id,
      req.params.batchId,
      req.params.employeeId,
      req.body.formData || req.body
    );
    return ApiResponse.success(res, result, 'Employee application form saved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getInvoicePdf(req, res, next) {
  try {
    const result = await corporateService.getInvoicePdf(req.user.id, req.params.invoiceId);
    return ApiResponse.success(res, result, 'Invoice PDF retrieved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function updateBatch(req, res, next) {
  try {
    const result = await corporateService.updateCorporateBatch(req.user.id, req.params.batchId, req.body);
    return ApiResponse.success(res, result, 'Batch updated successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function deleteBatch(req, res, next) {
  try {
    const result = await corporateService.deleteCorporateBatch(req.user.id, req.params.batchId);
    return ApiResponse.success(res, result, 'Batch deleted successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function updateEmployee(req, res, next) {
  try {
    const employee = await corporateService.updateCorporateEmployee({
      corporateUserId: req.user.id,
      employeeId: req.params.employeeId,
      data: req.body,
    });
    return ApiResponse.success(res, { employee }, 'Employee updated successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function deleteEmployee(req, res, next) {
  try {
    const result = await corporateService.deleteCorporateEmployee({
      corporateUserId: req.user.id,
      employeeId: req.params.employeeId,
    });
    return ApiResponse.success(res, result, 'Employee deleted from directory successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getWallet(req, res, next) {
  try {
    const wallet = await corporateService.getCorporateWallet(req.user.id);
    return ApiResponse.success(res, { wallet }, 'Corporate wallet retrieved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getDashboardStats(req, res, next) {
  try {
    const data = await corporateService.getCorporateDashboardStats(req.user.id);
    return ApiResponse.success(res, data, 'Corporate dashboard statistics retrieved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getCorporateAnalytics(req, res, next) {
  try {
    const { range = '30D', batchStatus = 'ALL' } = req.query || {};
    const analytics = await corporateService.getCorporateExecutiveAnalytics(req.user.id, {
      range,
      batchStatus,
    });
    return ApiResponse.success(res, { analytics }, 'Corporate executive analytics retrieved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getBatchById(req, res, next) {
  try {
    const isStaff = ['ADMIN', 'MANAGER', 'OPERATOR'].includes(req.user.role);
    const batch = await corporateService.getCorporateBatchById(req.params.batchId, req.user.id, isStaff);
    return ApiResponse.success(res, { batch }, 'Corporate batch retrieved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function submitDelegationForm(req, res, next) {
  try {
    const { token, batchId, passportNumber, dob, passportExpiry, phone, vcmsAnswers, formDataJson } = req.body;
    const result = await corporateService.submitDelegationForm({
      token,
      batchId: batchId || null,
      passportNumber,
      dob,
      passportExpiry,
      phone,
      vcmsAnswers,
      formDataJson,
    });
    return ApiResponse.success(res, result, 'Employee delegation form submitted successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function uploadDelegationDocument(req, res, next) {
  try {
    const {
      token,
      batchId,
      requiredDocumentType,
      purposeDocumentConfigId,
      globalDocumentCode,
      additionalDocumentRequestId,
    } = req.body || {};
    const result = await corporateService.uploadDelegationDocument({
      token: token || req.query?.token,
      batchId: batchId || req.query?.batchId || null,
      requiredDocumentType,
      purposeDocumentConfigId,
      globalDocumentCode,
      additionalDocumentRequestId,
      file: req.file,
    });
    return ApiResponse.success(res, result, 'Document uploaded successfully', 201);
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getDepartments(req, res, next) {
  try {
    const departments = await corporateService.getCorporateDepartments(req.user.id);
    return ApiResponse.success(res, { departments }, 'Corporate departments retrieved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function createDepartment(req, res, next) {
  try {
    const department = await corporateService.createCorporateDepartment(req.user.id, req.body);
    return ApiResponse.success(res, { department }, 'Department created successfully', 201);
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function updateDepartment(req, res, next) {
  try {
    const department = await corporateService.updateCorporateDepartment(
      req.user.id,
      req.params.departmentId,
      req.body
    );
    return ApiResponse.success(res, { department }, 'Department updated successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function deleteDepartment(req, res, next) {
  try {
    const result = await corporateService.deleteCorporateDepartment(
      req.user.id,
      req.params.departmentId
    );
    return ApiResponse.success(res, result, 'Department deleted successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getPassportRadar(req, res, next) {
  try {
    const radar = await corporateService.getPassportRadar(req.user.id);
    return ApiResponse.success(res, radar, 'Consular passport expiry radar retrieved successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function getGuaranteeLetterPdf(req, res, next) {
  try {
    const result = await corporateService.getGuaranteeLetterPdf({
      corporateUserId: req.user.id,
      employeeId: req.params.employeeId,
    });
    return ApiResponse.success(res, result, 'Corporate guarantee letter generated successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function addEmployeeToBatch(req, res, next) {
  try {
    const result = await corporateService.addEmployeeToBatch(
      req.user.id,
      req.params.batchId,
      req.body
    );
    return ApiResponse.success(res, result, 'Employee added to batch successfully', 201);
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function removeEmployeeFromBatch(req, res, next) {
  try {
    const result = await corporateService.removeEmployeeFromBatch(
      req.user.id,
      req.params.batchId,
      req.params.employeeId
    );
    return ApiResponse.success(res, result, 'Employee removed from batch successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

module.exports = {
  getCorporateAnalytics,
  createBatch,
  getBatches,
  getBatchById,
  updateBatch,
  deleteBatch,
  addEmployeeToBatch,
  removeEmployeeFromBatch,
  generateDelegationLink,
  getDelegationProfile,
  submitDelegationForm,
  uploadDelegationDocument,
  getEmployees,
  addEmployee,
  updateEmployee,
  deleteEmployee,
  generateInvoice,
  payWithWallet,
  getInvoices,
  remindEmployee,
  topupWallet,
  getWallet,
  getDashboardStats,
  submitBatch,
  saveEmployeeForm,
  getInvoicePdf,
  getDepartments,
  createDepartment,
  updateDepartment,
  deleteDepartment,
  getPassportRadar,
  getGuaranteeLetterPdf,
};


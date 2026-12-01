const express = require('express');
const router = express.Router();
const corporateController = require('./corporate.controller');
const authMiddleware = require('../../middlewares/auth.middleware');
const { requireRoles } = require('../../middlewares/role.middleware');
const upload = require('../../middlewares/upload.middleware');

// Public guest delegation profile, form submit & document upload routes
router.get('/delegation/profile', corporateController.getDelegationProfile);
router.post('/delegation/submit', corporateController.submitDelegationForm);
router.post('/delegation/upload', upload.single('file'), corporateController.uploadDelegationDocument);

// Protected Corporate HR routes
router.use(authMiddleware);
router.use(requireRoles(['CORPORATE_HR', 'CORPORATE', 'ADMIN', 'MANAGER']));

router.get('/analytics', corporateController.getCorporateAnalytics);
router.get('/dashboard/stats', corporateController.getDashboardStats);
router.get('/wallet', corporateController.getWallet);

router.post('/batches', corporateController.createBatch);
router.get('/batches', corporateController.getBatches);
router.get('/batches/:batchId', corporateController.getBatchById);
router.patch('/batches/:batchId', corporateController.updateBatch);
router.delete('/batches/:batchId', corporateController.deleteBatch);
router.post('/batches/:batchId/employees', corporateController.addEmployeeToBatch);
router.delete('/batches/:batchId/employees/:employeeId', corporateController.removeEmployeeFromBatch);
router.post('/batches/:batchId/submit', corporateController.submitBatch);
router.patch('/batches/:batchId/employees/:employeeId/form', corporateController.saveEmployeeForm);
router.post('/employees/:employeeId/delegation-link', corporateController.generateDelegationLink);
router.post('/employees/:employeeId/remind', corporateController.remindEmployee);

router.get('/employees', corporateController.getEmployees);
router.post('/employees', corporateController.addEmployee);
router.patch('/employees/:employeeId', corporateController.updateEmployee);
router.delete('/employees/:employeeId', corporateController.deleteEmployee);
router.get('/employees/:employeeId/guarantee-letter-pdf', corporateController.getGuaranteeLetterPdf);

router.get('/departments', corporateController.getDepartments);
router.post('/departments', corporateController.createDepartment);
router.patch('/departments/:departmentId', corporateController.updateDepartment);
router.delete('/departments/:departmentId', corporateController.deleteDepartment);

router.get('/expiry-radar', corporateController.getPassportRadar);

router.post('/wallet/topup', corporateController.topupWallet);
router.post('/batches/:batchId/invoice', corporateController.generateInvoice);
router.post('/batches/:batchId/pay-wallet', corporateController.payWithWallet);
router.get('/invoices', corporateController.getInvoices);
router.get('/invoices/:invoiceId/pdf', corporateController.getInvoicePdf);

module.exports = router;



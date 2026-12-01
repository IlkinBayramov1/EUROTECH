const express = require('express');
const vcmsController = require('./vcms.controller');
const authMiddleware = require('../../middlewares/auth.middleware');
const { requireRoles, requireAdminPermission, requireAnyAdminPermission } = require('../../middlewares/role.middleware');

// ============================================================================
// ADMIN VCMS & APPOINTMENT ROUTER (/api/v1/admin/vcms/* & /api/v1/admin/*)
// ============================================================================
const adminVcmsRouter = express.Router();
adminVcmsRouter.use(authMiddleware);
adminVcmsRouter.use(requireRoles(['ADMIN', 'MANAGER', 'OPERATOR']));

// 1. Destinations, Visa Types & Purposes
adminVcmsRouter.get(
  '/destinations',
  requireAnyAdminPermission([
    ['destinations', 'view'],
    ['promo_codes', 'view'],
    ['dossiers', 'view'],
    ['appointments', 'view'],
  ]),
  vcmsController.listDestinations
);
adminVcmsRouter.post('/destinations', requireAdminPermission('destinations', 'manage'), vcmsController.createCountry);
adminVcmsRouter.get('/destinations/:countryId', requireAdminPermission('destinations', 'view'), vcmsController.getCountryDetail);
adminVcmsRouter.patch('/destinations/:countryId', requireAdminPermission('destinations', 'manage'), vcmsController.updateCountry);
adminVcmsRouter.delete('/destinations/:countryId', requireAdminPermission('destinations', 'manage'), vcmsController.deleteCountry);

adminVcmsRouter.post('/destinations/:countryId/visa-types', requireAdminPermission('destinations', 'manage'), vcmsController.createVisaType);
adminVcmsRouter.patch('/visa-types/:visaTypeId', requireAdminPermission('destinations', 'manage'), vcmsController.updateVisaType);
adminVcmsRouter.delete('/visa-types/:visaTypeId', requireAdminPermission('destinations', 'manage'), vcmsController.deleteVisaType);

adminVcmsRouter.post('/visa-types/:visaTypeId/purposes', requireAdminPermission('destinations', 'manage'), vcmsController.createVisaPurpose);
adminVcmsRouter.patch('/purposes/:purposeId', requireAdminPermission('destinations', 'manage'), vcmsController.updateVisaPurpose);
adminVcmsRouter.delete('/purposes/:purposeId', requireAdminPermission('destinations', 'manage'), vcmsController.deleteVisaPurpose);
adminVcmsRouter.post('/purposes/:purposeId/duplicate', requireAdminPermission('destinations', 'manage'), vcmsController.duplicateVisaPurpose);
adminVcmsRouter.get('/purposes/:purposeId/workspace', requireAdminPermission('destinations', 'view'), vcmsController.getPurposeWorkspace);

// 2. Central Question Pool & Purpose Question Configurations
adminVcmsRouter.get('/question-pool', requireAdminPermission('destinations', 'view'), vcmsController.listQuestionPool);
adminVcmsRouter.post('/question-pool', requireAdminPermission('destinations', 'manage'), vcmsController.createGlobalQuestion);
adminVcmsRouter.patch('/question-pool/:questionId', requireAdminPermission('destinations', 'manage'), vcmsController.updateGlobalQuestion);
adminVcmsRouter.post('/question-pool/:questionId/duplicate', requireAdminPermission('destinations', 'manage'), vcmsController.duplicateGlobalQuestion);

adminVcmsRouter.post('/purposes/:purposeId/categories', requireAdminPermission('destinations', 'manage'), vcmsController.createQuestionCategory);
adminVcmsRouter.patch('/purposes/:purposeId/categories/reorder', requireAdminPermission('destinations', 'manage'), vcmsController.reorderQuestionCategories);
adminVcmsRouter.post('/purposes/:purposeId/questions/attach', requireAdminPermission('destinations', 'manage'), vcmsController.attachQuestionsFromPool);
adminVcmsRouter.post('/purposes/:purposeId/questions/create-and-attach', requireAdminPermission('destinations', 'manage'), vcmsController.createAndAttachQuestion);
adminVcmsRouter.patch('/purpose-questions/:configId', requireAdminPermission('destinations', 'manage'), vcmsController.updatePurposeQuestionConfig);
adminVcmsRouter.patch('/purposes/:purposeId/questions/reorder', requireAdminPermission('destinations', 'manage'), vcmsController.reorderPurposeQuestions);
adminVcmsRouter.delete('/purpose-questions/:configId', requireAdminPermission('destinations', 'manage'), vcmsController.detachPurposeQuestion);

// 3. Central Document Pool & Purpose Document Configurations
adminVcmsRouter.get('/document-categories', requireAdminPermission('destinations', 'view'), vcmsController.listDocumentCategories);
adminVcmsRouter.get('/document-pool', requireAdminPermission('destinations', 'view'), vcmsController.listDocumentPool);
adminVcmsRouter.post('/document-pool', requireAdminPermission('destinations', 'manage'), vcmsController.createGlobalDocument);
adminVcmsRouter.patch('/document-pool/:documentId', requireAdminPermission('destinations', 'manage'), vcmsController.updateGlobalDocument);

adminVcmsRouter.post('/purposes/:purposeId/documents/attach', requireAdminPermission('destinations', 'manage'), vcmsController.attachDocumentsFromPool);
adminVcmsRouter.post('/purposes/:purposeId/documents/create-and-attach', requireAdminPermission('destinations', 'manage'), vcmsController.createAndAttachDocument);
adminVcmsRouter.patch('/purpose-documents/:configId', requireAdminPermission('destinations', 'manage'), vcmsController.updatePurposeDocumentConfig);
adminVcmsRouter.patch('/purposes/:purposeId/documents/reorder', requireAdminPermission('destinations', 'manage'), vcmsController.reorderPurposeDocuments);
adminVcmsRouter.delete('/purpose-documents/:configId', requireAdminPermission('destinations', 'manage'), vcmsController.detachPurposeDocument);

// 4. Visa Application Centres, Embassies & Locations
adminVcmsRouter.get('/visa-offices', requireAdminPermission('destinations', 'view'), vcmsController.listVisaOffices);
adminVcmsRouter.post('/visa-centres', requireAdminPermission('destinations', 'manage'), vcmsController.saveVisaCentre);
adminVcmsRouter.patch('/visa-centres/:id', requireAdminPermission('destinations', 'manage'), vcmsController.saveVisaCentre);
adminVcmsRouter.post('/embassies', requireAdminPermission('destinations', 'manage'), vcmsController.saveEmbassy);
adminVcmsRouter.patch('/embassies/:id', requireAdminPermission('destinations', 'manage'), vcmsController.saveEmbassy);

// 5. Publish, Version Control, Rollback, Import & Export
adminVcmsRouter.post('/destinations/:countryId/publish', requireAdminPermission('destinations', 'manage'), vcmsController.publishCountry);
adminVcmsRouter.post('/destinations/:countryId/versions/:versionId/rollback', requireAdminPermission('destinations', 'manage'), vcmsController.rollbackCountryVersion);
adminVcmsRouter.post('/import/questions', requireAdminPermission('destinations', 'manage'), vcmsController.importQuestions);
adminVcmsRouter.get('/export/purpose/:purposeId', requireAdminPermission('destinations', 'view'), vcmsController.exportPurpose);

// 6. Appointment Management (8 Sub-sections)
adminVcmsRouter.get('/appointments/providers', requireAdminPermission('appointments', 'view'), vcmsController.listAppointmentProviders);
adminVcmsRouter.post('/appointments/providers', requireAdminPermission('appointments', 'manage'), vcmsController.saveAppointmentProvider);
adminVcmsRouter.patch('/appointments/providers/:providerId', requireAdminPermission('appointments', 'manage'), vcmsController.saveAppointmentProvider);
adminVcmsRouter.put('/appointments/providers/:providerId/visa-mappings', requireAdminPermission('appointments', 'manage'), vcmsController.updateProviderVisaMappings);

adminVcmsRouter.get('/appointments/schedules', requireAdminPermission('appointments', 'view'), vcmsController.listAppointmentSchedules);
adminVcmsRouter.post('/appointments/schedules', requireAdminPermission('appointments', 'manage'), vcmsController.createOrUpdateSchedule);
adminVcmsRouter.patch('/appointments/schedules/:scheduleId', requireAdminPermission('appointments', 'manage'), vcmsController.createOrUpdateSchedule);
adminVcmsRouter.post('/appointments/schedules/:scheduleId/preview', requireAdminPermission('appointments', 'view'), vcmsController.previewScheduleGeneration);
adminVcmsRouter.post('/appointments/schedules/:scheduleId/generate', requireAdminPermission('appointments', 'manage'), vcmsController.generateScheduleSlots);
adminVcmsRouter.post('/appointments/schedules/:scheduleId/publish', requireAdminPermission('appointments', 'manage'), vcmsController.publishSchedule);
adminVcmsRouter.post('/appointments/schedules/:scheduleId/status', requireAdminPermission('appointments', 'manage'), vcmsController.closeOrArchiveSchedule);

adminVcmsRouter.get('/appointments/calendar', requireAdminPermission('appointments', 'view'), vcmsController.getAppointmentCalendar);
adminVcmsRouter.get('/appointments/excluded-dates', requireAdminPermission('appointments', 'view'), vcmsController.listScheduleExceptions);
adminVcmsRouter.post('/appointments/excluded-dates', requireAdminPermission('appointments', 'manage'), vcmsController.createScheduleException);
adminVcmsRouter.delete('/appointments/excluded-dates/:exceptionId', requireAdminPermission('appointments', 'manage'), vcmsController.deleteScheduleException);

adminVcmsRouter.post('/appointments/slots/manual', requireAdminPermission('appointments', 'manage'), vcmsController.createManualSlot);
adminVcmsRouter.patch('/appointments/slots/:slotId', requireAdminPermission('appointments', 'manage'), vcmsController.updateSlot);
adminVcmsRouter.delete('/appointments/slots/:slotId', requireAdminPermission('appointments', 'manage'), vcmsController.deleteSlot);

adminVcmsRouter.get('/appointments/bookings', requireAdminPermission('appointments', 'view'), vcmsController.listBookings);
adminVcmsRouter.patch('/appointments/bookings/:appointmentId/status', requireAdminPermission('appointments', 'manage'), vcmsController.updateBookingStatus);
adminVcmsRouter.patch('/appointments/bookings/:appointmentId/reschedule', requireAdminPermission('appointments', 'manage'), vcmsController.adminRescheduleBooking);

// 7. User Management (Separated Admin Roles & Permissions vs Read-Only Portal Users)
adminVcmsRouter.get('/users', requireAdminPermission('users', 'view'), vcmsController.listUsers);
adminVcmsRouter.post('/users', requireAdminPermission('users', 'manage'), vcmsController.createUserByAdmin);
adminVcmsRouter.patch('/users/:userId', requireAdminPermission('users', 'manage'), vcmsController.updateUserByAdmin);
adminVcmsRouter.patch('/users/:userId/moderation', requireAdminPermission('users', 'manage'), vcmsController.moderatePortalUserStatus);

// ============================================================================
// PUBLIC / PORTAL VCMS ROUTER (/api/v1/vcms/*)
// ============================================================================
const publicVcmsRouter = express.Router();

publicVcmsRouter.get('/countries', vcmsController.getPublicCountries);
publicVcmsRouter.get('/purposes/:purposeId/form-schema', vcmsController.getPublicPurposeSchema);
publicVcmsRouter.post('/purposes/:purposeId/form-schema', vcmsController.getPublicPurposeSchema);
publicVcmsRouter.get('/available-slots', vcmsController.getCustomerPublishedSlots);

// Applicant question answers (supports both authenticated portal users and self-fill token flow)
publicVcmsRouter.get('/dossiers/:dossierId/applicants/:applicantId/answers', vcmsController.getApplicantAnswers);
publicVcmsRouter.put('/dossiers/:dossierId/applicants/:applicantId/answers', vcmsController.saveApplicantAnswers);

publicVcmsRouter.get('/my-appointment-notifications', authMiddleware, vcmsController.getMyAppointmentNotifications);
publicVcmsRouter.patch(
  '/my-appointment-notifications/:notificationId/read',
  authMiddleware,
  vcmsController.markMyAppointmentNotificationRead
);

module.exports = {
  adminVcmsRouter,
  publicVcmsRouter,
};

const documentService = require('./document.service');
const ApiResponse = require('../../core/api.response');
const { sendDownloadSafely } = require('../../utils/download.util');

async function uploadDocument(req, res, next) {
  try {
    if (!req.file) {
      return ApiResponse.error(res, 'File is required', 400);
    }

    const {
      dossierId,
      applicantId,
      requiredDocumentType,
      purposeDocumentConfigId,
      globalDocumentCode,
      additionalDocumentRequestId,
      isMandatory,
      isSharedWithFamily,
    } = req.body;
    const document = await documentService.uploadDocument({
      dossierId,
      applicantId,
      requiredDocumentType,
      purposeDocumentConfigId,
      globalDocumentCode,
      additionalDocumentRequestId,
      isMandatory,
      isSharedWithFamily,
      file: req.file,
    });

    return ApiResponse.success(res, { document }, 'Document uploaded successfully', 201);
  } catch (error) {
    return ApiResponse.error(res, error.message, 400);
  }
}

async function reviewDocument(req, res, next) {
  try {
    const { documentId } = req.params;
    const { status, operatorNotes } = req.body;

    const document = await documentService.reviewDocument({
      documentId,
      status,
      operatorNotes,
      reviewerUserId: req.user.id,
    });

    return ApiResponse.success(res, { document }, 'Document reviewed successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, 400);
  }
}

async function getSignedUrl(req, res, next) {
  try {
    const { documentId } = req.params;
    const result = await documentService.getSignedUrl(documentId, req.user);
    return ApiResponse.success(res, result, 'Signed URL generated successfully');
  } catch (error) {
    const statusCode = error.statusCode || 400;
    return ApiResponse.error(res, error.message, statusCode);
  }
}

async function sendFeedback(req, res, next) {
  try {
    const { dossierId } = req.params;
    const { operatorNotes } = req.body;

    const result = await documentService.sendOperatorFeedback(dossierId, operatorNotes);
    return ApiResponse.success(res, result, 'Feedback sent to customer');
  } catch (error) {
    return ApiResponse.error(res, error.message, 400);
  }
}

async function downloadDocument(req, res, next) {
  try {
    const { documentId } = req.params;
    const { token, inline } = req.query;
    const fileData = await documentService.getDocumentFileForDownload(documentId, token, req.user);

    if (inline === 'true' || inline === '1') {
      const ext = (fileData.fileName || '').split('.').pop()?.toLowerCase();
      const mimeMap = {
        pdf: 'application/pdf',
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
      };
      const contentType = mimeMap[ext] || 'application/octet-stream';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `inline; filename="${fileData.fileName}"`);
      return res.sendFile(fileData.filePath);
    }

    return res.download(fileData.filePath, fileData.fileName);
  } catch (error) {
    const statusCode = error.statusCode || 400;
    return ApiResponse.error(res, error.message, statusCode);
  }
}

async function deleteDocument(req, res, next) {
  try {
    const { documentId } = req.params;
    const result = await documentService.deleteDocument(documentId, req.user);
    return ApiResponse.success(res, result, 'Document deleted successfully');
  } catch (error) {
    const statusCode = error.statusCode || 400;
    return ApiResponse.error(res, error.message, statusCode);
  }
}

async function exportChecklist(req, res, next) {
  try {
    const { dossierId } = req.params;
    const format = (req.query.format || 'pdf').toLowerCase();

    if (format === 'excel' || format === 'csv') {
      const { csvContent, fileName } = await documentService.exportChecklistExcel(dossierId, req.user);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      return res.send(csvContent);
    } else {
      const { filePath, fileName, pdfBytes } = await documentService.generateChecklistPdf(dossierId, req.user);
      return sendDownloadSafely(res, { filePath, fileName, buffer: pdfBytes, contentType: 'application/pdf' });
    }
  } catch (error) {
    const statusCode = error.statusCode || 400;
    return ApiResponse.error(res, error.message, statusCode);
  }
}

async function toggleFamilySharing(req, res, next) {
  try {
    const { documentId } = req.params;
    const { isSharedWithFamily } = req.body;
    const document = await documentService.toggleFamilySharing(documentId, isSharedWithFamily, req.user);
    return ApiResponse.success(res, { document }, 'Document family sharing updated');
  } catch (error) {
    const statusCode = error.statusCode || 400;
    return ApiResponse.error(res, error.message, statusCode);
  }
}

async function getPresignedUploadUrl(req, res) {
  try {
    const storageService = require('../../services/storage.service');
    const { dossierId, fileName, contentType, maxSizeBytes } = req.body;
    const result = await storageService.generatePresignedUploadUrl({
      dossierId,
      fileName,
      contentType,
      maxSizeBytes,
    });
    return ApiResponse.success(res, result, 'Presigned upload URL generated');
  } catch (error) {
    return ApiResponse.error(res, error.message, 400);
  }
}

async function getPresignedDownloadUrl(req, res) {
  try {
    const storageService = require('../../services/storage.service');
    const prisma = require('../../config/db');
    const { documentId } = req.params;
    const doc = await prisma.applicantDocument.findUnique({ where: { id: documentId } });
    if (!doc) {
      return ApiResponse.error(res, 'Document not found', 404);
    }
    const result = await storageService.generatePresignedDownloadUrl(doc.fileUrl);
    return ApiResponse.success(res, result, 'Presigned download URL generated');
  } catch (error) {
    return ApiResponse.error(res, error.message, 400);
  }
}

async function listAdditionalDocumentRequests(req, res) {
  try {
    const { dossierId } = req.params;
    const requests = await documentService.listAdditionalDocumentRequests(dossierId, req.user);
    return ApiResponse.success(res, { requests }, 'Additional document requests retrieved');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function createAdditionalDocumentRequests(req, res) {
  try {
    const { dossierId } = req.params;
    const {
      applicantId,
      applicantIds,
      title,
      description,
      isMandatory,
      dueDate,
      sendNotification,
      markDossierNeedsCorrection,
    } = req.body || {};

    const result = await documentService.createAdditionalDocumentRequests({
      dossierId,
      applicantId,
      applicantIds,
      title,
      description,
      isMandatory,
      dueDate,
      sendNotification,
      markDossierNeedsCorrection,
      requestedByUserId: req.user.id,
    });

    return ApiResponse.success(res, result, 'Additional document request sent successfully', 201);
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function updateAdditionalDocumentRequest(req, res) {
  try {
    const { requestId } = req.params;
    const request = await documentService.updateAdditionalDocumentRequest(
      requestId,
      req.body || {},
      req.user.id
    );
    return ApiResponse.success(res, { request }, 'Additional document request updated');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function resendAdditionalDocumentNotification(req, res) {
  try {
    const { requestId } = req.params;
    const request = await documentService.resendAdditionalDocumentNotification(requestId, req.user.id);
    return ApiResponse.success(res, { request }, 'Reminder notification sent successfully');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

async function deleteAdditionalDocumentRequest(req, res) {
  try {
    const { requestId } = req.params;
    const result = await documentService.deleteAdditionalDocumentRequest(requestId, req.user.id);
    return ApiResponse.success(res, result, 'Additional document request deleted');
  } catch (error) {
    return ApiResponse.error(res, error.message, error.statusCode || 400);
  }
}

module.exports = {
  uploadDocument,
  reviewDocument,
  getSignedUrl,
  downloadDocument,
  sendFeedback,
  deleteDocument,
  exportChecklist,
  toggleFamilySharing,
  getPresignedUploadUrl,
  getPresignedDownloadUrl,
  listAdditionalDocumentRequests,
  createAdditionalDocumentRequests,
  updateAdditionalDocumentRequest,
  resendAdditionalDocumentNotification,
  deleteAdditionalDocumentRequest,
};



const path = require('path');
const fs = require('fs');
const prisma = require('../../../config/db');
const env = require('../../../config/env');
const notificationService = require('../../notification/notification.service');
const { inspectMagicBytes } = require('../../../middlewares/upload.middleware');
const { APPLICANT_ORDER_BY, getPrimaryApplicant } = require('../../../utils/applicantOrder.util');

function parseBool(val, defaultVal = false) {
  if (val === undefined || val === null) return defaultVal;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return defaultVal;
}

async function uploadDocument({
  dossierId,
  applicantId,
  corporateEmployeeId,
  requiredDocumentType,
  purposeDocumentConfigId,
  globalDocumentCode,
  additionalDocumentRequestId,
  isMandatory,
  isSharedWithFamily,
  file,
}) {
  let resolvedDossierId = dossierId || null;
  let resolvedApplicantId = applicantId;
  let resolvedPurposeDocConfigId = purposeDocumentConfigId || null;
  let resolvedGlobalDocCode = globalDocumentCode || null;
  let resolvedDocType = requiredDocumentType || globalDocumentCode || 'DOCUMENT';
  let matchedAdditionalRequest = null;

  if (additionalDocumentRequestId) {
    matchedAdditionalRequest = await prisma.additionalDocumentRequest.findUnique({
      where: { id: additionalDocumentRequestId },
    });
    if (!matchedAdditionalRequest) {
      const error = new Error('Additional document request not found.');
      error.statusCode = 404;
      throw error;
    }
    if (matchedAdditionalRequest.status === 'CANCELLED') {
      const error = new Error('This additional document request has been cancelled.');
      error.statusCode = 400;
      throw error;
    }
    if (resolvedDossierId && matchedAdditionalRequest.dossierId !== resolvedDossierId) {
      const error = new Error('Additional document request does not belong to this dossier.');
      error.statusCode = 400;
      throw error;
    }
    resolvedDossierId = matchedAdditionalRequest.dossierId;
    resolvedApplicantId = matchedAdditionalRequest.applicantId;
    resolvedDocType = matchedAdditionalRequest.documentCode;
    resolvedGlobalDocCode = matchedAdditionalRequest.documentCode;
    resolvedPurposeDocConfigId = null;
  }

  if (resolvedPurposeDocConfigId && !resolvedGlobalDocCode) {
    const pCfg = await prisma.purposeDocumentConfig.findUnique({
      where: { id: resolvedPurposeDocConfigId },
      include: { globalDocument: true },
    });
    if (pCfg?.globalDocument) {
      resolvedGlobalDocCode = pCfg.globalDocument.documentCode;
      if (!requiredDocumentType) {
        resolvedDocType = pCfg.globalDocument.legacyDocCode || pCfg.globalDocument.documentCode;
      }
    }
  }
  if (resolvedDossierId) {
    const dossier = await prisma.dossier.findUnique({
      where: { id: resolvedDossierId },
      include: {
        user: { select: { id: true, fullName: true, email: true, passportNumber: true } },
        applicants: { orderBy: APPLICANT_ORDER_BY },
      },
    });
    if (!dossier) {
      throw new Error('Dossier not found');
    }
    if (!resolvedApplicantId || ['primary', 'app-1', 'primary-applicant'].includes(resolvedApplicantId)) {
      const pApp = getPrimaryApplicant(dossier.applicants || [], dossier.user);
      if (pApp) resolvedApplicantId = pApp.id;
    }
  }

  if (!matchedAdditionalRequest && resolvedDossierId && resolvedApplicantId && String(resolvedDocType || '').startsWith('EXTRA_')) {
    matchedAdditionalRequest = await prisma.additionalDocumentRequest.findFirst({
      where: {
        dossierId: resolvedDossierId,
        applicantId: resolvedApplicantId,
        documentCode: resolvedDocType,
        status: { not: 'CANCELLED' },
      },
    });
  }

  // Validate magic bytes to prevent forged file extensions
  if (file && file.path) {
    const detectedType = inspectMagicBytes(file.path);
    if (!detectedType) {
      if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
      }
      const error = new Error('Security Error: Malicious or invalid file header (magic bytes mismatch).');
      error.statusCode = 400;
      throw error;
    }
  }

  const mandatoryFlag = matchedAdditionalRequest
    ? Boolean(matchedAdditionalRequest.isMandatory)
    : parseBool(isMandatory, true);
  const sharedFlag = matchedAdditionalRequest ? false : parseBool(isSharedWithFamily, false);

  // Check if an existing document for this applicant and requiredDocumentType already exists (unless type is OTHER)
  let existingDoc = null;
  if (matchedAdditionalRequest?.uploadedDocumentId) {
    existingDoc = await prisma.applicantDocument.findUnique({
      where: { id: matchedAdditionalRequest.uploadedDocumentId },
    });
  } else if (resolvedDocType !== 'OTHER' && (resolvedDossierId || corporateEmployeeId)) {
    existingDoc = await prisma.applicantDocument.findFirst({
      where: {
        dossierId: resolvedDossierId || undefined,
        applicantId: resolvedApplicantId || undefined,
        corporateEmployeeId: corporateEmployeeId || undefined,
        ...(resolvedPurposeDocConfigId
          ? { purposeDocumentConfigId: resolvedPurposeDocConfigId }
          : { requiredDocumentType: resolvedDocType }),
      },
    });
  }

  let document;
  if (existingDoc) {
    document = await prisma.applicantDocument.update({
      where: { id: existingDoc.id },
      data: {
        purposeDocumentConfigId: resolvedPurposeDocConfigId || existingDoc.purposeDocumentConfigId,
        globalDocumentCode: resolvedGlobalDocCode || existingDoc.globalDocumentCode,
        requiredDocumentType: resolvedDocType,
        fileUrl: `/uploads/${file.filename}`,
        fileName: file.originalname,
        originalFileName: file.originalname,
        fileSize: file.size,
        isMandatory: mandatoryFlag,
        isSharedWithFamily: sharedFlag,
        status: 'PENDING',
        operatorNotes: null,
      },
    });
  } else {
    document = await prisma.applicantDocument.create({
      data: {
        dossierId: resolvedDossierId || null,
        applicantId: resolvedApplicantId || null,
        corporateEmployeeId: corporateEmployeeId || null,
        purposeDocumentConfigId: resolvedPurposeDocConfigId,
        globalDocumentCode: resolvedGlobalDocCode,
        requiredDocumentType: resolvedDocType,
        fileUrl: `/uploads/${file.filename}`,
        fileName: file.originalname,
        originalFileName: file.originalname,
        fileSize: file.size,
        isMandatory: mandatoryFlag,
        isSharedWithFamily: sharedFlag,
        status: 'PENDING',
      },
    });
  }

  if (matchedAdditionalRequest) {
    const syncedReq = await prisma.additionalDocumentRequest.update({
      where: { id: matchedAdditionalRequest.id },
      data: {
        uploadedDocumentId: document.id,
        status: 'UPLOADED',
      },
    });
    document.additionalDocumentRequest = syncedReq;

    try {
      await prisma.auditLog.create({
        data: {
          action: 'ADDITIONAL_DOCUMENT_UPLOADED',
          details: {
            dossierId: resolvedDossierId,
            applicantId: resolvedApplicantId,
            requestId: matchedAdditionalRequest.id,
            documentId: document.id,
            title: matchedAdditionalRequest.title,
            fileName: document.fileName,
          },
        },
      });
    } catch (_) {}
  }

  if (resolvedDossierId) {
    await prisma.dossier.update({
      where: { id: resolvedDossierId },
      data: { currentStep: 5 },
    });
  }

  return document;
}

async function reviewDocument(docIdOrPayload, maybeStatus, maybeNotes, maybeUserId) {
  let documentId, status, operatorNotes, reviewerUserId;
  if (typeof docIdOrPayload === 'object' && docIdOrPayload !== null) {
    documentId = docIdOrPayload.documentId;
    status = docIdOrPayload.status;
    operatorNotes = docIdOrPayload.operatorNotes;
    reviewerUserId = docIdOrPayload.reviewerUserId;
  } else {
    documentId = docIdOrPayload;
    status = maybeStatus;
    operatorNotes = maybeNotes;
    reviewerUserId = maybeUserId;
  }

  const document = await prisma.applicantDocument.update({
    where: { id: documentId },
    data: {
      status,
      operatorNotes,
      reviewedByUserId: reviewerUserId,
      reviewedAt: new Date(),
    },
    include: {
      dossier: {
        include: {
          user: true,
          documents: true,
        },
      },
    },
  });

  // Sync linked AdditionalDocumentRequest if this document fulfills one
  try {
    const linkedRequest = await prisma.additionalDocumentRequest.findFirst({
      where: { uploadedDocumentId: document.id },
    });
    if (linkedRequest && linkedRequest.status !== 'CANCELLED') {
      const syncedReqStatus =
        status === 'VERIFIED'
          ? 'VERIFIED'
          : status === 'NEEDS_CORRECTION'
            ? 'NEEDS_CORRECTION'
            : status === 'REJECTED'
              ? 'REJECTED'
              : 'UPLOADED';
      const updatedReq = await prisma.additionalDocumentRequest.update({
        where: { id: linkedRequest.id },
        data: {
          status: syncedReqStatus,
          adminNotes: operatorNotes || null,
        },
      });
      document.additionalDocumentRequest = updatedReq;
    }
  } catch (syncErr) {
    console.warn('AdditionalDocumentRequest sync warning in reviewDocument:', syncErr?.message || syncErr);
  }

  const allVerified = document.dossier.documents.every((doc) => doc.status === 'VERIFIED');
  const openMandatoryAdditionalCount = document.dossierId
    ? await prisma.additionalDocumentRequest.count({
        where: {
          dossierId: document.dossierId,
          isMandatory: true,
          status: { in: ['REQUESTED', 'NEEDS_CORRECTION', 'REJECTED'] },
        },
      })
    : 0;

  if (allVerified && openMandatoryAdditionalCount === 0) {
    await prisma.dossier.update({
      where: { id: document.dossierId },
      data: { status: 'UNDER_REVIEW' },
    });
  } else if (status === 'NEEDS_CORRECTION' || status === 'REJECTED') {
    await prisma.dossier.update({
      where: { id: document.dossierId },
      data: { status: 'NEEDS_CORRECTION' },
    });
  }

  try {
    await prisma.auditLog.create({
      data: {
        userId: reviewerUserId,
        action: 'DOCUMENT_REVIEWED',
        details: {
          documentId,
          dossierId: document.dossierId,
          docType: document.requiredDocumentType,
          status,
          operatorNotes: operatorNotes || null,
        },
      },
    });
  } catch (auditErr) {
    console.warn('Audit log creation failed in reviewDocument:', auditErr.message);
  }

  return document;
}

async function sendOperatorFeedback(dossierId, operatorNotes = '') {
  const dossier = await prisma.dossier.findUnique({
    where: { id: dossierId },
    include: {
      user: true,
      documents: true,
    },
  });

  if (!dossier) {
    throw new Error('Dossier not found');
  }

  await notificationService.sendDocumentCorrectionNotification(
    dossier.user.email,
    dossier.user.fullName,
    dossier.dossierNumber,
    operatorNotes
  );

  return { message: 'Feedback email sent to client successfully' };
}

async function deleteDocument(documentId, currentUser) {
  const document = await prisma.applicantDocument.findUnique({
    where: { id: documentId },
    include: {
      dossier: {
        include: { groupBatch: true },
      },
    },
  });

  if (!document) {
    const error = new Error('Document not found');
    error.statusCode = 404;
    throw error;
  }

  const isStaff = ['ADMIN', 'MANAGER', 'OPERATOR'].includes(currentUser.role);
  const isOwner = document.dossier.userId === currentUser.id;
  const isGroupOwner = document.dossier.groupBatch?.userId === currentUser.id;

  if (!isStaff && !isOwner && !isGroupOwner) {
    const error = new Error('Security Alert: Access denied. Cross-tenant IDOR violation detected.');
    error.statusCode = 403;
    throw error;
  }

  if (document.status === 'VERIFIED' && !isStaff) {
    const error = new Error('Verified documents cannot be deleted by applicants. Please contact consular support.');
    error.statusCode = 400;
    throw error;
  }

  try {
    const uploadDir = path.resolve(env.UPLOAD_DIR);
    const filePath = path.join(uploadDir, path.basename(document.fileUrl));
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (err) {
    console.warn('Physical file deletion warning:', err.message);
  }

  try {
    await prisma.additionalDocumentRequest.updateMany({
      where: {
        uploadedDocumentId: documentId,
        status: { not: 'CANCELLED' },
      },
      data: {
        uploadedDocumentId: null,
        status: 'REQUESTED',
      },
    });
  } catch (_) {}

  await prisma.applicantDocument.delete({
    where: { id: documentId },
  });

  return { message: 'Document deleted successfully', documentId };
}

async function toggleFamilySharing(documentId, isSharedWithFamily, user) {
  const document = await prisma.applicantDocument.findUnique({
    where: { id: documentId },
    include: { dossier: true },
  });

  if (!document) {
    throw new Error('Document not found');
  }

  if (user && user.role === 'CLIENT' && document.dossier.userId !== user.id) {
    const error = new Error('Access denied: You do not own this document dossier.');
    error.statusCode = 403;
    throw error;
  }

  const updated = await prisma.applicantDocument.update({
    where: { id: documentId },
    data: {
      isSharedWithFamily: Boolean(isSharedWithFamily),
    },
  });

  return updated;
}

module.exports = {
  uploadDocument,
  reviewDocument,
  sendOperatorFeedback,
  deleteDocument,
  toggleFamilySharing,
};

const crypto = require('crypto');
const prisma = require('../../../config/db');
const notificationService = require('../../notification/notification.service');

const REQUEST_INCLUDE = {
  applicant: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      passportNumber: true,
      familyRole: true,
      displayOrder: true,
      formDataJson: true,
    },
  },
  requestedBy: {
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
    },
  },
  uploadedDocument: {
    select: {
      id: true,
      dossierId: true,
      applicantId: true,
      requiredDocumentType: true,
      globalDocumentCode: true,
      fileUrl: true,
      fileName: true,
      fileSize: true,
      isMandatory: true,
      status: true,
      operatorNotes: true,
      reviewedAt: true,
      createdAt: true,
    },
  },
};

function getPortalDocumentsLink(portalType) {
  if (portalType === 'GROUP_AGENT') return '/agent/groups';
  if (portalType === 'CORPORATE') return '/corporate/batches';
  return '/client/documents';
}

function getApplicantPersonalEmail(applicant) {
  const form = applicant?.formDataJson && typeof applicant.formDataJson === 'object' ? applicant.formDataJson : {};
  const candidate = form.applicantEmail || form.homeEmail || form.email || form.contactEmail || '';
  const trimmed = String(candidate || '').trim();
  return trimmed.includes('@') ? trimmed : '';
}

function generateAdditionalDocCode() {
  return `EXTRA_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

async function dispatchRequestNotifications({ dossier, request, isReminder = false }) {
  const applicantName = `${request.applicant?.firstName || ''} ${request.applicant?.lastName || ''}`.trim() || 'Applicant';
  const portalLink = getPortalDocumentsLink(dossier.portalType);
  const dueSuffix = request.dueDate
    ? ` (Due: ${new Date(request.dueDate).toISOString().split('T')[0]})`
    : '';

  // 1. In-app Notification for dossier account owner
  if (dossier.userId) {
    try {
      await prisma.notification.create({
        data: {
          userId: dossier.userId,
          dossierId: dossier.id,
          title: `${isReminder ? 'Reminder: ' : ''}Additional Document Requested — ${request.title}`,
          message: `Visa officer requested an additional ${request.isMandatory ? 'mandatory' : 'optional'} document for ${applicantName} (Dossier ${dossier.dossierNumber}): "${request.title}". ${request.description}${dueSuffix}`,
          type: 'WARNING',
          link: portalLink,
        },
      });
    } catch (notifErr) {
      console.warn('[AdditionalDocRequest] In-app notification failed:', notifErr?.message || notifErr);
    }
  }

  // 2. Email Notification (account owner + distinct applicant email if present)
  const recipientEmails = new Set();
  if (dossier.user?.email) recipientEmails.add(String(dossier.user.email).trim().toLowerCase());
  const personalEmail = getApplicantPersonalEmail(request.applicant);
  if (personalEmail) recipientEmails.add(personalEmail.toLowerCase());

  for (const email of recipientEmails) {
    try {
      await notificationService.sendAdditionalDocumentRequestNotification({
        email,
        fullName: dossier.user?.fullName || applicantName,
        applicantName,
        dossierNumber: dossier.dossierNumber,
        documentTitle: request.title,
        documentDescription: request.description,
        isMandatory: request.isMandatory,
        dueDate: request.dueDate,
        portalLink,
      });
    } catch (emailErr) {
      console.warn('[AdditionalDocRequest] Email send failed (non-blocking):', emailErr?.message || emailErr);
    }
  }
}

async function createAdditionalDocumentRequests({
  dossierId,
  applicantId,
  applicantIds,
  title,
  description,
  isMandatory = true,
  dueDate = null,
  sendNotification = true,
  markDossierNeedsCorrection = false,
  requestedByUserId,
}) {
  const cleanTitle = String(title || '').trim();
  const cleanDescription = String(description || '').trim();

  if (!cleanTitle) {
    const err = new Error('Document title is required.');
    err.statusCode = 400;
    throw err;
  }
  if (cleanTitle.length > 200) {
    const err = new Error('Document title cannot exceed 200 characters.');
    err.statusCode = 400;
    throw err;
  }
  if (!cleanDescription) {
    const err = new Error('Document description / instructions are required.');
    err.statusCode = 400;
    throw err;
  }
  if (cleanDescription.length > 2000) {
    const err = new Error('Document description cannot exceed 2000 characters.');
    err.statusCode = 400;
    throw err;
  }

  const targetIdsRaw = Array.isArray(applicantIds) && applicantIds.length > 0
    ? applicantIds
    : applicantId
      ? [applicantId]
      : [];
  const targetApplicantIds = [...new Set(targetIdsRaw.map((id) => String(id || '').trim()).filter(Boolean))];

  if (targetApplicantIds.length === 0) {
    const err = new Error('At least one applicant must be selected.');
    err.statusCode = 400;
    throw err;
  }

  let parsedDueDate = null;
  if (dueDate !== undefined && dueDate !== null && String(dueDate).trim() !== '') {
    const d = new Date(dueDate);
    if (isNaN(d.getTime())) {
      const err = new Error('Invalid due date format.');
      err.statusCode = 400;
      throw err;
    }
    parsedDueDate = d;
  }

  const dossier = await prisma.dossier.findUnique({
    where: { id: dossierId },
    include: {
      user: { select: { id: true, email: true, fullName: true } },
      applicants: { select: { id: true, firstName: true, lastName: true } },
    },
  });

  if (!dossier) {
    const err = new Error('Dossier not found.');
    err.statusCode = 404;
    throw err;
  }

  const dossierApplicantIdSet = new Set((dossier.applicants || []).map((a) => a.id));
  for (const appId of targetApplicantIds) {
    if (!dossierApplicantIdSet.has(appId)) {
      const err = new Error(`Applicant ${appId} does not belong to this dossier.`);
      err.statusCode = 400;
      throw err;
    }
  }

  const shouldNotify = sendNotification !== false;
  const mandatoryFlag = isMandatory !== false;
  const now = new Date();

  const createdRequests = await prisma.$transaction(async (tx) => {
    const rows = [];
    for (const appId of targetApplicantIds) {
      const row = await tx.additionalDocumentRequest.create({
        data: {
          dossierId,
          applicantId: appId,
          requestedByUserId: requestedByUserId || null,
          documentCode: generateAdditionalDocCode(),
          title: cleanTitle,
          description: cleanDescription,
          isMandatory: mandatoryFlag,
          dueDate: parsedDueDate,
          status: 'REQUESTED',
          notifiedAt: shouldNotify ? now : null,
        },
        include: REQUEST_INCLUDE,
      });
      rows.push(row);
    }

    if (markDossierNeedsCorrection && dossier.status !== 'NEEDS_CORRECTION') {
      await tx.dossier.update({
        where: { id: dossierId },
        data: { status: 'NEEDS_CORRECTION' },
      });
      if (requestedByUserId) {
        await tx.dossierStatusHistory.create({
          data: {
            dossierId,
            fromStatus: dossier.status,
            toStatus: 'NEEDS_CORRECTION',
            changedByUserId: requestedByUserId,
            notes: `Additional document requested: ${cleanTitle}`,
          },
        });
      }
    }

    return rows;
  });

  if (shouldNotify) {
    for (const reqRow of createdRequests) {
      await dispatchRequestNotifications({ dossier, request: reqRow, isReminder: false });
    }
  }

  try {
    await prisma.auditLog.create({
      data: {
        userId: requestedByUserId || null,
        action: 'ADDITIONAL_DOCUMENT_REQUESTED',
        details: {
          dossierId,
          dossierNumber: dossier.dossierNumber,
          applicantIds: targetApplicantIds,
          requestIds: createdRequests.map((r) => r.id),
          title: cleanTitle,
          isMandatory: mandatoryFlag,
          notified: shouldNotify,
        },
      },
    });
  } catch (auditErr) {
    console.warn('[AdditionalDocRequest] Audit log failed:', auditErr?.message || auditErr);
  }

  return {
    requests: createdRequests,
    count: createdRequests.length,
  };
}

async function listAdditionalDocumentRequests(dossierId, currentUser) {
  const dossier = await prisma.dossier.findUnique({
    where: { id: dossierId },
    include: {
      groupBatch: { select: { userId: true } },
    },
  });

  if (!dossier) {
    const err = new Error('Dossier not found.');
    err.statusCode = 404;
    throw err;
  }

  const isStaff = ['ADMIN', 'MANAGER', 'OPERATOR'].includes(currentUser?.role);
  const isOwner = dossier.userId === currentUser?.id || dossier.groupBatch?.userId === currentUser?.id;

  if (!isStaff && !isOwner) {
    const err = new Error('Access denied to dossier additional document requests.');
    err.statusCode = 403;
    throw err;
  }

  const requests = await prisma.additionalDocumentRequest.findMany({
    where: {
      dossierId,
      ...(isStaff ? {} : { status: { not: 'CANCELLED' } }),
    },
    include: REQUEST_INCLUDE,
    orderBy: { createdAt: 'desc' },
  });

  return requests;
}

async function updateAdditionalDocumentRequest(requestId, payload = {}, actorId) {
  const existing = await prisma.additionalDocumentRequest.findUnique({
    where: { id: requestId },
  });

  if (!existing) {
    const err = new Error('Additional document request not found.');
    err.statusCode = 404;
    throw err;
  }

  const updateData = {};
  if (payload.title !== undefined) {
    const cleanTitle = String(payload.title || '').trim();
    if (!cleanTitle) {
      const err = new Error('Document title cannot be empty.');
      err.statusCode = 400;
      throw err;
    }
    if (cleanTitle.length > 200) {
      const err = new Error('Document title cannot exceed 200 characters.');
      err.statusCode = 400;
      throw err;
    }
    updateData.title = cleanTitle;
  }

  if (payload.description !== undefined) {
    const cleanDesc = String(payload.description || '').trim();
    if (!cleanDesc) {
      const err = new Error('Document description cannot be empty.');
      err.statusCode = 400;
      throw err;
    }
    if (cleanDesc.length > 2000) {
      const err = new Error('Document description cannot exceed 2000 characters.');
      err.statusCode = 400;
      throw err;
    }
    updateData.description = cleanDesc;
  }

  if (payload.isMandatory !== undefined) {
    updateData.isMandatory = Boolean(payload.isMandatory);
  }

  if (payload.dueDate !== undefined) {
    if (payload.dueDate === null || String(payload.dueDate).trim() === '') {
      updateData.dueDate = null;
    } else {
      const d = new Date(payload.dueDate);
      if (isNaN(d.getTime())) {
        const err = new Error('Invalid due date format.');
        err.statusCode = 400;
        throw err;
      }
      updateData.dueDate = d;
    }
  }

  if (payload.adminNotes !== undefined) {
    updateData.adminNotes = payload.adminNotes ? String(payload.adminNotes).trim() : null;
  }

  if (payload.status !== undefined) {
    const allowedManual = ['REQUESTED', 'CANCELLED', 'NEEDS_CORRECTION'];
    if (!allowedManual.includes(payload.status)) {
      const err = new Error(`Invalid status transition to ${payload.status}.`);
      err.statusCode = 400;
      throw err;
    }
    updateData.status = payload.status;
  }

  const updated = await prisma.additionalDocumentRequest.update({
    where: { id: requestId },
    data: updateData,
    include: REQUEST_INCLUDE,
  });

  try {
    await prisma.auditLog.create({
      data: {
        userId: actorId || null,
        action: 'ADDITIONAL_DOCUMENT_REQUEST_UPDATED',
        details: {
          requestId,
          dossierId: existing.dossierId,
          applicantId: existing.applicantId,
          changes: Object.keys(updateData),
          status: updated.status,
        },
      },
    });
  } catch (_) {}

  return updated;
}

async function resendAdditionalDocumentNotification(requestId, actorId) {
  const existing = await prisma.additionalDocumentRequest.findUnique({
    where: { id: requestId },
    include: {
      ...REQUEST_INCLUDE,
      dossier: {
        include: {
          user: { select: { id: true, email: true, fullName: true } },
        },
      },
    },
  });

  if (!existing) {
    const err = new Error('Additional document request not found.');
    err.statusCode = 404;
    throw err;
  }

  if (existing.status === 'CANCELLED' || existing.status === 'VERIFIED') {
    const err = new Error(`Cannot send reminder for a request with status ${existing.status}.`);
    err.statusCode = 400;
    throw err;
  }

  await dispatchRequestNotifications({
    dossier: existing.dossier,
    request: existing,
    isReminder: true,
  });

  const updated = await prisma.additionalDocumentRequest.update({
    where: { id: requestId },
    data: { notifiedAt: new Date() },
    include: REQUEST_INCLUDE,
  });

  try {
    await prisma.auditLog.create({
      data: {
        userId: actorId || null,
        action: 'ADDITIONAL_DOCUMENT_REMINDER_SENT',
        details: {
          requestId,
          dossierId: existing.dossierId,
          applicantId: existing.applicantId,
          title: existing.title,
        },
      },
    });
  } catch (_) {}

  return updated;
}

async function deleteAdditionalDocumentRequest(requestId, actorId) {
  const existing = await prisma.additionalDocumentRequest.findUnique({
    where: { id: requestId },
  });

  if (!existing) {
    const err = new Error('Additional document request not found.');
    err.statusCode = 404;
    throw err;
  }

  if (existing.uploadedDocumentId) {
    const err = new Error(
      'Cannot permanently delete a request that already has an uploaded document. Cancel the request instead to preserve audit history.'
    );
    err.statusCode = 400;
    throw err;
  }

  await prisma.additionalDocumentRequest.delete({
    where: { id: requestId },
  });

  try {
    await prisma.auditLog.create({
      data: {
        userId: actorId || null,
        action: 'ADDITIONAL_DOCUMENT_REQUEST_DELETED',
        details: {
          requestId,
          dossierId: existing.dossierId,
          applicantId: existing.applicantId,
          title: existing.title,
        },
      },
    });
  } catch (_) {}

  return { deletedId: requestId };
}

module.exports = {
  REQUEST_INCLUDE,
  createAdditionalDocumentRequests,
  listAdditionalDocumentRequests,
  updateAdditionalDocumentRequest,
  resendAdditionalDocumentNotification,
  deleteAdditionalDocumentRequest,
};

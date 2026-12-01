const prisma = require('../../../config/db');
const env = require('../../../config/env');
const { generateSecureToken, hashToken } = require('../../../utils/token.util');
const vcmsService = require('../../vcms/services/vcms.service');
const documentService = require('../../document/document.service');

async function generateDelegationLink({ corporateUserId, employeeId, batchId }) {
  let employee = await prisma.corporateEmployee.findFirst({
    where: { id: employeeId, corporateUserId },
  });

  if (!employee) {
    const applicant = await prisma.applicant.findFirst({
      where: {
        id: employeeId,
        dossier: {
          groupBatch: { userId: corporateUserId },
        },
      },
    });

    if (applicant) {
      employee = await prisma.corporateEmployee.findFirst({
        where: {
          corporateUserId,
          passportNumber: applicant.passportNumber,
        },
      });

      const expiryFromApp =
        applicant.formDataJson?.passportExpiry ||
        applicant.formDataJson?.passportExpiryDate ||
        applicant.formDataJson?.expiryDate;
      const parsedExpiry =
        expiryFromApp && !isNaN(new Date(expiryFromApp).getTime()) ? new Date(expiryFromApp) : null;
      const phoneFromApp =
        applicant.formDataJson?.phone ||
        applicant.formDataJson?.homePhone ||
        applicant.formDataJson?.contactPhone ||
        null;

      if (!employee) {
        const rawTok = generateSecureToken();
        employee = await prisma.corporateEmployee.create({
          data: {
            corporateUserId,
            firstName: applicant.firstName,
            lastName: applicant.lastName,
            passportNumber: applicant.passportNumber,
            passportExpiry: parsedExpiry,
            phone: phoneFromApp,
            jobTitle: applicant.formDataJson?.jobTitle || 'Employee',
            department: applicant.formDataJson?.department || 'General',
            nationality: applicant.nationality || 'AZ',
            delegationTokenHash: hashToken(rawTok),
            delegationExpiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
          },
        });
      } else if (!employee.passportExpiry && parsedExpiry) {
        await prisma.corporateEmployee.update({
          where: { id: employee.id },
          data: {
            passportExpiry: parsedExpiry,
            phone: employee.phone || phoneFromApp,
          },
        });
      }
    }
  }

  if (!employee) {
    const error = new Error('Employee not found in corporate directory or batch');
    error.statusCode = 404;
    throw error;
  }

  const rawToken = generateSecureToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000); // 72 Hours

  await prisma.corporateEmployee.update({
    where: { id: employee.id },
    data: {
      delegationTokenHash: tokenHash,
      delegationExpiresAt: expiresAt,
    },
  });

  const appUrl = env.FRONTEND_URL || 'http://localhost:5173';
  const delegationUrl = `${appUrl}/corporate/delegation?token=${rawToken}${batchId ? `&batchId=${encodeURIComponent(batchId)}` : ''}`;

  return {
    employeeId: employee.id,
    employeeName: `${employee.firstName} ${employee.lastName}`,
    delegationToken: rawToken,
    delegationUrl,
    expiresAt,
  };
}

async function resolveEmployeeByToken(rawToken) {
  if (!rawToken) {
    const error = new Error('Delegation token is required');
    error.statusCode = 400;
    throw error;
  }

  const tokenHash = hashToken(rawToken);
  const employee = await prisma.corporateEmployee.findFirst({
    where: {
      delegationTokenHash: tokenHash,
      delegationExpiresAt: { gt: new Date() },
    },
    include: { corporateUser: { select: { companyName: true, fullName: true } } },
  });

  if (!employee) {
    const error = new Error('Invalid or expired delegation link');
    error.statusCode = 403;
    throw error;
  }

  return employee;
}

async function findDelegationApplicantForEmployee(employee, batchId = null) {
  const cleanBatchId = batchId && String(batchId).trim() ? String(batchId).trim() : null;
  const dossierFilter = cleanBatchId
    ? {
        groupBatchId: cleanBatchId,
        groupBatch: { userId: employee.corporateUserId },
      }
    : {
        groupBatch: { userId: employee.corporateUserId },
      };

  const identityFilters = [];
  if (employee.passportNumber) {
    identityFilters.push({ passportNumber: employee.passportNumber });
  }
  if (employee.firstName || employee.lastName) {
    identityFilters.push({
      AND: [{ firstName: employee.firstName }, { lastName: employee.lastName }],
    });
  }

  const applicant = await prisma.applicant.findFirst({
    where: {
      dossier: dossierFilter,
      ...(identityFilters.length > 0 ? { OR: identityFilters } : {}),
    },
    include: {
      documents: true,
      dossier: {
        include: {
          groupBatch: true,
          country: true,
          visaType: true,
          visaPurpose: true,
        },
      },
    },
    orderBy: { id: 'desc' },
  });

  if (applicant) return applicant;

  // Fallback if batchId was provided but employee passport/name was updated in directory
  if (cleanBatchId) {
    return prisma.applicant.findFirst({
      where: { dossier: dossierFilter },
      include: {
        documents: true,
        dossier: {
          include: {
            groupBatch: true,
            country: true,
            visaType: true,
            visaPurpose: true,
          },
        },
      },
      orderBy: { id: 'desc' },
    });
  }

  return null;
}

async function getDelegationProfile(rawToken, batchId = null) {
  const employee = await resolveEmployeeByToken(rawToken);
  const applicant = await findDelegationApplicantForEmployee(employee, batchId);

  const appForm =
    applicant?.formDataJson && typeof applicant.formDataJson === 'object' ? applicant.formDataJson : {};

  let birthDate = '';
  if (applicant?.birthDate && !isNaN(new Date(applicant.birthDate).getTime())) {
    birthDate = new Date(applicant.birthDate).toISOString().split('T')[0];
  } else if (appForm.birthDate || appForm.dob) {
    birthDate = String(appForm.birthDate || appForm.dob).split('T')[0];
  }

  let passportExpiry = '';
  if (employee.passportExpiry && !isNaN(new Date(employee.passportExpiry).getTime())) {
    passportExpiry = new Date(employee.passportExpiry).toISOString().split('T')[0];
  } else {
    const exp = appForm.passportExpiry || appForm.passportExpiryDate || appForm.expiryDate;
    if (exp) passportExpiry = String(exp).split('T')[0];
  }

  const phone = employee.phone || appForm.homePhone || appForm.phone || appForm.contactPhone || '';

  let vcms = null;
  if (applicant?.dossierId && applicant?.id) {
    try {
      vcms = await vcmsService.getApplicantAnswersAndSchema({
        dossierId: applicant.dossierId,
        applicantId: applicant.id,
      });
    } catch (err) {
      console.warn('Could not load VCMS schema for corporate delegation:', err.message);
    }
  }

  const resolvedCountryName =
    applicant?.dossier?.country?.nameEn ||
    vcms?.schema?.purpose?.country?.nameEn ||
    applicant?.dossier?.groupBatch?.destination ||
    'Europe / Schengen';

  return {
    id: employee.id,
    applicantId: applicant?.id || null,
    dossierId: applicant?.dossierId || null,
    batchId: applicant?.dossier?.groupBatchId || (batchId || null),
    batchName: applicant?.dossier?.groupBatch?.name || '',
    firstName: applicant?.firstName || employee.firstName || '',
    lastName: applicant?.lastName || employee.lastName || '',
    jobTitle: employee.jobTitle || appForm.jobTitle || 'Specialist',
    department: employee.department || appForm.department || 'General',
    nationality: applicant?.nationality || employee.nationality || 'AZ',
    gender: applicant?.gender || appForm.gender || '',
    passportNumber: applicant?.passportNumber || employee.passportNumber || '',
    passportExpiry,
    dob: birthDate,
    birthDate,
    phone,
    email: employee.email || appForm.homeEmail || appForm.email || '',
    companyName: employee.corporateUser?.companyName || employee.corporateUser?.fullName || 'Corporate Employer',
    destination: resolvedCountryName,
    countryId: applicant?.dossier?.countryId || vcms?.schema?.purpose?.country?.id || null,
    countryCode: applicant?.dossier?.country?.code || vcms?.schema?.purpose?.country?.code || null,
    visaTypeName:
      applicant?.dossier?.visaType?.nameEn ||
      vcms?.visaType?.nameEn ||
      vcms?.schema?.purpose?.visaType?.nameEn ||
      null,
    visaPurposeName:
      applicant?.dossier?.visaPurpose?.nameEn ||
      vcms?.visaPurpose?.nameEn ||
      vcms?.schema?.purpose?.nameEn ||
      null,
    documents: applicant?.documents || [],
    vcms,
  };
}

async function submitDelegationForm({
  token,
  batchId = null,
  passportNumber,
  dob,
  passportExpiry,
  phone,
  vcmsAnswers,
  formDataJson,
}) {
  const employee = await resolveEmployeeByToken(token);
  const targetApplicant = await findDelegationApplicantForEmployee(employee, batchId);

  const explicitPassport =
    passportNumber && String(passportNumber).trim() ? String(passportNumber).trim().toUpperCase() : '';
  const cleanDobStr = dob ? String(dob).split('T')[0] : '';
  const cleanExpiryStr = passportExpiry ? String(passportExpiry).split('T')[0] : '';
  const cleanPhoneStr = phone && String(phone).trim() ? String(phone).trim() : '';

  const parsedExpiry =
    passportExpiry && !isNaN(new Date(passportExpiry).getTime()) ? new Date(passportExpiry) : null;
  const parsedDob = dob && !isNaN(new Date(dob).getTime()) ? new Date(dob) : null;

  let refreshedApplicant = null;
  let refreshedVcms = null;

  if (targetApplicant) {
    // 1. Persist VCMS answers FIRST so core Applicant columns & formDataJson PDF sync run cleanly
    if (Array.isArray(vcmsAnswers) && vcmsAnswers.length > 0) {
      await vcmsService.saveApplicantQuestionAnswers({
        dossierId: targetApplicant.dossierId,
        applicantId: targetApplicant.id,
        answers: vcmsAnswers,
      });
    }

    // 2. Re-read fresh applicant AFTER VCMS save so synced fields & formDataJson are NEVER overwritten
    const freshApp = await prisma.applicant.findUnique({ where: { id: targetApplicant.id } });
    const currentForm =
      freshApp?.formDataJson && typeof freshApp.formDataJson === 'object' ? freshApp.formDataJson : {};

    const extraForm = {};
    if (formDataJson && typeof formDataJson === 'object') {
      for (const [k, v] of Object.entries(formDataJson)) {
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          extraForm[k] = v;
        }
      }
    }

    const appUpdateData = {
      ...(explicitPassport ? { passportNumber: explicitPassport } : {}),
      ...(parsedDob ? { birthDate: parsedDob } : {}),
      formDataJson: {
        ...currentForm,
        ...extraForm,
        ...(cleanDobStr ? { dob: cleanDobStr, birthDate: cleanDobStr } : {}),
        ...(cleanExpiryStr
          ? { passportExpiry: cleanExpiryStr, passportExpiryDate: cleanExpiryStr, expiryDate: cleanExpiryStr }
          : {}),
        ...(cleanPhoneStr ? { phone: cleanPhoneStr, homePhone: cleanPhoneStr, contactPhone: cleanPhoneStr } : {}),
        ...(explicitPassport ? { passportNumber: explicitPassport } : {}),
        delegationSubmittedAt: new Date().toISOString(),
        lastSavedAt: new Date().toISOString(),
      },
    };

    refreshedApplicant = await prisma.applicant.update({
      where: { id: targetApplicant.id },
      data: appUpdateData,
      include: { documents: true },
    });

    try {
      refreshedVcms = await vcmsService.getApplicantAnswersAndSchema({
        dossierId: targetApplicant.dossierId,
        applicantId: targetApplicant.id,
      });
    } catch (_) {}
  }

  // Sync CorporateEmployee directory row with freshly updated fields (including VCMS-synced core fields)
  const empUpdateData = {};
  if (refreshedApplicant?.firstName) empUpdateData.firstName = refreshedApplicant.firstName;
  if (refreshedApplicant?.lastName) empUpdateData.lastName = refreshedApplicant.lastName;
  if (explicitPassport || refreshedApplicant?.passportNumber) {
    empUpdateData.passportNumber = explicitPassport || refreshedApplicant.passportNumber;
  }
  if (parsedExpiry) empUpdateData.passportExpiry = parsedExpiry;
  if (cleanPhoneStr) empUpdateData.phone = cleanPhoneStr;

  const updatedEmployee =
    Object.keys(empUpdateData).length > 0
      ? await prisma.corporateEmployee.update({
          where: { id: employee.id },
          data: empUpdateData,
        })
      : employee;

  try {
    await prisma.auditLog.create({
      data: {
        userId: employee.corporateUserId,
        action: 'DELEGATION_SUBMITTED',
        details: {
          employeeId: employee.id,
          batchId: targetApplicant?.dossier?.groupBatchId || batchId || null,
          employeeName: `${updatedEmployee.firstName} ${updatedEmployee.lastName}`.trim(),
          passportNumber: updatedEmployee.passportNumber,
          message: `${updatedEmployee.firstName} ${updatedEmployee.lastName} completed corporate delegation consular data`,
        },
      },
    });
  } catch (auditErr) {
    console.warn('Audit log creation failed for delegation submit:', auditErr);
  }

  return {
    success: true,
    employeeId: updatedEmployee.id,
    applicant: refreshedApplicant,
    vcms: refreshedVcms,
    message: 'Information successfully submitted to HR',
  };
}

async function uploadDelegationDocument({
  token,
  batchId = null,
  requiredDocumentType,
  purposeDocumentConfigId,
  globalDocumentCode,
  additionalDocumentRequestId,
  file,
}) {
  if (!file) {
    const error = new Error('No file uploaded');
    error.statusCode = 400;
    throw error;
  }

  const employee = await resolveEmployeeByToken(token);
  const applicant = await findDelegationApplicantForEmployee(employee, batchId);

  if (!applicant || !applicant.dossierId) {
    const error = new Error('No active visa batch dossier found for this delegation link');
    error.statusCode = 404;
    throw error;
  }

  const doc = await documentService.uploadDocument({
    dossierId: applicant.dossierId,
    applicantId: applicant.id,
    corporateEmployeeId: employee.id,
    requiredDocumentType: requiredDocumentType || globalDocumentCode || 'DOCUMENT',
    purposeDocumentConfigId: purposeDocumentConfigId || null,
    globalDocumentCode: globalDocumentCode || null,
    additionalDocumentRequestId: additionalDocumentRequestId || null,
    file,
  });

  return {
    document: doc,
    applicantId: applicant.id,
    dossierId: applicant.dossierId,
  };
}

module.exports = {
  generateDelegationLink,
  getDelegationProfile,
  submitDelegationForm,
  uploadDelegationDocument,
};

const prisma = require('../../../config/db');
const { syncGroupFinancialsInTx, resolveGroupCountryAndVcmsInTx } = require('./agentGroup.service');
const vcmsService = require('../../vcms/services/vcms.service');

async function addApplicantToGroup(groupId, userId, applicantData) {
  const group = await prisma.groupBatch.findFirst({
    where: { id: groupId, userId },
    include: { dossiers: true },
  });

  if (!group) {
    const error = new Error('Group not found or unauthorized');
    error.statusCode = 404;
    throw error;
  }

  let dossier = group.dossiers[0];
  if (!dossier) {
    const {
      country,
      category,
      resolvedVisaType,
      resolvedVisaPurpose,
      configurationVersionId,
    } = await resolveGroupCountryAndVcmsInTx(prisma, {
      destination: group.destination,
      duration: group.duration,
      projectReason: group.projectReason,
    });

    dossier = await prisma.dossier.create({
      data: {
        dossierNumber: `GRP-${group.code}-${Date.now().toString().slice(-4)}`,
        portalType: 'GROUP_AGENT',
        userId,
        groupBatchId: group.id,
        countryId: country.id,
        visaCategoryId: category.id,
        visaTypeId: resolvedVisaType?.id || null,
        visaPurposeId: resolvedVisaPurpose?.id || null,
        configurationVersionId: configurationVersionId || null,
      },
    });
  }

  const existingCount = await prisma.applicant.count({ where: { dossierId: dossier.id } });
  const applicant = await prisma.applicant.create({
    data: {
      dossierId: dossier.id,
      firstName: applicantData.firstName || applicantData.name?.split(' ')[0] || 'Applicant',
      lastName: applicantData.lastName || applicantData.name?.split(' ').slice(1).join(' ') || '',
      passportNumber: applicantData.passportNumber || applicantData.passport || 'P0000000',
      familyRole: existingCount === 0 ? 'PRIMARY' : 'OTHER',
      displayOrder: existingCount,
      formDataJson: applicantData.formData || null,
    },
  });

  await syncGroupFinancialsInTx(groupId, userId);

  return applicant;
}

async function removeApplicantFromGroup(groupId, applicantId, userId) {
  const group = await prisma.groupBatch.findFirst({
    where: { id: groupId, userId },
    include: { dossiers: { include: { applicants: true } } },
  });

  if (!group) {
    const error = new Error('Group not found');
    error.statusCode = 404;
    throw error;
  }

  const belongs = group.dossiers.some((d) => d.applicants.some((a) => a.id === applicantId));
  if (!belongs) {
    const error = new Error('Applicant does not belong to this group');
    error.statusCode = 404;
    throw error;
  }

  const deleted = await prisma.applicant.delete({
    where: { id: applicantId },
  });

  await syncGroupFinancialsInTx(groupId, userId);

  return deleted;
}

async function saveApplicantFormInGroup(groupId, applicantId, formData, userId) {
  const group = await prisma.groupBatch.findFirst({
    where: { id: groupId, userId },
    include: { dossiers: { include: { applicants: true } } },
  });

  if (!group) {
    const error = new Error('Group not found');
    error.statusCode = 404;
    throw error;
  }

  const targetApplicant = group.dossiers
    .flatMap((d) => d.applicants)
    .find((a) => a.id === applicantId);

  if (!targetApplicant) {
    const error = new Error('Applicant not found in this group');
    error.statusCode = 404;
    throw error;
  }

  const existingForm = targetApplicant.formDataJson && typeof targetApplicant.formDataJson === 'object'
    ? targetApplicant.formDataJson
    : {};

  const updateFields = {
    formDataJson: {
      ...existingForm,
      ...formData,
      lastSavedAt: new Date().toISOString(),
    },
  };

  if (formData.firstName) updateFields.firstName = formData.firstName;
  if (formData.lastName) updateFields.lastName = formData.lastName;
  if (formData.passportNumber) updateFields.passportNumber = formData.passportNumber;
  if (formData.birthDate || formData.dob) {
    const d = new Date(formData.birthDate || formData.dob);
    if (!isNaN(d.getTime())) updateFields.birthDate = d;
  }
  if (formData.nationality) updateFields.nationality = formData.nationality;
  if (formData.gender) updateFields.gender = formData.gender;

  return prisma.applicant.update({
    where: { id: applicantId },
    data: updateFields,
  });
}

async function getCustomerSelfFillData(groupId, applicantId) {
  const group = await prisma.groupBatch.findUnique({
    where: { id: groupId },
    include: {
      user: {
        select: {
          fullName: true,
          companyName: true,
          email: true,
          phone: true,
        },
      },
      dossiers: {
        include: {
          country: true,
          visaType: true,
          visaPurpose: true,
          applicants: {
            where: { id: applicantId },
            include: { documents: true },
          },
        },
      },
    },
  });

  if (!group) {
    const error = new Error('Group not found or invalid link');
    error.statusCode = 404;
    throw error;
  }

  const matchedDossier = group.dossiers?.find((d) => d.applicants && d.applicants.length > 0) || group.dossiers?.[0];
  const applicant = matchedDossier?.applicants?.[0];
  if (!applicant) {
    const error = new Error('Traveler record not found in this group');
    error.statusCode = 404;
    throw error;
  }

  let vcms = null;
  try {
    vcms = await vcmsService.getApplicantAnswersAndSchema({
      dossierId: applicant.dossierId,
      applicantId: applicant.id,
    });
  } catch (err) {
    console.warn('Could not load VCMS schema for traveler self-fill:', err.message);
  }

  const resolvedCountryName =
    matchedDossier?.country?.nameEn ||
    vcms?.schema?.purpose?.country?.nameEn ||
    group.destination;

  return {
    group: {
      id: group.id,
      dossierId: applicant.dossierId,
      name: group.name,
      code: group.code,
      destination: resolvedCountryName || group.destination,
      countryId: matchedDossier?.countryId || vcms?.schema?.purpose?.country?.id || null,
      countryCode: matchedDossier?.country?.code || vcms?.schema?.purpose?.country?.code || null,
      countryName: resolvedCountryName,
      visaTypeName: matchedDossier?.visaType?.nameEn || vcms?.visaType?.nameEn || vcms?.schema?.purpose?.visaType?.nameEn || null,
      visaPurposeName: matchedDossier?.visaPurpose?.nameEn || vcms?.visaPurpose?.nameEn || vcms?.schema?.purpose?.nameEn || null,
      projectReason: group.projectReason || 'Tourism',
      travelDate: group.travelDate,
      duration: group.duration,
      agencyName: group.user?.companyName || group.user?.fullName || 'EuroTech Travel Partner',
      agencyPhone: group.user?.phone,
      agencyEmail: group.user?.email,
    },
    applicant: {
      id: applicant.id,
      firstName: applicant.firstName,
      lastName: applicant.lastName,
      passportNumber: applicant.passportNumber,
      birthDate: applicant.birthDate,
      nationality: applicant.nationality,
      gender: applicant.gender,
      dossierId: applicant.dossierId,
      formDataJson: applicant.formDataJson || {},
      documents: applicant.documents || [],
    },
    vcms,
  };
}

async function submitCustomerSelfFill(groupId, applicantId, payload = {}) {
  const applicant = await prisma.applicant.findFirst({
    where: { id: applicantId, dossier: { groupBatchId: groupId } },
    include: { dossier: true },
  });

  if (!applicant) {
    const error = new Error('Traveler not found in group');
    error.statusCode = 404;
    throw error;
  }

  // 1. Persist VCMS answers FIRST so core Applicant columns & formDataJson PDF sync run cleanly
  if (Array.isArray(payload.vcmsAnswers) && payload.vcmsAnswers.length > 0) {
    await vcmsService.saveApplicantQuestionAnswers({
      dossierId: applicant.dossierId,
      applicantId: applicant.id,
      answers: payload.vcmsAnswers,
    });
  }

  // 2. Re-read fresh applicant record AFTER VCMS save so synced core fields & formDataJson are NEVER overwritten
  const freshApplicant = await prisma.applicant.findUnique({
    where: { id: applicantId },
  });

  const updateData = {};
  if (payload.firstName && String(payload.firstName).trim()) {
    updateData.firstName = String(payload.firstName).trim();
  }
  if (payload.lastName && String(payload.lastName).trim()) {
    updateData.lastName = String(payload.lastName).trim();
  }
  if (payload.passportNumber && String(payload.passportNumber).trim()) {
    updateData.passportNumber = String(payload.passportNumber).trim().toUpperCase();
  }
  if (payload.birthDate || payload.dob) {
    const parsedDob = new Date(payload.birthDate || payload.dob);
    if (!isNaN(parsedDob.getTime())) {
      updateData.birthDate = parsedDob;
    }
  }
  if (payload.nationality && String(payload.nationality).trim()) {
    updateData.nationality = String(payload.nationality).trim();
  }
  if (payload.gender && String(payload.gender).trim()) {
    updateData.gender = String(payload.gender).trim();
  }

  const currentJson =
    freshApplicant?.formDataJson && typeof freshApplicant.formDataJson === 'object'
      ? freshApplicant.formDataJson
      : {};
  const extraFormData =
    payload.formDataJson && typeof payload.formDataJson === 'object'
      ? payload.formDataJson
      : payload.formData && typeof payload.formData === 'object'
        ? payload.formData
        : {};

  // Only merge non-empty legacy keys so VCMS-synced values are preserved intact
  const cleanedExtra = {};
  for (const [k, v] of Object.entries(extraFormData)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      cleanedExtra[k] = v;
    }
  }

  const mergedJson = {
    ...currentJson,
    ...cleanedExtra,
    ...(payload.stayDuration ? { stayDuration: payload.stayDuration } : {}),
    ...(payload.accommodation ? { accommodation: payload.accommodation } : {}),
    ...(payload.contactEmail ? { contactEmail: payload.contactEmail } : {}),
    ...(payload.contactPhone ? { contactPhone: payload.contactPhone } : {}),
    ...(payload.birthDate || payload.dob ? { dob: payload.birthDate || payload.dob } : {}),
    ...(payload.issueDate ? { issueDate: payload.issueDate } : {}),
    ...(payload.expiryDate ? { expiryDate: payload.expiryDate } : {}),
    selfFilledAt: new Date().toISOString(),
  };

  updateData.formDataJson = mergedJson;

  const updated = await prisma.applicant.update({
    where: { id: applicantId },
    data: updateData,
    include: { documents: true },
  });

  let refreshedVcms = null;
  try {
    refreshedVcms = await vcmsService.getApplicantAnswersAndSchema({
      dossierId: applicant.dossierId,
      applicantId: applicant.id,
    });
  } catch (_) {}

  return {
    ...updated,
    vcms: refreshedVcms,
  };
}

module.exports = {
  addApplicantToGroup,
  removeApplicantFromGroup,
  saveApplicantFormInGroup,
  getCustomerSelfFillData,
  submitCustomerSelfFill,
};

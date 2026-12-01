const prisma = require('../../../config/db');
const { generateDossierNumber } = require('../../../utils/dossierCode.util');
const { calculatePortalFees } = require('../../../utils/finance.util');
const { getPricingCatalog } = require('../../service/pricingConfig.service');
const {
  buildPackageSnapshot,
  reconstructLegacyPackageSnapshot,
} = require('../../service/packageSnapshot.util');
const {
  APPLICANT_ORDER_BY,
  sanitizeCoApplicantRole,
  sortDossierApplicants,
} = require('../../../utils/applicantOrder.util');
const { resolveDossierVcmsBundle } = require('../../vcms/services/vcms.service');

function computeApplicantDocumentStats(docs = []) {
  let verified = 0;
  let pending = 0;
  let needsCorrection = 0;
  let rejected = 0;

  for (const d of docs || []) {
    switch (d?.status) {
      case 'VERIFIED':
        verified += 1;
        break;
      case 'NEEDS_CORRECTION':
        needsCorrection += 1;
        break;
      case 'REJECTED':
        rejected += 1;
        break;
      default:
        pending += 1;
        break;
    }
  }

  return {
    total: (docs || []).length,
    verified,
    pending,
    needsCorrection,
    rejected,
  };
}

async function createDossier({
  userId,
  portalType = 'INDIVIDUAL',
  countryId,
  visaCategoryId,
  visaTypeId,
  visaPurposeId,
  configurationVersionId,
  costCenter,
  department,
  package: selectedPackage,
  services,
  applicantsCount = 1,
  applicants,
  primaryApplicant,
}) {
  const country = await prisma.country.findUnique({ where: { id: countryId } });
  if (!country) {
    throw new Error('Invalid country');
  }

  let resolvedVisaPurpose = null;
  let resolvedVisaType = null;
  let resolvedCategoryId = visaCategoryId;

  if (visaPurposeId) {
    resolvedVisaPurpose = await prisma.visaPurpose.findUnique({
      where: { id: visaPurposeId },
      include: { visaType: true },
    });
    if (resolvedVisaPurpose) {
      resolvedVisaType = resolvedVisaPurpose.visaType;
      if (!resolvedCategoryId && resolvedVisaPurpose.legacyVisaCategoryId) {
        resolvedCategoryId = resolvedVisaPurpose.legacyVisaCategoryId;
      }
    }
  } else if (visaTypeId) {
    resolvedVisaType = await prisma.visaType.findUnique({ where: { id: visaTypeId } });
  }

  let visaCategory = resolvedCategoryId
    ? await prisma.visaCategory.findUnique({ where: { id: resolvedCategoryId } })
    : null;
  if (!visaCategory) {
    visaCategory = await prisma.visaCategory.findFirst({ where: { countryId } });
  }
  if (!visaCategory) {
    throw new Error('Invalid country or visa category');
  }

  // Lock to latest published ConfigurationVersion of this country if none specified
  let resolvedVersionId = configurationVersionId || null;
  if (!resolvedVersionId) {
    const activeVersion = await prisma.configurationVersion.findFirst({
      where: {
        countryId,
        status: 'ACTIVE',
      },
      orderBy: { versionNumber: 'desc' },
      select: { id: true },
    });
    resolvedVersionId = activeVersion?.id || null;
  }

  const catalog = await getPricingCatalog();
  const effectivePax = Array.isArray(applicants) && applicants.length > 0 ? applicants.length : Math.max(1, Number(applicantsCount) || 1);
  const resolvedPkg = selectedPackage || (services && services.activePackage) || 'standard';

  const dynamicConsularFee =
    resolvedVisaPurpose?.consularFeeOverride ??
    resolvedVisaType?.defaultFeeEur ??
    Number(visaCategory.baseFee) ??
    catalog.baseFees?.schengenShortStayFeeEur ??
    80.0;

  const fees = calculatePortalFees({
    portalType,
    paxCount: effectivePax,
    activePackage: resolvedPkg,
    services,
    baseConsularFee: Number(dynamicConsularFee),
    catalog,
  });

  const dossierNumber = generateDossierNumber(country.code, 'AZ');
  const matchedPkgObj = (catalog.packages || []).find(
    (p) => String(p.id).toLowerCase() === String(resolvedPkg).toLowerCase()
  );
  const initialPackageSnapshot = buildPackageSnapshot(matchedPkgObj, catalog, {
    isLocked: false,
    fallbackId: resolvedPkg,
  });

  const dossier = await prisma.dossier.create({
    data: {
      dossierNumber,
      portalType,
      userId,
      countryId,
      visaCategoryId: visaCategory.id,
      visaTypeId: resolvedVisaType?.id || visaTypeId || null,
      visaPurposeId: resolvedVisaPurpose?.id || visaPurposeId || null,
      configurationVersionId: resolvedVersionId,
      currentStep: 1,
      status: 'RECEIVED',
      costCenter,
      department,
      governmentFee: fees.govFeePerPax,
      serviceFee: fees.serviceFeePerPaxForDossier,
      extraServicesFee: fees.extraServicesTotalForDossier,
      totalAmount: fees.grandTotalEur,
      packageSnapshotJson: initialPackageSnapshot,
      statusHistory: {
        create: {
          fromStatus: 'RECEIVED',
          toStatus: 'RECEIVED',
          changedByUserId: userId,
          notes: 'Dossier initialized at Step 1',
        },
      },
    },
    include: {
      country: true,
      visaCategory: true,
      visaType: true,
      visaPurpose: true,
    },
  });

  // Automatically create the primary applicant and any co-applicants in database
  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    const pApp = primaryApplicant || (Array.isArray(applicants) && applicants[0]) || {};
    const nameParts = (user?.fullName || '').trim().split(' ').filter(Boolean);
    const firstName = pApp.firstName || nameParts[0] || 'Müştəri';
    const lastName = pApp.lastName || nameParts.slice(1).join(' ') || '';
    const passportNumber = pApp.passportNumber || user?.passportNumber || '';
    const nationality = pApp.nationality || 'AZ';
    const gender = pApp.gender || 'MALE';
    const birthDate = pApp.birthDate || pApp.dob ? new Date(pApp.birthDate || pApp.dob) : null;

    await prisma.applicant.create({
      data: {
        dossierId: dossier.id,
        firstName,
        lastName,
        passportNumber,
        nationality,
        gender,
        birthDate: birthDate && !isNaN(birthDate.getTime()) ? birthDate : null,
        familyRole: 'PRIMARY',
        displayOrder: 0,
        formDataJson: {
          firstName,
          lastName,
          passportNumber,
          homeEmail: user?.email || '',
          homePhone: user?.phone || '',
          nationality: nationality === 'AZ' ? 'Azerbaijan' : nationality,
          gender,
          destination: country.nameEn,
          purpose: 'Tourism',
          package: resolvedPkg,
          ...(pApp.formDataJson || {}),
        },
      },
    });

    // If co-applicants were supplied during creation, save them directly to database
    if (Array.isArray(applicants) && applicants.length > 1) {
      for (let i = 1; i < applicants.length; i++) {
        const coApp = applicants[i];
        if (!coApp || (!coApp.firstName && !coApp.lastName)) continue;
        const coDob = coApp.birthDate || coApp.dob ? new Date(coApp.birthDate || coApp.dob) : null;
        await prisma.applicant.create({
          data: {
            dossierId: dossier.id,
            firstName: coApp.firstName || 'Co-Applicant',
            lastName: coApp.lastName || '',
            passportNumber: coApp.passportNumber || '',
            nationality: coApp.nationality || 'AZ',
            gender: coApp.gender || 'MALE',
            birthDate: coDob && !isNaN(coDob.getTime()) ? coDob : null,
            familyRole: sanitizeCoApplicantRole(coApp.familyRole, 'SPOUSE'),
            displayOrder: i,
            formDataJson: {
              firstName: coApp.firstName,
              lastName: coApp.lastName,
              passportNumber: coApp.passportNumber || '',
              nationality: coApp.nationality || 'Azerbaijan',
              destination: country.nameEn,
              package: resolvedPkg,
              ...(coApp.formDataJson || {}),
            },
          },
        });
      }
    }

    // Atomically create AdditionalService records for bundled package services & custom add-ons
    if (portalType === 'INDIVIDUAL') {
      const pkgObj = (catalog.packages || []).find(
        (p) => String(p.id).toLowerCase() === String(resolvedPkg).toLowerCase()
      );
      const bundledCodes = new Set(Array.isArray(pkgObj?.includedServiceIds) ? pkgObj.includedServiceIds : []);
      const serviceCodes = new Set(bundledCodes);
      if (services && typeof services === 'object') {
        if (services.lounge) serviceCodes.add('PREMIUM_LOUNGE');
        if (services.insurance) serviceCodes.add('TRAVEL_INSURANCE');
        if (services.filePrep) serviceCodes.add('FILE_PREPARATION');
        if (services.courier) serviceCodes.add('COURIER');
        if (services.photo) serviceCodes.add('BIOMETRIC_PHOTO');
        if (services.formAssist) serviceCodes.add('FORM_ASSIST');
        if (services.express) serviceCodes.add('EXPRESS_PROCESSING');
        if (services.translation) serviceCodes.add('TRANSLATION_APOSTILLE');
        if (services.sms) serviceCodes.add('SMS_TRACKING');
        if (services.hotelFlight) {
          serviceCodes.add('HOTEL_BOOKING');
          serviceCodes.add('FLIGHT_BOOKING');
        }
      }

      for (const srvCode of Array.from(serviceCodes)) {
        const srvDef = (catalog.services || []).find((s) => s.id === srvCode);
        const srvPrice = Number(srvDef?.priceEur ?? 0);
        const isBundled = bundledCodes.has(srvCode);
        await prisma.additionalService.create({
          data: {
            dossierId: dossier.id,
            serviceType: srvCode,
            price: srvPrice,
            status: 'ACTIVE',
            metadataJson: isBundled
              ? { package: resolvedPkg, bundledInPackage: resolvedPkg, packageName: pkgObj?.name }
              : { package: resolvedPkg, standaloneAddon: true },
          },
        });
      }
    }
  } catch (err) {
    console.error('Error auto-creating primary applicant for dossier:', err);
  }

  const result = await prisma.dossier.findUnique({
    where: { id: dossier.id },
    include: {
      country: true,
      visaType: true,
      visaPurpose: true,
      visaCategory: {
        include: {
          requiredDocTypes: true,
        },
      },
      applicants: { orderBy: APPLICANT_ORDER_BY },
    },
  });

  if (result && Array.isArray(result.applicants)) {
    result.applicants = sortDossierApplicants(result.applicants);
  }

  return result;
}

async function updateStep(dossierId, step) {
  return prisma.dossier.update({
    where: { id: dossierId },
    data: { currentStep: step },
  });
}

async function getDossierById(dossierId) {
  const dossier = await prisma.dossier.findUnique({
    where: { id: dossierId },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          fullName: true,
          phone: true,
          passportNumber: true,
          role: true,
          companyName: true,
          preferredLanguage: true,
        },
      },
      country: true,
      visaType: true,
      visaPurpose: true,
      configurationVersion: {
        select: {
          id: true,
          versionNumber: true,
          status: true,
          changeSummary: true,
          publishedAt: true,
        },
      },
      visaCategory: {
        include: {
          dynamicFields: true,
          requiredDocTypes: true,
        },
      },
      groupBatch: {
        include: {
          invoices: true,
          appointments: {
            include: { timeSlot: true, notifications: { orderBy: { sentAt: 'desc' }, take: 5 } },
          },
        },
      },
      applicants: {
        orderBy: APPLICANT_ORDER_BY,
        include: {
          questionAnswers: {
            select: {
              id: true,
              purposeQuestionConfigId: true,
              questionCode: true,
              valueText: true,
              selectedOptionCodesJson: true,
              structuredValueJson: true,
            },
          },
        },
      },
      documents: {
        include: {
          applicant: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              passportNumber: true,
              familyRole: true,
              displayOrder: true,
            },
          },
          additionalDocumentRequest: {
            select: {
              id: true,
              documentCode: true,
              title: true,
              description: true,
              isMandatory: true,
              dueDate: true,
              status: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      },
      additionalDocumentRequests: {
        include: {
          applicant: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              passportNumber: true,
              familyRole: true,
              displayOrder: true,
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
        },
        orderBy: { createdAt: 'desc' },
      },
      appointments: {
        include: { timeSlot: true, notifications: { orderBy: { sentAt: 'desc' }, take: 5 } },
        orderBy: { createdAt: 'desc' },
      },
      services: true,
      transactions: {
        orderBy: { createdAt: 'desc' },
      },
      promoRedemptions: {
        orderBy: { reservedAt: 'desc' },
      },
      statusHistory: {
        orderBy: { createdAt: 'desc' },
      },
    },
  });

  if (!dossier) {
    throw new Error('Dossier not found');
  }

  // If this dossier belongs to a Corporate or Tour Operator GroupBatch with sibling dossiers,
  // aggregate all group applicants, documents, and additional requests so Admin always sees everyone in the group.
  if (dossier.groupBatchId) {
    const siblingDossiers = await prisma.dossier.findMany({
      where: {
        groupBatchId: dossier.groupBatchId,
        id: { not: dossier.id },
      },
      include: {
        applicants: {
          orderBy: APPLICANT_ORDER_BY,
          include: {
            questionAnswers: {
              select: {
                id: true,
                purposeQuestionConfigId: true,
                questionCode: true,
                valueText: true,
                selectedOptionCodesJson: true,
                structuredValueJson: true,
              },
            },
          },
        },
        documents: {
          include: {
            applicant: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                passportNumber: true,
                familyRole: true,
                displayOrder: true,
              },
            },
            additionalDocumentRequest: {
              select: {
                id: true,
                documentCode: true,
                title: true,
                description: true,
                isMandatory: true,
                dueDate: true,
                status: true,
              },
            },
          },
          orderBy: { createdAt: 'desc' },
        },
        additionalDocumentRequests: {
          include: {
            applicant: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                passportNumber: true,
                familyRole: true,
                displayOrder: true,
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
          },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    if (siblingDossiers.length > 0) {
      const seenAppIds = new Set((dossier.applicants || []).map((a) => a.id));
      const seenDocIds = new Set((dossier.documents || []).map((d) => d.id));
      const seenReqIds = new Set((dossier.additionalDocumentRequests || []).map((r) => r.id));

      for (const sib of siblingDossiers) {
        for (const app of sib.applicants || []) {
          if (app?.id && !seenAppIds.has(app.id)) {
            seenAppIds.add(app.id);
            dossier.applicants.push(app);
          }
        }
        for (const doc of sib.documents || []) {
          if (doc?.id && !seenDocIds.has(doc.id)) {
            seenDocIds.add(doc.id);
            dossier.documents.push(doc);
          }
        }
        for (const reqItem of sib.additionalDocumentRequests || []) {
          if (reqItem?.id && !seenReqIds.has(reqItem.id)) {
            seenReqIds.add(reqItem.id);
            dossier.additionalDocumentRequests.push(reqItem);
          }
        }
      }
    }
  }

  if (dossier && Array.isArray(dossier.applicants)) {
    dossier.applicants = sortDossierApplicants(dossier.applicants, dossier.user);
  }

  // Group documents per applicant cleanly while preserving top-level dossier.documents
  const applicantIdSet = new Set((dossier.applicants || []).map((a) => a.id));
  const docsByApplicantId = new Map();
  const unassignedDocuments = [];

  for (const doc of dossier.documents || []) {
    if (doc.applicantId && applicantIdSet.has(doc.applicantId)) {
      if (!docsByApplicantId.has(doc.applicantId)) {
        docsByApplicantId.set(doc.applicantId, []);
      }
      docsByApplicantId.get(doc.applicantId).push(doc);
    } else {
      unassignedDocuments.push(doc);
    }
  }

  // Resolve VCMS schema ONCE and compute per-applicant answers, progress, and required docs in memory
  let vcmsBundle = { vcmsSchema: null, applicantEnrichmentsById: {} };
  try {
    vcmsBundle = await resolveDossierVcmsBundle(dossier);
  } catch (vcmsErr) {
    console.warn('[getDossierById] Could not resolve VCMS bundle:', vcmsErr?.message || vcmsErr);
  }

  const requestsByApplicantId = new Map();
  for (const reqItem of dossier.additionalDocumentRequests || []) {
    if (!reqItem?.applicantId) continue;
    if (!requestsByApplicantId.has(reqItem.applicantId)) {
      requestsByApplicantId.set(reqItem.applicantId, []);
    }
    requestsByApplicantId.get(reqItem.applicantId).push(reqItem);
  }

  dossier.vcmsSchema = vcmsBundle.vcmsSchema || null;
  dossier.unassignedDocuments = unassignedDocuments;

  if (Array.isArray(dossier.applicants)) {
    dossier.applicants = dossier.applicants.map((app) => {
      const appDocs = docsByApplicantId.get(app.id) || [];
      const enrichment = vcmsBundle.applicantEnrichmentsById?.[app.id] || {};
      return {
        ...app,
        documents: appDocs,
        documentStats: computeApplicantDocumentStats(appDocs),
        vcmsAnswersByCode: enrichment.vcmsAnswersByCode || {},
        vcmsProgress: enrichment.vcmsProgress || null,
        requiredDocuments: enrichment.requiredDocuments || [],
        additionalDocumentRequests: requestsByApplicantId.get(app.id) || [],
      };
    });
  }

  return dossier;
}

async function getUserDossiers(userId) {
  let dossiers = await prisma.dossier.findMany({
    where: { userId },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          fullName: true,
          phone: true,
          passportNumber: true,
          role: true,
          companyName: true,
          preferredLanguage: true,
        },
      },
      country: true,
      visaType: true,
      visaPurpose: true,
      configurationVersion: {
        select: {
          id: true,
          versionNumber: true,
          status: true,
          changeSummary: true,
          publishedAt: true,
        },
      },
      visaCategory: {
        include: {
          dynamicFields: true,
          requiredDocTypes: true,
        },
      },
      groupBatch: {
        include: {
          invoices: true,
          appointments: {
            include: { timeSlot: true, notifications: { orderBy: { sentAt: 'desc' }, take: 5 } },
          },
        },
      },
      applicants: {
        orderBy: APPLICANT_ORDER_BY,
        include: {
          questionAnswers: {
            select: {
              id: true,
              purposeQuestionConfigId: true,
              questionCode: true,
              valueText: true,
              selectedOptionCodesJson: true,
              structuredValueJson: true,
            },
          },
        },
      },
      documents: {
        include: {
          additionalDocumentRequest: {
            select: {
              id: true,
              documentCode: true,
              title: true,
              description: true,
              isMandatory: true,
              dueDate: true,
              status: true,
            },
          },
        },
      },
      additionalDocumentRequests: {
        where: { status: { not: 'CANCELLED' } },
        include: {
          applicant: {
            select: { id: true, firstName: true, lastName: true, passportNumber: true, familyRole: true },
          },
          uploadedDocument: true,
        },
        orderBy: { createdAt: 'desc' },
      },
      appointments: {
        include: { timeSlot: true, notifications: { orderBy: { sentAt: 'desc' }, take: 5 } },
        orderBy: { createdAt: 'desc' },
      },
      services: true,
      transactions: {
        orderBy: { createdAt: 'desc' },
      },
      promoRedemptions: {
        orderBy: { reservedAt: 'desc' },
      },
      statusHistory: {
        orderBy: { createdAt: 'desc' },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  // Ensure every existing dossier in DB has at least 1 primary applicant and a frozen snapshot if PAID
  let cachedCatalogForSnapshot = null;
  for (const dossier of dossiers) {
    if (dossier.applicants && dossier.applicants.length > 0) {
      dossier.applicants = sortDossierApplicants(dossier.applicants, dossier.user);
    }
    if ((!dossier.applicants || dossier.applicants.length === 0) && dossier.user) {
      try {
        const nameParts = (dossier.user.fullName || '').trim().split(' ').filter(Boolean);
        const firstName = nameParts[0] || 'Müştəri';
        const lastName = nameParts.slice(1).join(' ') || '';
        const created = await prisma.applicant.create({
          data: {
            dossierId: dossier.id,
            firstName,
            lastName,
            passportNumber: dossier.user.passportNumber || 'A00000000',
            familyRole: 'PRIMARY',
            formDataJson: {
              firstName,
              lastName,
              passportNumber: dossier.user.passportNumber || '',
              homeEmail: dossier.user.email || '',
              homePhone: dossier.user.phone || '',
            },
          },
        });
        dossier.applicants = [created];
      } catch (err) {}
    }

    // Lazily freeze legacy PAID dossiers that were settled before packageSnapshotJson existed
    if (dossier.paymentStatus === 'PAID' && (!dossier.packageSnapshotJson || !dossier.packageSnapshotJson.isLocked)) {
      try {
        if (!cachedCatalogForSnapshot) {
          cachedCatalogForSnapshot = await getPricingCatalog();
        }
        const existingSnap =
          dossier.packageSnapshotJson && typeof dossier.packageSnapshotJson === 'object'
            ? dossier.packageSnapshotJson
            : null;
        const lockedSnap = existingSnap && existingSnap.id
          ? { ...existingSnap, isLocked: true, lockedAt: existingSnap.lockedAt || new Date().toISOString() }
          : reconstructLegacyPackageSnapshot(dossier, cachedCatalogForSnapshot);

        await prisma.dossier.update({
          where: { id: dossier.id },
          data: { packageSnapshotJson: lockedSnap },
        });
        dossier.packageSnapshotJson = lockedSnap;
      } catch (snapErr) {
        console.warn('Legacy package snapshot backfill notice:', snapErr.message);
      }
    }
  }

  return dossiers;
}

module.exports = {
  createDossier,
  updateStep,
  getDossierById,
  getUserDossiers,
};

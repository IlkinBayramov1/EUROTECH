const prisma = require('../../config/db');
const { SERVICE_PRICES, DEFAULT_EUR_TO_AZN_RATE, convertEurToAzn } = require('../../config/constants');
const { getPricingCatalog } = require('./pricingConfig.service');
const { calculatePortalFees } = require('../../utils/finance.util');
const {
  buildPackageSnapshot,
  resolveEffectivePackageSnapshot,
  isValidPackageUpgrade,
  computePackageUpgradeCost,
  normalizePkgId,
} = require('./packageSnapshot.util');

const CANONICAL_ALIASES = {
  LOUNGE: 'PREMIUM_LOUNGE',
  PREMIUM_LOUNGE: 'PREMIUM_LOUNGE',
  VIP_LOUNGE: 'PREMIUM_LOUNGE',
  FILEPREP: 'FILE_PREPARATION',
  FILE_PREPARATION: 'FILE_PREPARATION',
  INSURANCE: 'TRAVEL_INSURANCE',
  TRAVEL_INSURANCE: 'TRAVEL_INSURANCE',
  HOTEL: 'HOTEL_BOOKING',
  HOTEL_BOOKING: 'HOTEL_BOOKING',
  FLIGHT: 'FLIGHT_BOOKING',
  FLIGHT_BOOKING: 'FLIGHT_BOOKING',
  FORMASSIST: 'FORM_ASSIST',
  FORM_ASSIST: 'FORM_ASSIST',
  FORM_FILLING: 'FORM_ASSIST',
  COURIER: 'COURIER',
  PHOTO: 'BIOMETRIC_PHOTO',
  PHOTO_PRINT: 'BIOMETRIC_PHOTO',
  BIOMETRIC_PHOTO: 'BIOMETRIC_PHOTO',
  EXPRESS: 'EXPRESS_PROCESSING',
  EXPRESS_PROCESSING: 'EXPRESS_PROCESSING',
  TRANSLATION: 'TRANSLATION_APOSTILLE',
  TRANSLATION_APOSTILLE: 'TRANSLATION_APOSTILLE',
  SMS: 'SMS_TRACKING',
  SMS_TRACKING: 'SMS_TRACKING',
};

const STAFF_ROLES = ['ADMIN', 'OPERATOR', 'MANAGER'];

function assertDossierAccess(dossier, user) {
  if (!user) return;
  if (STAFF_ROLES.includes(user.role)) return;
  if (dossier.userId !== user.id) {
    const err = new Error('Bu dosyaya müdaxilə icazəniz yoxdur.');
    err.statusCode = 403;
    throw err;
  }
}

function resolveServiceType(rawType) {
  if (!rawType) return 'FILE_PREPARATION';
  const clean = String(rawType).trim().toUpperCase().replace(/[\s-]/g, '_');
  return CANONICAL_ALIASES[clean] || clean;
}

async function getDynamicPricingSettings(tx = prisma) {
  const fullCatalog = await getPricingCatalog(tx);
  const eurToAznRate = Number(fullCatalog.baseFees?.eurToAznRate || DEFAULT_EUR_TO_AZN_RATE) || 1.85;
  const prices = { ...SERVICE_PRICES };

  for (const s of fullCatalog.services || []) {
    if (s && s.id) {
      prices[s.id] = Number(s.priceEur ?? s.price ?? 0.0);
    }
  }

  return {
    eurToAznRate,
    prices,
    fullCatalog,
  };
}

async function getServiceCatalog() {
  const fullCatalog = await getPricingCatalog();
  const activeServices = (fullCatalog.services || []).filter((s) => s.isActive !== false);
  const activePackages = (fullCatalog.packages || []).filter((p) => p.isActive !== false);

  return {
    catalog: activeServices,
    services: activeServices,
    packages: activePackages,
    baseFees: fullCatalog.baseFees,
    exchangeRate: fullCatalog.exchangeRate,
    currency: 'EUR',
  };
}

function isServiceBundledInPackage(serviceRow) {
  const meta =
    serviceRow?.metadataJson && typeof serviceRow.metadataJson === 'object' ? serviceRow.metadataJson : {};
  return Boolean(meta.bundledInPackage);
}

function computeDossierTotals(dossier, allServices) {
  const totalExtraFee = Number(allServices.reduce((sum, s) => sum + Number(s.price || 0), 0).toFixed(2));
  const passengerMultiplier = Math.max(1, (dossier.applicants || []).length);
  const baseTotal = Number(((Number(dossier.governmentFee || 0) + Number(dossier.serviceFee || 0)) * passengerMultiplier).toFixed(2));
  const updatedTotal = Number((baseTotal + totalExtraFee).toFixed(2));
  return { totalExtraFee, passengerMultiplier, baseTotal, updatedTotal };
}

/**
 * Delta-safe incremental total calculation when adding new paid add-on services.
 * Preserves multi-applicant package totals, custom Admin package prices, and prior promo credits,
 * and self-heals dossiers whose totalAmount was previously lower than settledCreditEur.
 */
function computeIncrementalDossierTotals(dossier, allServices, addedSubtotalEur, settledCreditEur = 0) {
  const { totalExtraFee: rawServicesSum, passengerMultiplier, baseTotal } = computeDossierTotals(dossier, allServices);
  const delta = Number(Math.max(0, Number(addedSubtotalEur || 0)).toFixed(2));
  const prevTotal = Number(dossier.totalAmount || 0);
  const prevExtra = Number(dossier.extraServicesFee || 0);

  const baselineTotal = Math.max(prevTotal, baseTotal, Number(settledCreditEur || 0));
  const updatedTotal = Number((baselineTotal + delta).toFixed(2));
  const totalExtraFee = Number(Math.max(prevExtra + delta, rawServicesSum).toFixed(2));
  return { totalExtraFee, passengerMultiplier, baseTotal, baselineTotal, updatedTotal };
}

/**
 * Delta-safe removal total calculation when cancelling a standalone add-on service.
 * Never wipes multi-applicant package pricing when removing a single standalone add-on.
 */
function computeRemovalDossierTotals(dossier, remainingServices, removedPriceEur) {
  const { passengerMultiplier, baseTotal } = computeDossierTotals(dossier, remainingServices);
  const delta = Number(Math.max(0, Number(removedPriceEur || 0)).toFixed(2));
  const prevTotal = Number(dossier.totalAmount || 0);
  const prevExtra = Number(dossier.extraServicesFee || 0);

  const totalExtraFee = Number(Math.max(0, prevExtra - delta).toFixed(2));
  const updatedTotal = Number(Math.max(baseTotal, prevTotal - delta).toFixed(2));
  return { totalExtraFee, passengerMultiplier, baseTotal, updatedTotal };
}

async function addServiceToDossier(arg1, arg2, arg3) {
  let dossierId, applicantId, rawType, metadataJson, user;
  if (typeof arg1 === 'object') {
    dossierId = arg1.dossierId;
    applicantId = arg1.applicantId;
    rawType = arg1.serviceType;
    metadataJson = arg1.metadataJson || {};
    user = arg1.user || null;
  } else {
    dossierId = arg1;
    rawType = arg2;
    metadataJson = arg3 || {};
  }

  const dossier = await prisma.dossier.findUnique({
    where: { id: dossierId },
    include: { services: true, applicants: true },
  });

  if (!dossier) {
    const err = new Error('Dossier not found');
    err.statusCode = 404;
    throw err;
  }
  assertDossierAccess(dossier, user);

  const { prices, eurToAznRate } = await getDynamicPricingSettings();
  const serviceType = resolveServiceType(rawType);
  const price = prices[serviceType] ?? 30.0;
  const targetAppId = applicantId || null;

  const existing = (dossier.services || []).find(
    (s) =>
      s.serviceType === serviceType &&
      s.status === 'ACTIVE' &&
      (s.applicantId === null || s.applicantId === targetAppId)
  );
  if (existing) {
    return existing;
  }

  const { getDossierSettledCreditEur } = require('../payment/wallet.service');
  const { settledCreditEur } = await getDossierSettledCreditEur(dossierId, prisma, eurToAznRate);

  const newService = await prisma.additionalService.create({
    data: {
      dossierId,
      applicantId: targetAppId,
      serviceType,
      price,
      metadataJson: {
        ...(metadataJson && typeof metadataJson === 'object' ? metadataJson : {}),
        standaloneAddon: true,
      },
    },
  });

  const allServices = await prisma.additionalService.findMany({
    where: { dossierId, status: 'ACTIVE' },
  });

  const { totalExtraFee, updatedTotal } = computeIncrementalDossierTotals(
    dossier,
    allServices,
    price,
    settledCreditEur
  );
  const remainingBalanceEur = Math.max(0, Number((updatedTotal - settledCreditEur).toFixed(2)));

  const updateData = {
    extraServicesFee: totalExtraFee,
    totalAmount: updatedTotal,
    paymentStatus: remainingBalanceEur > 0 ? 'PENDING' : dossier.paymentStatus,
  };
  if (dossier.currentStep < 6) {
    updateData.currentStep = 6;
  }

  await prisma.dossier.update({
    where: { id: dossierId },
    data: updateData,
  });

  return newService;
}

async function checkoutServices({ dossierId, user, items }) {
  if (!items || !Array.isArray(items) || items.length === 0) {
    throw new Error('At least one service must be selected for checkout');
  }

  return await prisma.$transaction(async (tx) => {
    const dossier = await tx.dossier.findUnique({
      where: { id: dossierId },
      include: { services: true, applicants: true },
    });

    if (!dossier) {
      const err = new Error('Dossier not found');
      err.statusCode = 404;
      throw err;
    }
    assertDossierAccess(dossier, user);

    const { prices, eurToAznRate } = await getDynamicPricingSettings(tx);
    const { getDossierSettledCreditEur } = require('../payment/wallet.service');
    const { settledCreditEur } = await getDossierSettledCreditEur(dossierId, tx, eurToAznRate);

    const createdServices = [];
    const seenKeys = new Set();
    let addedSubtotalEur = 0;

    for (const item of items) {
      const canonicalType = resolveServiceType(item.serviceType);
      const price = prices[canonicalType] ?? 30.0;
      const applicantId = item.applicantId || null;
      const dedupeKey = `${canonicalType}::${applicantId || 'ALL'}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      const alreadyActive = dossier.services.some(
        (s) =>
          s.serviceType === canonicalType &&
          s.status === 'ACTIVE' &&
          (s.applicantId === null || s.applicantId === applicantId)
      );
      if (alreadyActive) {
        continue;
      }

      const newService = await tx.additionalService.create({
        data: {
          dossierId,
          applicantId,
          serviceType: canonicalType,
          price,
          status: 'ACTIVE',
          metadataJson: {
            ...(item.metadataJson && typeof item.metadataJson === 'object' ? item.metadataJson : {}),
            standaloneAddon: true,
          },
        },
      });

      createdServices.push(newService);
      addedSubtotalEur += price;
    }

    if (createdServices.length === 0) {
      const err = new Error('Selected service(s) are already active on this dossier.');
      err.statusCode = 400;
      throw err;
    }

    const allServices = await tx.additionalService.findMany({
      where: { dossierId, status: 'ACTIVE' },
    });

    const { totalExtraFee, updatedTotal } = computeIncrementalDossierTotals(
      dossier,
      allServices,
      addedSubtotalEur,
      settledCreditEur
    );
    const remainingBalanceEur = Math.max(0, Number((updatedTotal - settledCreditEur).toFixed(2)));

    const updateDossierData = {
      extraServicesFee: totalExtraFee,
      totalAmount: updatedTotal,
      paymentStatus: remainingBalanceEur > 0 ? 'PENDING' : dossier.paymentStatus,
    };
    if (dossier.currentStep < 6) {
      updateDossierData.currentStep = 6;
    }

    await tx.dossier.update({
      where: { id: dossierId },
      data: updateDossierData,
    });

    return {
      message: `${createdServices.length} xidmət müraciətə əlavə edildi. Yekun ödənişi tamamlayın.`,
      services: createdServices,
      addedSubtotalEur: Number(addedSubtotalEur.toFixed(2)),
      addedSubtotalAzn: convertEurToAzn(addedSubtotalEur, eurToAznRate),
      remainingBalanceEur,
      remainingBalanceAzn: convertEurToAzn(remainingBalanceEur, eurToAznRate),
      currency: 'EUR',
      exchangeRate: eurToAznRate,
      updatedTotalAmount: updatedTotal,
      extraServicesFee: totalExtraFee,
      requiresPayment: remainingBalanceEur > 0,
    };
  });
}

async function removeServiceFromDossier(serviceId, user = null) {
  const service = await prisma.additionalService.findUnique({
    where: { id: serviceId },
    include: { dossier: { include: { applicants: true } } },
  });
  if (!service) {
    const err = new Error('Service not found');
    err.statusCode = 404;
    throw err;
  }
  assertDossierAccess(service.dossier, user);

  if (isServiceBundledInPackage(service) && !STAFF_ROLES.includes(user?.role)) {
    const err = new Error(
      'This service is included in your active package and cannot be removed individually.'
    );
    err.statusCode = 400;
    throw err;
  }

  await prisma.additionalService.delete({ where: { id: serviceId } });

  const dossierId = service.dossierId;
  const allServices = await prisma.additionalService.findMany({ where: { dossierId, status: 'ACTIVE' } });
  const { totalExtraFee, updatedTotal } = computeRemovalDossierTotals(
    service.dossier,
    allServices,
    service.price
  );

  const {
    refundToWallet,
    getDossierNetPaidEur,
    getDossierSettledCreditEur,
    getEurToAznRate,
  } = require('../payment/wallet.service');
  const eurToAznRate = await getEurToAznRate(prisma);
  const { settledCreditEur } = await getDossierSettledCreditEur(dossierId, prisma, eurToAznRate);

  const shouldRestorePaidStatus =
    service.dossier.paymentStatus === 'PENDING' &&
    settledCreditEur > 0 &&
    settledCreditEur + 0.005 >= updatedTotal;

  await prisma.dossier.update({
    where: { id: dossierId },
    data: {
      extraServicesFee: totalExtraFee,
      totalAmount: updatedTotal,
      ...(shouldRestorePaidStatus ? { paymentStatus: 'PAID' } : {}),
    },
  });

  let refundedToWallet = false;
  let refundedAmountEur = 0;
  if (service.dossier.paymentStatus === 'PAID' && Number(service.price) > 0) {
    try {
      const netPaidEur = await getDossierNetPaidEur(dossierId, prisma, eurToAznRate);

      // Separate base dossier promo discounts from add-on service promo discounts to prevent promo-to-cash arbitrage
      const appliedRedemptions = await prisma.promoCodeRedemption.findMany({
        where: { dossierId, status: 'APPLIED' },
        orderBy: { confirmedAt: 'desc' },
      });

      const baseDiscountsEur = appliedRedemptions
        .filter((r) => r.scope !== 'ADDITIONAL_SERVICES')
        .reduce((sum, r) => sum + Number(r.discountAmountEur || 0), 0);

      const addonRedemptions = appliedRedemptions.filter((r) => r.scope === 'ADDITIONAL_SERVICES');
      const addonDiscountsEur = addonRedemptions.reduce((sum, r) => sum + Number(r.discountAmountEur || 0), 0);

      // Add-on promo discounts cannot exceed the remaining active standalone add-on services
      const standaloneRemainingExtraFee = Number(
        allServices
          .filter((s) => !isServiceBundledInPackage(s))
          .reduce((sum, s) => sum + Number(s.price || 0), 0)
          .toFixed(2)
      );
      const retainedAddonDiscountEur = Math.min(addonDiscountsEur, standaloneRemainingExtraFee);
      const clawedBackAddonDiscountEur = Number(Math.max(0, addonDiscountsEur - retainedAddonDiscountEur).toFixed(2));

      if (clawedBackAddonDiscountEur > 0) {
        let remainingToClaw = clawedBackAddonDiscountEur;
        for (const r of addonRedemptions) {
          if (remainingToClaw <= 0) break;
          const rAmt = Number(r.discountAmountEur || 0);
          if (rAmt <= remainingToClaw + 0.005) {
            await prisma.promoCodeRedemption.update({
              where: { id: r.id },
              data: {
                status: 'REFUNDED',
                releasedAt: new Date(),
                releaseReason: `Add-on service cancelled: ${service.serviceType}`,
              },
            });
            remainingToClaw = Number(Math.max(0, remainingToClaw - rAmt).toFixed(2));
          } else {
            await prisma.promoCodeRedemption.update({
              where: { id: r.id },
              data: {
                discountAmountEur: Number((rAmt - remainingToClaw).toFixed(2)),
              },
            });
            remainingToClaw = 0;
          }
        }
        await prisma.$executeRaw`UPDATE Dossier SET discountAmount = GREATEST(0, discountAmount - ${clawedBackAddonDiscountEur}) WHERE id = ${dossierId}`;
      }

      const effectiveRemainingDiscountEur = Number((baseDiscountsEur + retainedAddonDiscountEur).toFixed(2));
      const requiredNetAfterRemoval = Math.max(0, Number((updatedTotal - effectiveRemainingDiscountEur).toFixed(2)));
      const refundableCashCap = Math.max(0, Number((netPaidEur - requiredNetAfterRemoval).toFixed(2)));
      const safeRefundEur = Number(Math.min(Number(service.price), refundableCashCap).toFixed(2));

      if (safeRefundEur > 0) {
        await refundToWallet({
          userId: service.dossier.userId,
          amountEur: safeRefundEur,
          reason: `Refund for cancelled service: ${service.serviceType}`,
          dossierId: service.dossierId,
        });
        refundedToWallet = true;
        refundedAmountEur = safeRefundEur;
      }
    } catch (refundErr) {
      console.error('Failed to issue wallet refund for removed service:', refundErr);
    }
  }

  return {
    message: refundedToWallet
      ? `Service removed. €${refundedAmountEur.toFixed(2)} refunded to your EuroTech Wallet.`
      : 'Service removed successfully',
    removedServiceId: serviceId,
    serviceType: service.serviceType,
    updatedTotalAmount: updatedTotal,
    extraServicesFee: totalExtraFee,
    refundedToWallet,
    refundedAmountEur,
  };
}

async function updateDossierPackage({ dossierId, groupBatchId, packageId, user }) {
  const fullCatalog = await getPricingCatalog();
  const normalizedPkgId = String(packageId || 'standard').trim().toLowerCase();
  const matchedPkg =
    (fullCatalog.packages || []).find(
      (p) => String(p.id).toLowerCase() === normalizedPkgId || String(p.code).toLowerCase() === normalizedPkgId
    ) || fullCatalog.packages[0];

  if (!matchedPkg) {
    const err = new Error('Selected payment package not found in catalog');
    err.statusCode = 404;
    throw err;
  }

  let targetDossier = null;
  if (dossierId) {
    targetDossier = await prisma.dossier.findUnique({
      where: { id: dossierId },
      include: { applicants: true, services: true, visaCategory: true, groupBatch: true },
    });
  } else if (groupBatchId) {
    const batch = await prisma.groupBatch.findUnique({
      where: { id: groupBatchId },
      include: { dossiers: { include: { applicants: true, services: true, visaCategory: true } } },
    });
    if (batch) {
      targetDossier = batch.dossiers?.[0] || null;
      if (targetDossier) targetDossier.groupBatch = batch;
    }
  }

  if (!targetDossier) {
    const err = new Error('Target dossier or batch not found');
    err.statusCode = 404;
    throw err;
  }

  assertDossierAccess(targetDossier, user);

  const isStaff = STAFF_ROLES.includes(String(user?.role || '').toUpperCase());
  const currentSnapshot = resolveEffectivePackageSnapshot(targetDossier, fullCatalog);

  if (!isStaff) {
    if (!isValidPackageUpgrade(currentSnapshot, matchedPkg)) {
      const err = new Error('Package downgrades are not allowed. You may only upgrade to a higher-tier package.');
      err.statusCode = 400;
      throw err;
    }
    if (String(targetDossier.paymentStatus || '').toUpperCase() === 'PAID') {
      const err = new Error('Paid dossiers must upgrade packages via the package upgrade checkout.');
      err.statusCode = 400;
      throw err;
    }
  }

  const paxCount = Math.max(1, (targetDossier.applicants || []).length);
  const portalType = targetDossier.portalType || 'INDIVIDUAL';
  const duration = targetDossier.groupBatch?.duration || 'short';
  const baseConsularFee =
    targetDossier.visaCategory?.baseFee !== undefined && targetDossier.visaCategory?.baseFee !== null
      ? Number(targetDossier.visaCategory.baseFee)
      : null;

  const fees = calculatePortalFees({
    portalType,
    paxCount,
    activePackage: matchedPkg.id,
    baseConsularFee,
    duration,
    catalog: fullCatalog,
  });

  // Update GroupBatch packageTier if linked
  const resolvedBatchId = groupBatchId || targetDossier.groupBatchId;
  if (resolvedBatchId) {
    await prisma.groupBatch.update({
      where: { id: resolvedBatchId },
      data: { packageTier: matchedPkg.id },
    });
    // Also update any pending CorporateInvoice
    if ( prisma.corporateInvoice && typeof prisma.corporateInvoice.updateMany === 'function' ) {
      await prisma.corporateInvoice.updateMany({
        where: { groupBatchId: resolvedBatchId, status: 'PENDING' },
        data: { amount: fees.grandTotalEur },
      });
    }
  }

  // Update each applicant's formDataJson.package
  for (const app of targetDossier.applicants || []) {
    const existingJson = app.formDataJson && typeof app.formDataJson === 'object' ? app.formDataJson : {};
    await prisma.applicant.update({
      where: { id: app.id },
      data: {
        formDataJson: {
          ...existingJson,
          package: matchedPkg.id,
          packageName: matchedPkg.name,
        },
      },
    });
  }

  // Synchronize bundled AdditionalService rows for INDIVIDUAL dossiers while preserving standalone add-ons
  let standaloneAddonsTotalEur = 0;
  if (portalType === 'INDIVIDUAL') {
    const existingServices = targetDossier.services || [];
    const bundledIdsToDelete = existingServices
      .filter((s) => isServiceBundledInPackage(s) || (s.applicantId === null && !(s.metadataJson && s.metadataJson.standaloneAddon)))
      .map((s) => s.id);

    if (bundledIdsToDelete.length > 0) {
      await prisma.additionalService.deleteMany({
        where: { id: { in: bundledIdsToDelete } },
      });
    }

    const preservedStandalone = existingServices.filter(
      (s) => s.status === 'ACTIVE' && !bundledIdsToDelete.includes(s.id)
    );
    const includedIds = Array.isArray(matchedPkg.includedServiceIds) ? matchedPkg.includedServiceIds : [];
    const includedSet = new Set(includedIds.map((id) => resolveServiceType(id)));

    // Keep standalone services that are NOT covered by the newly selected package
    for (const s of preservedStandalone) {
      if (!includedSet.has(resolveServiceType(s.serviceType))) {
        standaloneAddonsTotalEur += Number(s.price || 0);
      }
    }

    for (const srvId of includedIds) {
      const srvDef = (fullCatalog.services || []).find((s) => s.id === srvId);
      const srvPrice = Number(srvDef?.priceEur ?? 0);
      await prisma.additionalService.create({
        data: {
          dossierId: targetDossier.id,
          serviceType: srvId,
          price: srvPrice,
          status: 'ACTIVE',
          metadataJson: { bundledInPackage: matchedPkg.id, packageName: matchedPkg.name },
        },
      });
    }
  }

  const finalExtraFee = Number((Number(fees.extraServicesTotalForDossier || 0) + standaloneAddonsTotalEur).toFixed(2));
  const finalTotalAmount = Number((Number(fees.grandTotalEur || 0) + standaloneAddonsTotalEur).toFixed(2));

  const { getDossierSettledCreditEur, getEurToAznRate } = require('../payment/wallet.service');
  const eurToAznRate = await getEurToAznRate(prisma);
  const { settledCreditEur } = await getDossierSettledCreditEur(targetDossier.id, prisma, eurToAznRate);
  const remainingDueEur = Math.max(0, Number((finalTotalAmount - settledCreditEur).toFixed(2)));
  const nextPaymentStatus =
    remainingDueEur > 0 ? 'PENDING' : settledCreditEur > 0 ? 'PAID' : targetDossier.paymentStatus;

  const updatedSnapshot = buildPackageSnapshot(matchedPkg, fullCatalog, {
    isLocked: nextPaymentStatus === 'PAID',
    existingHistory: Array.isArray(currentSnapshot?.upgradeHistory) ? currentSnapshot.upgradeHistory : [],
  });

  const updatedDossier = await prisma.dossier.update({
    where: { id: targetDossier.id },
    data: {
      governmentFee: fees.govFeePerPax,
      serviceFee: fees.serviceFeePerPaxForDossier,
      extraServicesFee: finalExtraFee,
      totalAmount: finalTotalAmount,
      paymentStatus: nextPaymentStatus,
      packageSnapshotJson: updatedSnapshot,
    },
    include: { services: true, applicants: true },
  });

  return {
    dossier: updatedDossier,
    package: matchedPkg,
    packageSnapshot: updatedSnapshot,
    fees,
  };
}

/**
 * Validates and prices standalone add-on service items strictly against the Admin pricing catalog,
 * rejecting items already active on the dossier or bundled in the active package.
 */
async function validateAndPriceAddonItems(tx, dossier, items) {
  if (!Array.isArray(items) || items.length === 0) {
    const err = new Error('At least one service must be selected.');
    err.statusCode = 400;
    throw err;
  }

  const { prices, eurToAznRate } = await getDynamicPricingSettings(tx);
  const activeServices = Array.isArray(dossier.services)
    ? dossier.services.filter((s) => s.status === 'ACTIVE')
    : await tx.additionalService.findMany({ where: { dossierId: dossier.id, status: 'ACTIVE' } });

  const pricedItems = [];
  const seenKeys = new Set();
  let itemsSubtotalEur = 0;

  for (const item of items) {
    const rawType = item?.serviceType || item?.serviceId;
    if (!rawType) continue;
    const canonicalType = resolveServiceType(rawType);
    const applicantId =
      item?.applicantId && item.applicantId !== 'primary-applicant' ? String(item.applicantId) : null;
    const dedupeKey = `${canonicalType}::${applicantId || 'ALL'}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const alreadyActive = activeServices.some(
      (s) =>
        resolveServiceType(s.serviceType) === canonicalType &&
        (s.applicantId === null || (s.applicantId || null) === applicantId)
    );
    if (alreadyActive) continue;

    const price = Number(prices[canonicalType] ?? 30.0);
    pricedItems.push({
      serviceType: canonicalType,
      applicantId,
      price: Number(price.toFixed(2)),
      metadataJson: item?.metadataJson && typeof item.metadataJson === 'object' ? item.metadataJson : {},
    });
    itemsSubtotalEur += price;
  }

  if (pricedItems.length === 0) {
    const err = new Error('Selected service(s) are already active or included in your package.');
    err.statusCode = 400;
    throw err;
  }

  return {
    pricedItems,
    itemsSubtotalEur: Number(itemsSubtotalEur.toFixed(2)),
    eurToAznRate,
  };
}

/**
 * Builds an item-scoped promo evaluation context so add-on discounts are computed strictly
 * against the newly purchased services subtotal (never inflated by unrelated dossier balances).
 */
function buildAddonPromoContext({ dossier, itemsSubtotalEur, eurToAznRate }) {
  return {
    portalType: dossier.portalType || 'INDIVIDUAL',
    effectiveScope: 'ADDITIONAL_SERVICES',
    countryId: dossier.countryId || null,
    resolvedDossierId: dossier.id,
    resolvedGroupBatchId: null,
    resolvedInvoiceId: null,
    originalAmountEur: Number(Number(itemsSubtotalEur || 0).toFixed(2)),
    consularFeeTotalEur: 0,
    serviceAndExtrasEligibleEur: Number(Number(itemsSubtotalEur || 0).toFixed(2)),
    existingDueEur: 0,
    pendingCartEur: Number(Number(itemsSubtotalEur || 0).toFixed(2)),
    eurToAznRate,
  };
}

/**
 * Idempotently activates paid standalone add-on services inside an active transaction,
 * preserving the dossier's existing paymentStatus (a PAID dossier never downgrades to PENDING).
 */
async function activateAddonServicesInTx(tx, { dossierId, pricedItems, paymentMeta = null }) {
  const dossier = await tx.dossier.findUnique({
    where: { id: dossierId },
    include: { services: true, applicants: true },
  });
  if (!dossier) {
    const err = new Error('Dossier not found');
    err.statusCode = 404;
    throw err;
  }

  const existingActive = (dossier.services || []).filter((s) => s.status === 'ACTIVE');
  const createdServices = [];
  let actuallyAddedEur = 0;

  for (const item of pricedItems || []) {
    const canonicalType = resolveServiceType(item.serviceType);
    const applicantId = item.applicantId || null;
    const alreadyActive = existingActive.some(
      (s) =>
        resolveServiceType(s.serviceType) === canonicalType &&
        (s.applicantId === null || (s.applicantId || null) === applicantId)
    );
    if (alreadyActive) continue;

    const price = Number(Number(item.price || 0).toFixed(2));
    const created = await tx.additionalService.create({
      data: {
        dossierId,
        applicantId,
        serviceType: canonicalType,
        price,
        status: 'ACTIVE',
        metadataJson: {
          ...(item.metadataJson && typeof item.metadataJson === 'object' ? item.metadataJson : {}),
          standaloneAddon: true,
          ...(paymentMeta
            ? {
                paymentReference: paymentMeta.referenceCode || null,
                paymentProvider: paymentMeta.paymentProvider || null,
              }
            : {}),
        },
      },
    });
    createdServices.push(created);
    existingActive.push(created);
    actuallyAddedEur += price;
  }

  actuallyAddedEur = Number(actuallyAddedEur.toFixed(2));

  if (createdServices.length > 0) {
    const allServices = await tx.additionalService.findMany({
      where: { dossierId, status: 'ACTIVE' },
    });
    const { totalExtraFee: rawServicesSum, baseTotal } = computeDossierTotals(dossier, allServices);
    const prevTotal = Number(dossier.totalAmount || 0);
    const prevExtra = Number(dossier.extraServicesFee || 0);
    const updatedExtraFee = Number(Math.max(prevExtra + actuallyAddedEur, rawServicesSum).toFixed(2));
    const updatedTotal = Number((Math.max(prevTotal, baseTotal) + actuallyAddedEur).toFixed(2));

    const updateData = {
      extraServicesFee: updatedExtraFee,
      totalAmount: updatedTotal,
    };
    if (dossier.currentStep < 6) {
      updateData.currentStep = 6;
    }

    await tx.dossier.update({
      where: { id: dossierId },
      data: updateData,
    });
  }

  return {
    createdServices,
    addedSubtotalEur: actuallyAddedEur,
  };
}

/**
 * Single-step atomic standalone add-on service purchase (WALLET or CARD).
 * Computes payable strictly from the newly selected non-bundled items so already-PAID
 * dossiers NEVER fail with "This dossier is already fully paid." and NEVER leave orphan services.
 */
async function purchaseAddonServices({
  dossierId,
  user,
  items,
  paymentMethod = 'WALLET',
  promoCode = null,
  idempotencyKey = null,
}) {
  const method = String(paymentMethod || 'WALLET').trim().toUpperCase();
  const cleanPromoCode = promoCode && String(promoCode).trim() ? String(promoCode).trim() : null;

  if (method === 'CARD') {
    const paymentService = require('../payment/payment.service');
    return paymentService.createAddonServicesPaymentIntent({
      dossierId,
      user,
      items,
      promoCode: cleanPromoCode,
      idempotencyKey,
    });
  }

  if (method !== 'WALLET') {
    const err = new Error('Unsupported payment method for direct service purchase. Use WALLET or CARD.');
    err.statusCode = 400;
    throw err;
  }

  const walletService = require('../payment/wallet.service');
  const promoService = require('../promo/promo.service');

  return prisma.$transaction(async (tx) => {
    const dossier = await tx.dossier.findUnique({
      where: { id: dossierId },
      include: { services: true, applicants: true },
    });
    if (!dossier) {
      const err = new Error('Dossier not found');
      err.statusCode = 404;
      throw err;
    }
    assertDossierAccess(dossier, user);

    const { pricedItems, itemsSubtotalEur, eurToAznRate } = await validateAndPriceAddonItems(tx, dossier, items);

    let promoRes = null;
    let netPayableEur = itemsSubtotalEur;
    if (cleanPromoCode && itemsSubtotalEur > 0) {
      promoRes = await promoService.reserveOrApplyPromoInTx(tx, {
        code: cleanPromoCode,
        userId: user.id,
        userRole: user.role,
        paymentMethod: 'WALLET',
        mode: 'APPLY',
        dossierId: dossier.id,
        scope: 'ADDITIONAL_SERVICES',
        purpose: 'ADDITIONAL_SERVICES',
        precomputedContext: buildAddonPromoContext({ dossier, itemsSubtotalEur, eurToAznRate }),
      });
      netPayableEur = promoRes.finalAmountEur;
    }

    const wallet = await walletService.getOrCreateWallet(user.id, tx);
    const walletSummary = await walletService.recalculateWalletBalances(wallet.id, tx);
    const availableEur = Number(walletSummary.balance || 0);

    if (netPayableEur > 0 && availableEur + 0.001 < netPayableEur) {
      const err = new Error(
        `Insufficient wallet balance. Available: €${availableEur.toFixed(2)}, Required: €${netPayableEur.toFixed(2)}.`
      );
      err.statusCode = 400;
      throw err;
    }

    const ref = `${netPayableEur <= 0 ? 'PRM-SRV' : 'WLT-SRV'}-${dossier.dossierNumber}-${Date.now().toString().slice(-5)}`;
    const provider = netPayableEur <= 0 && promoRes ? 'PROMO_FULL_COVERAGE' : 'WALLET';

    if (netPayableEur > 0) {
      const promoSuffix = promoRes
        ? ` (Promo: ${promoRes.promo.code} -€${promoRes.discountAmountEur.toFixed(2)})`
        : '';
      await tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          amount: -netPayableEur,
          type: 'DEBIT',
          referenceType: 'VISA_PAYMENT',
          referenceId: dossier.dossierNumber,
          description: `Value-Added Services (${pricedItems.length} item${pricedItems.length > 1 ? 's' : ''}): Dossier ${dossier.dossierNumber}${promoSuffix}`,
          status: 'PAID',
        },
      });
    }

    const createdTx = await tx.transaction.create({
      data: {
        dossierId: dossier.id,
        userId: user.id,
        amount: netPayableEur,
        currency: 'EUR',
        paymentProvider: provider,
        orderReference: ref,
        status: 'PAID',
        metadataJson: {
          scope: 'ADDITIONAL_SERVICES',
          purpose: 'ADDITIONAL_SERVICES',
          addonPurchase: true,
          addonServices: pricedItems,
          itemsSubtotalEur,
          ...(promoRes
            ? {
                promoCode: promoRes.promo.code,
                promoRedemptionId: promoRes.redemption.id,
                originalAmountEur: promoRes.originalAmountEur,
                discountAmountEur: promoRes.discountAmountEur,
              }
            : {}),
        },
      },
    });

    if (promoRes && createdTx?.id) {
      await tx.promoCodeRedemption.update({
        where: { id: promoRes.redemption.id },
        data: { transactionId: createdTx.id },
      });
    }

    const activated = await activateAddonServicesInTx(tx, {
      dossierId: dossier.id,
      pricedItems,
      paymentMeta: { referenceCode: ref, paymentProvider: provider },
    });

    const finalSummary = await walletService.recalculateWalletBalances(wallet.id, tx);

    await tx.auditLog.create({
      data: {
        userId: user.id,
        action: 'ADDON_SERVICES_PURCHASED',
        details: {
          dossierId: dossier.id,
          dossierNumber: dossier.dossierNumber,
          paymentMethod: 'WALLET',
          servicesCount: activated.createdServices.length,
          serviceTypes: activated.createdServices.map((s) => s.serviceType),
          originalAmountEur: itemsSubtotalEur,
          discountAmountEur: promoRes ? promoRes.discountAmountEur : 0,
          appliedPromoCode: promoRes ? promoRes.promo.code : null,
          paidEur: netPayableEur,
          newBalance: finalSummary.balance,
          reference: ref,
        },
      },
    });

    return {
      paymentMethod: 'WALLET',
      zeroDueSettled: netPayableEur <= 0,
      services: activated.createdServices,
      originalAmountEur: itemsSubtotalEur,
      discountAmountEur: promoRes ? promoRes.discountAmountEur : 0,
      appliedPromoCode: promoRes ? promoRes.promo.code : null,
      paidAmountEur: netPayableEur,
      paidAmountAzn: convertEurToAzn(netPayableEur, eurToAznRate),
      newBalance: finalSummary.balance,
      newBalanceAzn: convertEurToAzn(finalSummary.balance, eurToAznRate),
      reference: ref,
      exchangeRate: eurToAznRate,
      currency: 'EUR',
    };
  });
}

/**
 * Validates and computes an authoritative package upgrade quote strictly against the dossier's
 * frozen package snapshot (prevents downgrades and prevents Admin edits from altering the locked price).
 */
async function validateAndPreparePackageUpgrade(tx, dossier, packageId) {
  const fullCatalog = await getPricingCatalog(tx);
  const eurToAznRate = Number(fullCatalog.baseFees?.eurToAznRate || fullCatalog.exchangeRate || DEFAULT_EUR_TO_AZN_RATE) || 1.85;
  const normalizedTarget = normalizePkgId(packageId);
  const targetPkg = (fullCatalog.packages || []).find(
    (p) => normalizePkgId(p.id) === normalizedTarget || normalizePkgId(p.code) === normalizedTarget
  );

  if (!targetPkg || targetPkg.isActive === false) {
    const err = new Error('Selected upgrade package not found or inactive.');
    err.statusCode = 404;
    throw err;
  }

  const currentSnapshot = resolveEffectivePackageSnapshot(dossier, fullCatalog);
  if (!isValidPackageUpgrade(currentSnapshot, targetPkg)) {
    const err = new Error('Package downgrades are not allowed. You may only upgrade to a higher-tier package.');
    err.statusCode = 400;
    throw err;
  }

  const paxCount = Math.max(1, (dossier.applicants || []).length);
  const cost = computePackageUpgradeCost(currentSnapshot, targetPkg, paxCount);
  const nowIso = new Date().toISOString();
  const prevHistory = Array.isArray(currentSnapshot.upgradeHistory) ? currentSnapshot.upgradeHistory : [];
  const nextHistory = [
    ...prevHistory,
    {
      fromPackageId: currentSnapshot.id,
      fromPackageName: currentSnapshot.name,
      fromPriceEur: currentSnapshot.priceEur,
      toPackageId: normalizePkgId(targetPkg.id),
      toPackageName: targetPkg.name,
      toPriceEur: Number(Number(targetPkg.priceEur || 0).toFixed(2)),
      deltaPerPaxEur: cost.deltaPerPaxEur,
      paxCount: cost.paxCount,
      upgradeTotalEur: cost.upgradeTotalEur,
      upgradedAt: nowIso,
    },
  ];

  const targetPackageSnapshot = buildPackageSnapshot(targetPkg, fullCatalog, {
    isLocked: true,
    existingHistory: nextHistory,
    capturedAt: nowIso,
    lockedAt: nowIso,
  });

  return {
    fullCatalog,
    eurToAznRate,
    currentSnapshot,
    targetPkg,
    targetPackageSnapshot,
    ...cost,
  };
}

/**
 * Idempotently applies a paid package upgrade inside an active transaction:
 * preserves standalone add-on services, activates newly included package services,
 * increments dossier totals by exact upgrade delta, keeps PAID status intact, and locks the new snapshot.
 */
async function applyPackageUpgradeInTx(
  tx,
  { dossierId, targetPackageSnapshot, upgradeTotalEur, paymentMeta = null }
) {
  const dossier = await tx.dossier.findUnique({
    where: { id: dossierId },
    include: { applicants: true, services: true },
  });
  if (!dossier) {
    const err = new Error('Dossier not found');
    err.statusCode = 404;
    throw err;
  }

  const currentSnap =
    dossier.packageSnapshotJson && typeof dossier.packageSnapshotJson === 'object'
      ? dossier.packageSnapshotJson
      : null;

  // Idempotency guard: if this exact upgrade snapshot was already applied, do nothing twice
  if (
    currentSnap &&
    currentSnap.isLocked &&
    normalizePkgId(currentSnap.id) === normalizePkgId(targetPackageSnapshot.id) &&
    currentSnap.lockedAt === targetPackageSnapshot.lockedAt
  ) {
    return { alreadyApplied: true, dossier, packageSnapshot: currentSnap };
  }

  const lockedSnapshot = {
    ...targetPackageSnapshot,
    isLocked: true,
    lockedAt: targetPackageSnapshot.lockedAt || new Date().toISOString(),
  };

  // Update each applicant's package label
  for (const app of dossier.applicants || []) {
    const existingJson = app.formDataJson && typeof app.formDataJson === 'object' ? app.formDataJson : {};
    await tx.applicant.update({
      where: { id: app.id },
      data: {
        formDataJson: {
          ...existingJson,
          package: lockedSnapshot.id,
          packageName: lockedSnapshot.name,
        },
      },
    });
  }

  // Synchronize bundled services while strictly preserving standalone purchased add-on services
  const existingServices = dossier.services || [];
  const bundledIdsToReplace = existingServices
    .filter(
      (s) =>
        isServiceBundledInPackage(s) ||
        (s.applicantId === null && !(s.metadataJson && s.metadataJson.standaloneAddon))
    )
    .map((s) => s.id);

  if (bundledIdsToReplace.length > 0) {
    await tx.additionalService.deleteMany({
      where: { id: { in: bundledIdsToReplace } },
    });
  }

  const includedDetails = Array.isArray(lockedSnapshot.includedServices) ? lockedSnapshot.includedServices : [];
  const includedIds = Array.isArray(lockedSnapshot.includedServiceIds) ? lockedSnapshot.includedServiceIds : [];

  for (const srvId of includedIds) {
    const canonical = resolveServiceType(srvId);
    const detail = includedDetails.find((d) => resolveServiceType(d.id) === canonical);
    await tx.additionalService.create({
      data: {
        dossierId,
        applicantId: null,
        serviceType: canonical,
        price: Number(detail?.priceEur ?? 0),
        status: 'ACTIVE',
        metadataJson: {
          bundledInPackage: lockedSnapshot.id,
          packageName: lockedSnapshot.name,
          ...(paymentMeta
            ? {
                paymentReference: paymentMeta.referenceCode || null,
                paymentProvider: paymentMeta.paymentProvider || null,
              }
            : {}),
        },
      },
    });
  }

  const deltaEur = Number(Math.max(0, Number(upgradeTotalEur || 0)).toFixed(2));
  const allServices = await tx.additionalService.findMany({
    where: { dossierId, status: 'ACTIVE' },
  });
  const { totalExtraFee: rawServicesSum, baseTotal } = computeDossierTotals(dossier, allServices);
  const prevTotal = Number(dossier.totalAmount || 0);
  const prevExtra = Number(dossier.extraServicesFee || 0);

  const updatedExtraFee = Number(Math.max(prevExtra + deltaEur, rawServicesSum).toFixed(2));
  const updatedTotal = Number((Math.max(prevTotal, baseTotal) + deltaEur).toFixed(2));

  const updatedDossier = await tx.dossier.update({
    where: { id: dossierId },
    data: {
      extraServicesFee: updatedExtraFee,
      totalAmount: updatedTotal,
      packageSnapshotJson: lockedSnapshot,
      ...(dossier.currentStep < 6 ? { currentStep: 6 } : {}),
    },
    include: { services: true, applicants: true },
  });

  return {
    alreadyApplied: false,
    dossier: updatedDossier,
    packageSnapshot: lockedSnapshot,
  };
}

/**
 * Single-step atomic paid package upgrade (WALLET or CARD).
 * Enforces strict upgrade-only policy, calculates delta against locked snapshot price,
 * preserves PAID status, and freezes the newly purchased package snapshot immutably.
 */
async function upgradeDossierPackage({
  dossierId,
  packageId,
  paymentMethod = 'WALLET',
  promoCode = null,
  idempotencyKey = null,
  user,
}) {
  const method = String(paymentMethod || 'WALLET').trim().toUpperCase();
  const cleanPromoCode = promoCode && String(promoCode).trim() ? String(promoCode).trim() : null;

  if (method === 'CARD') {
    const paymentService = require('../payment/payment.service');
    return paymentService.createPackageUpgradePaymentIntent({
      dossierId,
      packageId,
      user,
      promoCode: cleanPromoCode,
      idempotencyKey,
    });
  }

  if (method !== 'WALLET') {
    const err = new Error('Unsupported payment method for package upgrade. Use WALLET or CARD.');
    err.statusCode = 400;
    throw err;
  }

  const walletService = require('../payment/wallet.service');
  const promoService = require('../promo/promo.service');

  return prisma.$transaction(async (tx) => {
    const dossier = await tx.dossier.findUnique({
      where: { id: dossierId },
      include: { services: true, applicants: true, groupBatch: true },
    });
    if (!dossier) {
      const err = new Error('Dossier not found');
      err.statusCode = 404;
      throw err;
    }
    assertDossierAccess(dossier, user);

    const quote = await validateAndPreparePackageUpgrade(tx, dossier, packageId);
    const { currentSnapshot, targetPkg, targetPackageSnapshot, upgradeTotalEur, eurToAznRate } = quote;

    let promoRes = null;
    let netPayableEur = upgradeTotalEur;
    if (cleanPromoCode && upgradeTotalEur > 0) {
      promoRes = await promoService.reserveOrApplyPromoInTx(tx, {
        code: cleanPromoCode,
        userId: user.id,
        userRole: user.role,
        paymentMethod: 'WALLET',
        mode: 'APPLY',
        dossierId: dossier.id,
        scope: 'ADDITIONAL_SERVICES',
        purpose: 'PACKAGE_UPGRADE',
        precomputedContext: buildAddonPromoContext({
          dossier,
          itemsSubtotalEur: upgradeTotalEur,
          eurToAznRate,
        }),
      });
      netPayableEur = promoRes.finalAmountEur;
    }

    const wallet = await walletService.getOrCreateWallet(user.id, tx);
    const walletSummary = await walletService.recalculateWalletBalances(wallet.id, tx);
    const availableEur = Number(walletSummary.balance || 0);

    if (netPayableEur > 0 && availableEur + 0.001 < netPayableEur) {
      const err = new Error(
        `Insufficient wallet balance. Available: €${availableEur.toFixed(2)}, Required: €${netPayableEur.toFixed(2)}.`
      );
      err.statusCode = 400;
      throw err;
    }

    const ref = `${netPayableEur <= 0 ? 'PRM-UPG' : 'WLT-UPG'}-${dossier.dossierNumber}-${Date.now().toString().slice(-5)}`;
    const provider = netPayableEur <= 0 && promoRes ? 'PROMO_FULL_COVERAGE' : 'WALLET';

    if (netPayableEur > 0) {
      const promoSuffix = promoRes
        ? ` (Promo: ${promoRes.promo.code} -€${promoRes.discountAmountEur.toFixed(2)})`
        : '';
      await tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          amount: -netPayableEur,
          type: 'DEBIT',
          referenceType: 'VISA_PAYMENT',
          referenceId: dossier.dossierNumber,
          description: `Package Upgrade (${currentSnapshot.name} -> ${targetPkg.name}): Dossier ${dossier.dossierNumber}${promoSuffix}`,
          status: 'PAID',
        },
      });
    }

    const createdTx = await tx.transaction.create({
      data: {
        dossierId: dossier.id,
        userId: user.id,
        amount: netPayableEur,
        currency: 'EUR',
        paymentProvider: provider,
        orderReference: ref,
        status: 'PAID',
        metadataJson: {
          scope: 'ADDITIONAL_SERVICES',
          purpose: 'PACKAGE_UPGRADE',
          packageUpgrade: true,
          fromPackageId: currentSnapshot.id,
          toPackageId: targetPackageSnapshot.id,
          upgradeTotalEur,
          ...(promoRes
            ? {
                promoCode: promoRes.promo.code,
                promoRedemptionId: promoRes.redemption.id,
                originalAmountEur: promoRes.originalAmountEur,
                discountAmountEur: promoRes.discountAmountEur,
              }
            : {}),
        },
      },
    });

    if (promoRes && createdTx?.id) {
      await tx.promoCodeRedemption.update({
        where: { id: promoRes.redemption.id },
        data: { transactionId: createdTx.id },
      });
    }

    const applied = await applyPackageUpgradeInTx(tx, {
      dossierId: dossier.id,
      targetPackageSnapshot,
      upgradeTotalEur,
      paymentMeta: { referenceCode: ref, paymentProvider: provider },
    });

    const finalSummary = await walletService.recalculateWalletBalances(wallet.id, tx);

    await tx.auditLog.create({
      data: {
        userId: user.id,
        action: 'DOSSIER_PACKAGE_UPGRADED',
        details: {
          dossierId: dossier.id,
          dossierNumber: dossier.dossierNumber,
          paymentMethod: 'WALLET',
          fromPackageId: currentSnapshot.id,
          toPackageId: targetPackageSnapshot.id,
          originalAmountEur: upgradeTotalEur,
          discountAmountEur: promoRes ? promoRes.discountAmountEur : 0,
          appliedPromoCode: promoRes ? promoRes.promo.code : null,
          paidEur: netPayableEur,
          newBalance: finalSummary.balance,
          reference: ref,
        },
      },
    });

    return {
      paymentMethod: 'WALLET',
      zeroDueSettled: netPayableEur <= 0,
      dossier: applied.dossier,
      package: targetPkg,
      packageSnapshot: applied.packageSnapshot,
      originalAmountEur: upgradeTotalEur,
      discountAmountEur: promoRes ? promoRes.discountAmountEur : 0,
      appliedPromoCode: promoRes ? promoRes.promo.code : null,
      paidAmountEur: netPayableEur,
      paidAmountAzn: convertEurToAzn(netPayableEur, eurToAznRate),
      newBalance: finalSummary.balance,
      newBalanceAzn: convertEurToAzn(finalSummary.balance, eurToAznRate),
      reference: ref,
      exchangeRate: eurToAznRate,
      currency: 'EUR',
    };
  });
}

module.exports = {
  resolveServiceType,
  getDynamicPricingSettings,
  computeDossierTotals,
  getServiceCatalog,
  addServiceToDossier,
  checkoutServices,
  removeServiceFromDossier,
  updateDossierPackage,
  validateAndPriceAddonItems,
  buildAddonPromoContext,
  activateAddonServicesInTx,
  purchaseAddonServices,
  validateAndPreparePackageUpgrade,
  applyPackageUpgradeInTx,
  upgradeDossierPackage,
};

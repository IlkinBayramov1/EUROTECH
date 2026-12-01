/* eslint-disable no-console */
const prisma = require('../config/db');
const pricingConfig = require('../modules/service/pricingConfig.service');
const dossierLifecycle = require('../modules/dossier/services/dossierLifecycle.service');
const serviceService = require('../modules/service/service.service');
const walletService = require('../modules/payment/wallet.service');
const paymentService = require('../modules/payment/payment.service');
const promoService = require('../modules/promo/promo.service');

let passed = 0;
let failed = 0;

function assert(cond, label, detail = '') {
  if (cond) {
    passed += 1;
    console.log(`[PASS] ${label}`);
  } else {
    failed += 1;
    console.error(`[FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

async function assertRejects(fn, expectedSubstring, label) {
  try {
    await fn();
    failed += 1;
    console.error(`[FAIL] ${label} -> Expected rejection, but succeeded!`);
  } catch (err) {
    const msg = String(err?.message || '');
    if (expectedSubstring && !msg.includes(expectedSubstring)) {
      failed += 1;
      console.error(`[FAIL] ${label} -> Expected error containing "${expectedSubstring}", got "${msg}"`);
    } else {
      passed += 1;
      console.log(`[PASS] ${label} (Rejected: ${msg})`);
    }
  }
}

async function run() {
  const stamp = Date.now().toString().slice(-6);
  const cleanup = {
    dossierIds: [],
    promoIds: [],
    userIds: [],
    countryIds: [],
  };

  // Preserve original live Admin pricing catalog so we always restore it in finally
  const originalCatalog = await pricingConfig.getPricingCatalog();
  const originalCatalogClone = JSON.parse(JSON.stringify(originalCatalog));
  const origPremium = originalCatalogClone.packages.find((p) => p.id === 'premium');
  const origVip = originalCatalogClone.packages.find((p) => p.id === 'vip');
  const premPrice = Number(origPremium?.priceEur ?? 126);
  const vipPrice = Number(origVip?.priceEur ?? 257);

  try {
    console.log('=== Package Upgrade-Only & Immutable Purchased Snapshot E2E Suite ===');

    const adminUser = await prisma.user.create({
      data: {
        email: `pkg_snap_admin_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy_password',
        fullName: 'Pkg Snap Admin',
        role: 'ADMIN',
        isVerified: true,
      },
    });
    cleanup.userIds.push(adminUser.id);

    const clientUser = await prisma.user.create({
      data: {
        email: `pkg_snap_client_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy_password',
        fullName: 'Pkg Snap Client',
        role: 'INDIVIDUAL',
        isVerified: true,
      },
    });
    cleanup.userIds.push(clientUser.id);

    const country = await prisma.country.create({
      data: {
        code: `U${stamp.slice(-2)}`,
        nameAz: `Upgrade Country ${stamp}`,
        nameEn: `Upgrade Country ${stamp}`,
        nameRu: `Upgrade Country ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(country.id);

    const visaCategory = await prisma.visaCategory.create({
      data: {
        countryId: country.id,
        code: `UPG_SHORT_${stamp}`,
        nameAz: `Short Tourism ${stamp}`,
        nameEn: `Short Tourism ${stamp}`,
        nameRu: `Short Tourism ${stamp}`,
        baseFee: 80,
      },
    });

    await walletService.topupWallet({
      userId: clientUser.id,
      amount: 5000,
      currency: 'EUR',
      method: 'CARD',
    });

    // =========================================================================
    // TEST 1: Snapshot Freeze on Payment & Complete Isolation from Admin Edits
    // =========================================================================
    const d1 = await dossierLifecycle.createDossier({
      userId: clientUser.id,
      portalType: 'INDIVIDUAL',
      countryId: country.id,
      visaCategoryId: visaCategory.id,
      package: 'premium',
      applicants: [{ firstName: 'Aysel', lastName: 'Mammadova', passportNumber: `PA${stamp}1` }],
    });
    cleanup.dossierIds.push(d1.id);

    const d1BeforePay = await prisma.dossier.findUnique({ where: { id: d1.id } });
    assert(
      d1BeforePay.packageSnapshotJson && d1BeforePay.packageSnapshotJson.id === 'premium' && d1BeforePay.packageSnapshotJson.isLocked === false,
      'Test 1a: New unpaid dossier captures initial draft packageSnapshotJson (isLocked: false)'
    );

    await walletService.payWithWallet({
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      dossierId: d1.id,
      scope: 'DOSSIER_PAYMENT',
    });

    const d1Paid = await prisma.dossier.findUnique({ where: { id: d1.id } });
    assert(
      d1Paid.paymentStatus === 'PAID' &&
        d1Paid.packageSnapshotJson?.isLocked === true &&
        Number(d1Paid.packageSnapshotJson?.priceEur) === premPrice &&
        d1Paid.packageSnapshotJson?.name === origPremium.name,
      'Test 1b: Paying dossier locks packageSnapshotJson immutably with original purchase terms'
    );

    // Admin now mutates Premium package (name, price, description, features, includedServiceIds, isActive=false)
    const mutatedCatalog = JSON.parse(JSON.stringify(originalCatalogClone));
    const premMut = mutatedCatalog.packages.find((p) => p.id === 'premium');
    premMut.name = 'Premium 2099 Mutated';
    premMut.badge = 'Changed Badge';
    premMut.priceEur = 199;
    premMut.description = 'COMPLETELY DIFFERENT ADMIN DESCRIPTION';
    premMut.features = ['Mutated Feature Only'];
    premMut.includedServiceIds = ['EXPRESS_PROCESSING'];
    premMut.isActive = false;
    await pricingConfig.savePricingCatalog(mutatedCatalog, adminUser.id);

    const userDossiersAfterEdit = await dossierLifecycle.getUserDossiers(clientUser.id);
    const d1Fetched = userDossiersAfterEdit.find((d) => d.id === d1.id);
    const snap1 = d1Fetched?.packageSnapshotJson;

    assert(
      snap1 &&
        snap1.isLocked === true &&
        snap1.name === origPremium.name &&
        snap1.description === origPremium.description &&
        Number(snap1.priceEur) === premPrice &&
        JSON.stringify(snap1.features) === JSON.stringify(origPremium.features) &&
        !snap1.includedServiceIds.includes('EXPRESS_PROCESSING') &&
        snap1.includedServiceIds.includes('TRAVEL_INSURANCE'),
      'Test 1c: After Admin edits & deactivates Premium package, paid dossier STILL returns exact old frozen snapshot',
      `got name=${snap1?.name}, price=${snap1?.priceEur}, desc=${snap1?.description}`
    );

    // Restore original catalog for subsequent tests
    await pricingConfig.savePricingCatalog(originalCatalogClone, adminUser.id);

    // =========================================================================
    // TEST 2: Strict Downgrade Blocking (VIP -> Premium, VIP -> Standard, Same Package)
    // =========================================================================
    const dVip = await dossierLifecycle.createDossier({
      userId: clientUser.id,
      portalType: 'INDIVIDUAL',
      countryId: country.id,
      visaCategoryId: visaCategory.id,
      package: 'vip',
      applicants: [{ firstName: 'Kamran', lastName: 'Aliyev', passportNumber: `PV${stamp}1` }],
    });
    cleanup.dossierIds.push(dVip.id);

    await walletService.payWithWallet({
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      dossierId: dVip.id,
      scope: 'DOSSIER_PAYMENT',
    });

    await assertRejects(
      () => serviceService.updateDossierPackage({ dossierId: dVip.id, packageId: 'standard', user: clientUser }),
      'downgrades are not allowed',
      'Test 2a: PATCH /package rejects VIP -> Standard downgrade'
    );
    await assertRejects(
      () => serviceService.updateDossierPackage({ dossierId: dVip.id, packageId: 'premium', user: clientUser }),
      'downgrades are not allowed',
      'Test 2b: PATCH /package rejects VIP -> Premium downgrade'
    );
    await assertRejects(
      () =>
        serviceService.upgradeDossierPackage({
          dossierId: dVip.id,
          packageId: 'standard',
          paymentMethod: 'WALLET',
          user: clientUser,
        }),
      'downgrades are not allowed',
      'Test 2c: POST /package/upgrade rejects VIP -> Standard downgrade'
    );
    await assertRejects(
      () =>
        serviceService.upgradeDossierPackage({
          dossierId: dVip.id,
          packageId: 'vip',
          paymentMethod: 'WALLET',
          user: clientUser,
        }),
      'downgrades are not allowed',
      'Test 2d: POST /package/upgrade rejects same-tier VIP -> VIP'
    );

    // Even if Admin raises Premium price ABOVE VIP's old locked price, VIP cannot downgrade to Premium
    const invertedPriceCat = JSON.parse(JSON.stringify(originalCatalogClone));
    invertedPriceCat.packages.find((p) => p.id === 'premium').priceEur = vipPrice + 50;
    await pricingConfig.savePricingCatalog(invertedPriceCat, adminUser.id);

    await assertRejects(
      () =>
        serviceService.upgradeDossierPackage({
          dossierId: dVip.id,
          packageId: 'premium',
          paymentMethod: 'WALLET',
          user: clientUser,
        }),
      'downgrades are not allowed',
      'Test 2e: Tier rank blocks VIP -> Premium even if Admin later raises Premium price above old VIP price'
    );
    await pricingConfig.savePricingCatalog(originalCatalogClone, adminUser.id);

    // =========================================================================
    // TEST 3: Paid Dossier Cannot Bypass Payment via Direct PATCH /package
    // =========================================================================
    const dStdPaid = await dossierLifecycle.createDossier({
      userId: clientUser.id,
      portalType: 'INDIVIDUAL',
      countryId: country.id,
      visaCategoryId: visaCategory.id,
      package: 'standard',
      applicants: [
        { firstName: 'Nigar', lastName: 'Hasanova', passportNumber: `PS${stamp}1` },
        { firstName: 'Orkhan', lastName: 'Hasanov', passportNumber: `PS${stamp}2` },
      ],
    });
    cleanup.dossierIds.push(dStdPaid.id);

    await walletService.payWithWallet({
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      dossierId: dStdPaid.id,
      scope: 'DOSSIER_PAYMENT',
    });

    await assertRejects(
      () => serviceService.updateDossierPackage({ dossierId: dStdPaid.id, packageId: 'premium', user: clientUser }),
      'via the package upgrade checkout',
      'Test 3: Paid dossier cannot bypass payment via PATCH /package'
    );

    // =========================================================================
    // TEST 4: Atomic WALLET Upgrade (Standard -> Premium -> VIP, pax=2) + Locked-Price Delta + Standalone Preserved
    // =========================================================================
    // Buy standalone EXPRESS_PROCESSING first
    await serviceService.purchaseAddonServices({
      dossierId: dStdPaid.id,
      user: clientUser,
      paymentMethod: 'WALLET',
      items: [{ serviceType: 'EXPRESS_PROCESSING', applicantId: dStdPaid.applicants[0].id }],
    });

    const upg1 = await serviceService.upgradeDossierPackage({
      dossierId: dStdPaid.id,
      packageId: 'premium',
      paymentMethod: 'WALLET',
      user: clientUser,
    });
    const expectedStep1 = Number((premPrice * 2).toFixed(2));
    assert(
      upg1.paidAmountEur === expectedStep1 &&
        upg1.dossier.paymentStatus === 'PAID' &&
        upg1.packageSnapshot.id === 'premium' &&
        upg1.packageSnapshot.isLocked === true,
      'Test 4a: Atomic WALLET upgrade Standard -> Premium (pax=2) charges exact 2x delta and keeps dossier PAID',
      `expected ${expectedStep1}, got ${upg1.paidAmountEur}`
    );

    // Admin now raises live Premium price by +€24 -> upgrading Premium -> VIP MUST still use client's locked €126!
    const bumpedPremCat = JSON.parse(JSON.stringify(originalCatalogClone));
    bumpedPremCat.packages.find((p) => p.id === 'premium').priceEur = premPrice + 24;
    await pricingConfig.savePricingCatalog(bumpedPremCat, adminUser.id);

    const upg2 = await serviceService.upgradeDossierPackage({
      dossierId: dStdPaid.id,
      packageId: 'vip',
      paymentMethod: 'WALLET',
      user: clientUser,
    });
    const expectedStep2 = Number(((vipPrice - premPrice) * 2).toFixed(2));
    assert(
      upg2.paidAmountEur === expectedStep2 &&
        upg2.dossier.paymentStatus === 'PAID' &&
        upg2.packageSnapshot.id === 'vip' &&
        upg2.packageSnapshot.upgradeHistory.length === 2,
      'Test 4b: Upgrade Premium -> VIP computes delta strictly against frozen locked €126 price (not new Admin price)',
      `expected ${expectedStep2}, got ${upg2.paidAmountEur}`
    );
    assert(
      upg2.dossier.services.some((s) => s.serviceType === 'EXPRESS_PROCESSING' && s.status === 'ACTIVE'),
      'Test 4c: Standalone EXPRESS_PROCESSING add-on preserved across multi-step package upgrades'
    );
    await pricingConfig.savePricingCatalog(originalCatalogClone, adminUser.id);

    // =========================================================================
    // TEST 5: Atomic CARD Upgrade + Abandoned Intent Safety + Idempotent Double-Confirm
    // =========================================================================
    const dCard = await dossierLifecycle.createDossier({
      userId: clientUser.id,
      portalType: 'INDIVIDUAL',
      countryId: country.id,
      visaCategoryId: visaCategory.id,
      package: 'standard',
      applicants: [{ firstName: 'Leyla', lastName: 'Karimova', passportNumber: `PC${stamp}1` }],
    });
    cleanup.dossierIds.push(dCard.id);
    await walletService.payWithWallet({
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      dossierId: dCard.id,
      scope: 'DOSSIER_PAYMENT',
    });

    const cardUpgIntent = await serviceService.upgradeDossierPackage({
      dossierId: dCard.id,
      packageId: 'premium',
      paymentMethod: 'CARD',
      user: clientUser,
    });
    assert(
      cardUpgIntent.zeroDueSettled === false && cardUpgIntent.amount === premPrice && Boolean(cardUpgIntent.paymentIntentId),
      'Test 5a: CARD upgrade creates PaymentIntent for exact upgrade difference'
    );

    const dCardBeforeConfirm = await prisma.dossier.findUnique({ where: { id: dCard.id } });
    assert(
      dCardBeforeConfirm.packageSnapshotJson?.id === 'standard' && dCardBeforeConfirm.paymentStatus === 'PAID',
      'Test 5b: Pending CARD upgrade leaves current Standard snapshot & PAID status untouched'
    );

    await paymentService.confirmPaymentSuccess(cardUpgIntent.paymentIntentId);
    await paymentService.confirmPaymentSuccess(cardUpgIntent.paymentIntentId); // Idempotency test

    const dCardAfterConfirm = await prisma.dossier.findUnique({ where: { id: dCard.id }, include: { services: true } });
    assert(
      dCardAfterConfirm.paymentStatus === 'PAID' &&
        dCardAfterConfirm.packageSnapshotJson?.id === 'premium' &&
        dCardAfterConfirm.packageSnapshotJson?.isLocked === true &&
        dCardAfterConfirm.services.filter((s) => s.serviceType === 'FILE_PREPARATION').length === 1,
      'Test 5c: Confirming CARD upgrade idempotently locks new Premium snapshot and activates bundled services once'
    );

    // =========================================================================
    // TEST 6: Atomic BANK SLIP Upgrade (Preserves Submission-Time Terms on Approve; Clean Reject)
    // =========================================================================
    const dSlip = await dossierLifecycle.createDossier({
      userId: clientUser.id,
      portalType: 'INDIVIDUAL',
      countryId: country.id,
      visaCategoryId: visaCategory.id,
      package: 'standard',
      applicants: [{ firstName: 'Tural', lastName: 'Quliyev', passportNumber: `PB${stamp}1` }],
    });
    cleanup.dossierIds.push(dSlip.id);
    await walletService.payWithWallet({
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      dossierId: dSlip.id,
      scope: 'DOSSIER_PAYMENT',
    });

    const slipUpg = await paymentService.submitBankPaymentSlip({
      dossierId: dSlip.id,
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      amount: premPrice,
      currency: 'EUR',
      referenceCode: `UPG-SLIP-${stamp}`,
      fileUrl: '/uploads/upg-slip.pdf',
      fileName: 'upg-slip.pdf',
      bankName: 'ABB',
      senderName: 'Tural Quliyev',
      scope: 'ADDITIONAL_SERVICES',
      pendingPackageUpgrade: { targetPackageId: 'premium' },
    });

    // Admin edits live Premium package while slip is pending!
    const editWhilePending = JSON.parse(JSON.stringify(originalCatalogClone));
    editWhilePending.packages.find((p) => p.id === 'premium').name = 'Changed While Pending';
    await pricingConfig.savePricingCatalog(editWhilePending, adminUser.id);

    const dSlipBeforeApprove = await prisma.dossier.findUnique({ where: { id: dSlip.id } });
    assert(
      dSlipBeforeApprove.packageSnapshotJson?.id === 'standard' && dSlipBeforeApprove.paymentStatus === 'PAID',
      'Test 6a: Pending BANK SLIP upgrade leaves current Standard snapshot untouched'
    );

    await paymentService.reviewBankPaymentSlip({
      receiptId: slipUpg.id,
      adminUserId: adminUser.id,
      action: 'APPROVED',
      adminNotes: 'Verified',
    });

    const dSlipAfterApprove = await prisma.dossier.findUnique({ where: { id: dSlip.id } });
    assert(
      dSlipAfterApprove.paymentStatus === 'PAID' &&
        dSlipAfterApprove.packageSnapshotJson?.id === 'premium' &&
        dSlipAfterApprove.packageSnapshotJson?.name === origPremium.name,
      'Test 6b: Approving BANK SLIP locks the exact submission-time Premium snapshot (not mid-flight Admin edit)'
    );
    await pricingConfig.savePricingCatalog(originalCatalogClone, adminUser.id);

    // Reject test: Premium -> VIP bank slip rejected leaves Premium untouched
    const slipRej = await paymentService.submitBankPaymentSlip({
      dossierId: dSlip.id,
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      amount: vipPrice - premPrice,
      currency: 'EUR',
      referenceCode: `UPG-REJ-${stamp}`,
      fileUrl: '/uploads/upg-rej.pdf',
      fileName: 'upg-rej.pdf',
      bankName: 'ABB',
      senderName: 'Tural Quliyev',
      scope: 'ADDITIONAL_SERVICES',
      pendingPackageUpgrade: { targetPackageId: 'vip' },
    });
    await paymentService.reviewBankPaymentSlip({
      receiptId: slipRej.id,
      adminUserId: adminUser.id,
      action: 'REJECTED',
      adminNotes: 'Invalid slip',
    });
    const dSlipAfterRej = await prisma.dossier.findUnique({ where: { id: dSlip.id } });
    assert(
      dSlipAfterRej.packageSnapshotJson?.id === 'premium' && dSlipAfterRej.paymentStatus === 'PAID',
      'Test 6c: Rejecting BANK SLIP upgrade leaves current Premium snapshot untouched'
    );

    // =========================================================================
    // TEST 7: Unpaid (PENDING) Dossier Upgrade-Only Behavior
    // =========================================================================
    const dUnpaid = await dossierLifecycle.createDossier({
      userId: clientUser.id,
      portalType: 'INDIVIDUAL',
      countryId: country.id,
      visaCategoryId: visaCategory.id,
      package: 'standard',
      applicants: [{ firstName: 'Rauf', lastName: 'Huseynov', passportNumber: `PU${stamp}1` }],
    });
    cleanup.dossierIds.push(dUnpaid.id);

    const unpaidUpg = await serviceService.updateDossierPackage({
      dossierId: dUnpaid.id,
      packageId: 'premium',
      user: clientUser,
    });
    assert(
      unpaidUpg.dossier.packageSnapshotJson?.id === 'premium' && unpaidUpg.dossier.paymentStatus === 'PENDING',
      'Test 7a: Unpaid dossier can upgrade Standard -> Premium via PATCH /package'
    );
    await assertRejects(
      () => serviceService.updateDossierPackage({ dossierId: dUnpaid.id, packageId: 'standard', user: clientUser }),
      'downgrades are not allowed',
      'Test 7b: Unpaid dossier still blocks Premium -> Standard downgrade'
    );

    // =========================================================================
    // TEST 8: Promo Code Preview & Application on Package Upgrade
    // =========================================================================
    const promo20 = await promoService.createPromoCode(
      {
        code: `UPG20_${stamp}`,
        title: '20% Off Upgrade',
        discountType: 'PERCENTAGE',
        discountValue: 20,
        applyTarget: 'SERVICE_AND_EXTRAS_ONLY',
        applicableScope: 'ADDITIONAL_SERVICES',
        maxUses: 5,
        maxUsesPerUser: 2,
      },
      adminUser.id
    );
    cleanup.promoIds.push(promo20.id);

    const deltaVip = Number((vipPrice - premPrice).toFixed(2));
    const expectedDisc = Number((deltaVip * 0.2).toFixed(2));
    const expectedNet = Number((deltaVip - expectedDisc).toFixed(2));

    const promoPreview = await promoService.validatePromoCode({
      code: promo20.code,
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      dossierId: dSlip.id,
      scope: 'ADDITIONAL_SERVICES',
      upgradePackageId: 'vip',
    });
    assert(
      promoPreview.originalAmountEur === deltaVip &&
        promoPreview.discountAmountEur === expectedDisc &&
        promoPreview.finalAmountEur === expectedNet,
      'Test 8a: Promo validate with upgradePackageId computes exact discount on package upgrade delta',
      `orig=${promoPreview.originalAmountEur}, disc=${promoPreview.discountAmountEur}, final=${promoPreview.finalAmountEur}`
    );

    const promoUpgRes = await serviceService.upgradeDossierPackage({
      dossierId: dSlip.id,
      packageId: 'vip',
      paymentMethod: 'WALLET',
      promoCode: promo20.code,
      user: clientUser,
    });
    assert(
      promoUpgRes.discountAmountEur === expectedDisc &&
        promoUpgRes.paidAmountEur === expectedNet &&
        promoUpgRes.packageSnapshot.id === 'vip',
      'Test 8b: Atomic WALLET upgrade applies promo discount cleanly and locks VIP snapshot',
      `disc=${promoUpgRes.discountAmountEur}, paid=${promoUpgRes.paidAmountEur}`
    );
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  } finally {
    // Always restore original Admin pricing catalog first!
    try {
      await pricingConfig.savePricingCatalog(originalCatalogClone, null);
    } catch (restoreErr) {
      console.error('[CATALOG RESTORE WARN]', restoreErr.message);
    }

    await new Promise((r) => setTimeout(r, 400));

    try {
      if (cleanup.dossierIds.length > 0) {
        await prisma.bankPaymentReceipt.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.dossierStatusHistory.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.promoCodeRedemption.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.transaction.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.additionalService.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.applicant.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.dossier.deleteMany({ where: { id: { in: cleanup.dossierIds } } });
      }
      if (cleanup.promoIds.length > 0) {
        await prisma.promoCodeRedemption.deleteMany({ where: { promoCodeId: { in: cleanup.promoIds } } });
        await prisma.promoCode.deleteMany({ where: { id: { in: cleanup.promoIds } } });
      }
      if (cleanup.countryIds.length > 0) {
        await prisma.visaCategory.deleteMany({ where: { countryId: { in: cleanup.countryIds } } });
        await prisma.country.deleteMany({ where: { id: { in: cleanup.countryIds } } });
      }
      if (cleanup.userIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { userId: { in: cleanup.userIds } } });
        await prisma.bankPaymentReceipt.deleteMany({ where: { userId: { in: cleanup.userIds } } });
        const wallets = await prisma.wallet.findMany({ where: { userId: { in: cleanup.userIds } } });
        const walletIds = wallets.map((w) => w.id);
        if (walletIds.length > 0) {
          await prisma.walletTransaction.deleteMany({ where: { walletId: { in: walletIds } } });
          await prisma.wallet.deleteMany({ where: { id: { in: walletIds } } });
        }
        await prisma.transaction.deleteMany({ where: { userId: { in: cleanup.userIds } } });
        await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
      }
    } catch (cleanupErr) {
      console.error('[CLEANUP WARN]', cleanupErr.message);
    }

    await prisma.$disconnect();
    console.log(`\n=== Package Upgrade & Immutable Snapshot E2E Result: ${passed} passed, ${failed} failed ===`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

run();

/* eslint-disable no-console */
const prisma = require('../config/db');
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

  try {
    console.log('=== Buy Services on Already-Paid Dossiers E2E Suite ===');

    const { prices, eurToAznRate } = await serviceService.getDynamicPricingSettings();
    const expressPrice = Number(prices.EXPRESS_PROCESSING ?? 60);
    const translationPrice = Number(prices.TRANSLATION_APOSTILLE ?? 45);
    const courierPrice = Number(prices.COURIER ?? 20);
    const smsPrice = Number(prices.SMS_TRACKING ?? 5);

    // 1. Setup isolated test users, country, visa category
    const adminUser = await prisma.user.create({
      data: {
        email: `buy_srv_admin_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy_password',
        fullName: 'Buy Services Admin',
        role: 'ADMIN',
        isVerified: true,
      },
    });
    cleanup.userIds.push(adminUser.id);

    const clientUser = await prisma.user.create({
      data: {
        email: `buy_srv_client_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy_password',
        fullName: 'Buy Services Client',
        role: 'INDIVIDUAL',
        isVerified: true,
      },
    });
    cleanup.userIds.push(clientUser.id);

    const country = await prisma.country.create({
      data: {
        code: `B${stamp.slice(-2)}`,
        nameAz: `BuySrv Country ${stamp}`,
        nameEn: `BuySrv Country ${stamp}`,
        nameRu: `BuySrv Country ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(country.id);

    const visaCategory = await prisma.visaCategory.create({
      data: {
        countryId: country.id,
        code: `SHORT_TOURISM_${stamp}`,
        nameAz: `Short Tourism ${stamp}`,
        nameEn: `Short Tourism ${stamp}`,
        nameRu: `Short Tourism ${stamp}`,
        baseFee: 80,
      },
    });

    // Top up client wallet generously for wallet settlement tests
    await walletService.topupWallet({
      userId: clientUser.id,
      amount: 1000,
      currency: 'EUR',
      method: 'CARD',
    });

    // Helper: create a PAID dossier with bundled services
    async function createPaidDossier({
      suffix,
      paxCount,
      govFee,
      serviceFee,
      extraFee,
      totalAmount,
      paidTxAmount,
      bundledServices = [],
    }) {
      const dossier = await prisma.dossier.create({
        data: {
          dossierNumber: `BSV-${stamp}-${suffix}`,
          userId: clientUser.id,
          countryId: country.id,
          visaCategoryId: visaCategory.id,
          portalType: 'INDIVIDUAL',
          paymentStatus: 'PAID',
          governmentFee: govFee,
          serviceFee,
          extraServicesFee: extraFee,
          totalAmount,
          currentStep: 6,
          applicants: {
            create: Array.from({ length: paxCount }, (_, idx) => ({
              firstName: idx === 0 ? 'Primary' : `Companion${idx}`,
              lastName: 'Tester',
              passportNumber: `P${stamp}${suffix}${idx}`,
              familyRole: idx === 0 ? 'PRIMARY' : 'SPOUSE',
              formDataJson: { package: 'vip' },
            })),
          },
          services: {
            create: bundledServices.map((s) => ({
              serviceType: s.serviceType,
              price: s.price,
              status: 'ACTIVE',
              applicantId: null,
              metadataJson: { package: 'vip', bundledInPackage: 'vip' },
            })),
          },
          transactions: {
            create: {
              userId: clientUser.id,
              amount: paidTxAmount,
              currency: 'EUR',
              status: 'PAID',
              paymentProvider: 'WALLET',
              orderReference: `INIT-${stamp}-${suffix}`,
            },
          },
        },
        include: { applicants: true, services: true },
      });
      cleanup.dossierIds.push(dossier.id);
      return dossier;
    }

    const vipBundledRows = [
      { serviceType: 'SMS_TRACKING', price: 12 },
      { serviceType: 'BIOMETRIC_PHOTO', price: 15 },
      { serviceType: 'FILE_PREPARATION', price: 55 },
      { serviceType: 'PREMIUM_LOUNGE', price: 81 },
      { serviceType: 'FORM_ASSIST', price: 20 },
      { serviceType: 'TRAVEL_INSURANCE', price: 35 },
      { serviceType: 'HOTEL_BOOKING', price: 15 },
      { serviceType: 'FLIGHT_BOOKING', price: 24 },
    ]; // Sum = €257 (1x per-person price, while pax=2 paid €514!)

    // =========================================================================
    // TEST 1: Multi-Pax Paid VIP Dossier (pax=2, total=€674, bundled sum=€257)
    // =========================================================================
    const dMulti = await createPaidDossier({
      suffix: 'M1',
      paxCount: 2,
      govFee: 80,
      serviceFee: 0,
      extraFee: 514,
      totalAmount: 674,
      paidTxAmount: 674,
      bundledServices: vipBundledRows,
    });

    const stagedMulti = await serviceService.checkoutServices({
      dossierId: dMulti.id,
      user: clientUser,
      items: [{ serviceType: 'EXPRESS_PROCESSING', applicantId: dMulti.applicants[0].id }],
    });

    assert(
      stagedMulti.updatedTotalAmount === Number((674 + expressPrice).toFixed(2)),
      'Test 1a: Multi-pax VIP dossier totalAmount increments cleanly without dropping 2nd pax package fee',
      `expected ${674 + expressPrice}, got ${stagedMulti.updatedTotalAmount}`
    );
    assert(
      stagedMulti.remainingBalanceEur === expressPrice,
      'Test 1b: Multi-pax VIP dossier remainingBalanceEur equals exact add-on price',
      `expected ${expressPrice}, got ${stagedMulti.remainingBalanceEur}`
    );

    const payMulti = await walletService.payWithWallet({
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      dossierId: dMulti.id,
      scope: 'ADDITIONAL_SERVICES',
    });

    assert(
      payMulti.paidAmountEur === expressPrice,
      'Test 1c: Wallet settlement succeeds on multi-pax paid VIP dossier (NO "already fully paid" error)',
      `expected ${expressPrice}, got ${payMulti.paidAmountEur}`
    );

    const dMultiAfter = await prisma.dossier.findUnique({ where: { id: dMulti.id } });
    assert(dMultiAfter.paymentStatus === 'PAID', 'Test 1d: Multi-pax dossier returns to PAID after wallet settlement');

    // =========================================================================
    // TEST 2: Single-Pax Custom Admin Package Price (total=€380 > gov+bundled)
    // =========================================================================
    const dSingleCustom = await createPaidDossier({
      suffix: 'S1',
      paxCount: 1,
      govFee: 80,
      serviceFee: 0,
      extraFee: 300,
      totalAmount: 380,
      paidTxAmount: 380,
      bundledServices: [{ serviceType: 'PREMIUM_LOUNGE', price: 81 }],
    });

    const stagedSingle = await serviceService.checkoutServices({
      dossierId: dSingleCustom.id,
      user: clientUser,
      items: [{ serviceType: 'TRANSLATION_APOSTILLE', applicantId: dSingleCustom.applicants[0].id }],
    });

    assert(
      stagedSingle.updatedTotalAmount === Number((380 + translationPrice).toFixed(2)),
      'Test 2a: Single-pax custom package totalAmount preserves custom package fee',
      `expected ${380 + translationPrice}, got ${stagedSingle.updatedTotalAmount}`
    );

    const cardIntent = await paymentService.createPaymentIntent(
      {
        dossierId: dSingleCustom.id,
        purpose: 'ADDITIONAL_SERVICES',
        scope: 'ADDITIONAL_SERVICES',
      },
      clientUser.id,
      null,
      'INDIVIDUAL'
    );
    assert(
      cardIntent.amount === translationPrice,
      'Test 2b: Card createPaymentIntent succeeds for exact add-on amount on single-pax custom package dossier',
      `expected ${translationPrice}, got ${cardIntent.amount}`
    );

    await paymentService.confirmPaymentSuccess(cardIntent.paymentIntentId);
    const dSingleAfter = await prisma.dossier.findUnique({ where: { id: dSingleCustom.id } });
    assert(dSingleAfter.paymentStatus === 'PAID', 'Test 2c: Single-pax dossier returns to PAID after card confirmation');

    // =========================================================================
    // TEST 3: Self-Healing Previously Corrupted Paid Dossier (total €477 < settled €674)
    // =========================================================================
    const dCorrupted = await createPaidDossier({
      suffix: 'C1',
      paxCount: 2,
      govFee: 80,
      serviceFee: 0,
      extraFee: 317,
      totalAmount: 477, // Corrupted lower than settled €674!
      paidTxAmount: 674,
      bundledServices: vipBundledRows,
    });

    const stagedCorrupted = await serviceService.checkoutServices({
      dossierId: dCorrupted.id,
      user: clientUser,
      items: [{ serviceType: 'COURIER', applicantId: dCorrupted.applicants[0].id }],
    });

    assert(
      stagedCorrupted.updatedTotalAmount === Number((674 + courierPrice).toFixed(2)),
      'Test 3a: Previously corrupted dossier self-heals baseline to settledCreditEur before adding add-on',
      `expected ${674 + courierPrice}, got ${stagedCorrupted.updatedTotalAmount}`
    );
    assert(
      stagedCorrupted.remainingBalanceEur === courierPrice,
      'Test 3b: Self-healed dossier remainingBalanceEur equals exact add-on price',
      `expected ${courierPrice}, got ${stagedCorrupted.remainingBalanceEur}`
    );

    const payCorrupted = await walletService.payWithWallet({
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      dossierId: dCorrupted.id,
      scope: 'ADDITIONAL_SERVICES',
    });
    assert(
      payCorrupted.paidAmountEur === courierPrice,
      'Test 3c: Self-healed dossier pays cleanly via wallet',
      `expected ${courierPrice}, got ${payCorrupted.paidAmountEur}`
    );

    // =========================================================================
    // TEST 4: Promo Code on Multi-Pax VIP Add-On + Promo-Safe Cancel Refund Cap
    // =========================================================================
    const promo20 = await promoService.createPromoCode(
      {
        code: `BSV20_${stamp}`,
        title: '20% Off Add-On',
        discountType: 'PERCENTAGE',
        discountValue: 20,
        applyTarget: 'TOTAL_AMOUNT',
        applicableScope: 'ADDITIONAL_SERVICES',
        maxUses: 5,
        maxUsesPerUser: 2,
      },
      adminUser.id
    );
    cleanup.promoIds.push(promo20.id);

    const dPromo = await createPaidDossier({
      suffix: 'P1',
      paxCount: 2,
      govFee: 80,
      serviceFee: 0,
      extraFee: 514,
      totalAmount: 674,
      paidTxAmount: 674,
      bundledServices: vipBundledRows,
    });

    const stagedPromo = await serviceService.checkoutServices({
      dossierId: dPromo.id,
      user: clientUser,
      items: [{ serviceType: 'EXPRESS_PROCESSING', applicantId: dPromo.applicants[0].id }],
    });

    const expectedDiscount = Number((expressPrice * 0.2).toFixed(2));
    const expectedCashPaid = Number((expressPrice - expectedDiscount).toFixed(2));

    const payPromo = await walletService.payWithWallet({
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      dossierId: dPromo.id,
      promoCode: promo20.code,
      scope: 'ADDITIONAL_SERVICES',
    });

    assert(
      payPromo.discountAmountEur === expectedDiscount && payPromo.paidAmountEur === expectedCashPaid,
      'Test 4a: Promo code applies cleanly to add-on service on multi-pax paid VIP dossier',
      `expected discount=${expectedDiscount} paid=${expectedCashPaid}, got discount=${payPromo.discountAmountEur} paid=${payPromo.paidAmountEur}`
    );

    const cancelPromoAddon = await serviceService.removeServiceFromDossier(stagedPromo.services[0].id, clientUser);
    assert(
      cancelPromoAddon.refundedAmountEur === expectedCashPaid,
      'Test 4b: Cancelling promo-discounted add-on on VIP dossier caps wallet refund to exact cash paid (no promo arbitrage)',
      `expected refund=${expectedCashPaid}, got ${cancelPromoAddon.refundedAmountEur}`
    );
    assert(
      cancelPromoAddon.updatedTotalAmount === 674,
      'Test 4c: Cancelling add-on restores multi-pax VIP dossier totalAmount cleanly to €674',
      `expected 674, got ${cancelPromoAddon.updatedTotalAmount}`
    );

    // =========================================================================
    // TEST 5: Rollback on Failed Payment (Unpaid Add-On Removal Restores PAID, Zero Fake Refund)
    // =========================================================================
    const walletBeforeRollback = await walletService.getUserWalletOverview(clientUser.id);

    const stagedUnpaid = await serviceService.checkoutServices({
      dossierId: dMulti.id,
      user: clientUser,
      items: [{ serviceType: 'TRANSLATION_APOSTILLE', applicantId: dMulti.applicants[0].id }],
    });

    const dMultiPending = await prisma.dossier.findUnique({ where: { id: dMulti.id } });
    assert(
      dMultiPending.paymentStatus === 'PENDING',
      'Test 5a: Staging unpaid add-on transitions paid dossier to PENDING until settled'
    );

    const rollbackRes = await serviceService.removeServiceFromDossier(stagedUnpaid.services[0].id, clientUser);
    const dMultiRestored = await prisma.dossier.findUnique({ where: { id: dMulti.id } });
    const walletAfterRollback = await walletService.getUserWalletOverview(clientUser.id);

    assert(
      dMultiRestored.paymentStatus === 'PAID',
      'Test 5b: Rollback removing unpaid add-on automatically restores dossier paymentStatus back to PAID',
      `got ${dMultiRestored.paymentStatus}`
    );
    assert(
      rollbackRes.refundedToWallet === false &&
        rollbackRes.refundedAmountEur === 0 &&
        walletAfterRollback.balanceEur === walletBeforeRollback.balanceEur,
      'Test 5c: Rollback removing unpaid add-on issues ZERO fake wallet refund',
      `before=${walletBeforeRollback.balanceEur}, after=${walletAfterRollback.balanceEur}, refunded=${rollbackRes.refundedAmountEur}`
    );
    assert(
      dMultiRestored.totalAmount === Number((674 + expressPrice).toFixed(2)),
      'Test 5d: Rollback restores exact pre-checkout totalAmount',
      `expected ${674 + expressPrice}, got ${dMultiRestored.totalAmount}`
    );

    // =========================================================================
    // TEST 6: Bundled Package Service Removal Guard (Non-Staff Blocked with 400)
    // =========================================================================
    const bundledRow = dMulti.services.find((s) => s.serviceType === 'PREMIUM_LOUNGE');
    await assertRejects(
      () => serviceService.removeServiceFromDossier(bundledRow.id, clientUser),
      'included in your active package',
      'Test 6: Client cannot individually cancel a bundledInPackage service'
    );

    // =========================================================================
    // TEST 7: Duplicate Active Service Guard (Clear 400 Instead of "Already Fully Paid")
    // =========================================================================
    await assertRejects(
      () =>
        serviceService.checkoutServices({
          dossierId: dMulti.id,
          user: clientUser,
          items: [{ serviceType: 'PREMIUM_LOUNGE', applicantId: dMulti.applicants[0].id }],
        }),
      'already active on this dossier',
      'Test 7a: Checkout of already-bundled service returns clear 400 message'
    );

    await assertRejects(
      () =>
        serviceService.checkoutServices({
          dossierId: dMulti.id,
          user: clientUser,
          items: [{ serviceType: 'EXPRESS_PROCESSING', applicantId: dMulti.applicants[0].id }],
        }),
      'already active on this dossier',
      'Test 7b: Checkout of already-purchased standalone service returns clear 400 message'
    );

    // =========================================================================
    // TEST 8: Client Downgrade Blocked & Paid Upgrade Preserves Standalone Add-On
    // =========================================================================
    await assertRejects(
      () =>
        serviceService.updateDossierPackage({
          dossierId: dMulti.id,
          packageId: 'standard',
          user: clientUser,
        }),
      'downgrades are not allowed',
      'Test 8a: Client cannot downgrade a VIP dossier down to Standard'
    );

    const dUpgradeBase = await createPaidDossier({
      suffix: 'U8',
      paxCount: 1,
      govFee: 80,
      serviceFee: 0,
      extraFee: 0,
      totalAmount: 80,
      paidTxAmount: 80,
      bundledServices: [],
    });
    await prisma.applicant.updateMany({
      where: { dossierId: dUpgradeBase.id },
      data: { formDataJson: { package: 'standard' } },
    });
    await serviceService.purchaseAddonServices({
      dossierId: dUpgradeBase.id,
      user: clientUser,
      paymentMethod: 'WALLET',
      items: [{ serviceType: 'EXPRESS_PROCESSING', applicantId: dUpgradeBase.applicants[0].id }],
    });
    const pkgUpgrade = await serviceService.upgradeDossierPackage({
      dossierId: dUpgradeBase.id,
      packageId: 'premium',
      paymentMethod: 'WALLET',
      user: clientUser,
    });
    const hasExpressAfterSwitch = (pkgUpgrade.dossier.services || []).some(
      (s) => s.serviceType === 'EXPRESS_PROCESSING' && s.status === 'ACTIVE'
    );
    assert(
      hasExpressAfterSwitch,
      'Test 8b: Upgrading dossier package preserves standalone purchased add-on services'
    );

    // =========================================================================
    // TEST 9: Atomic Single-Step WALLET Purchase on PAID Dossier With Historical Drift (HU-AZ-2026-91529 Profile)
    // =========================================================================
    const dDrift = await createPaidDossier({
      suffix: 'D1',
      paxCount: 2,
      govFee: 80,
      serviceFee: 0,
      extraFee: 514,
      totalAmount: 674,
      paidTxAmount: 640, // Historical €34 drift while paymentStatus === 'PAID'
      bundledServices: vipBundledRows,
    });

    const walletBeforeDrift = await walletService.getUserWalletOverview(clientUser.id);
    const atomicWalletRes = await serviceService.purchaseAddonServices({
      dossierId: dDrift.id,
      user: clientUser,
      paymentMethod: 'WALLET',
      items: [{ serviceType: 'EXPRESS_PROCESSING', applicantId: dDrift.applicants[0].id }],
    });
    const dDriftAfter = await prisma.dossier.findUnique({
      where: { id: dDrift.id },
      include: { services: true },
    });

    assert(
      atomicWalletRes.paidAmountEur === expressPrice,
      'Test 9a: Atomic WALLET purchase charges exact add-on price (never inflated by historical €34 dossier drift)',
      `expected ${expressPrice}, got ${atomicWalletRes.paidAmountEur}`
    );
    assert(
      Number((walletBeforeDrift.balanceEur - atomicWalletRes.newBalance).toFixed(2)) === expressPrice,
      'Test 9b: Wallet balance debited by exact add-on price',
      `before=${walletBeforeDrift.balanceEur}, after=${atomicWalletRes.newBalance}`
    );
    assert(
      dDriftAfter.paymentStatus === 'PAID' &&
        dDriftAfter.services.some((s) => s.serviceType === 'EXPRESS_PROCESSING' && s.status === 'ACTIVE'),
      'Test 9c: Atomic WALLET purchase activates service while keeping dossier PAID'
    );

    // =========================================================================
    // TEST 10: Atomic Single-Step CARD Purchase on OVERPAID PAID Dossier (paid €800 > total €674)
    // =========================================================================
    const dOverpaid = await createPaidDossier({
      suffix: 'O1',
      paxCount: 2,
      govFee: 80,
      serviceFee: 0,
      extraFee: 514,
      totalAmount: 674,
      paidTxAmount: 800, // Overpaid by €126!
      bundledServices: vipBundledRows,
    });

    const atomicCardIntent = await serviceService.purchaseAddonServices({
      dossierId: dOverpaid.id,
      user: clientUser,
      paymentMethod: 'CARD',
      items: [{ serviceType: 'TRANSLATION_APOSTILLE', applicantId: dOverpaid.applicants[0].id }],
    });

    assert(
      atomicCardIntent.zeroDueSettled === false && atomicCardIntent.amount === translationPrice && Boolean(atomicCardIntent.paymentIntentId),
      'Test 10a: Atomic CARD purchase on overpaid PAID dossier creates PaymentIntent for exact add-on price (NO "already fully paid" error)',
      `got ${JSON.stringify(atomicCardIntent)}`
    );

    // Before confirmation: ZERO premature/orphan service rows and dossier remains PAID
    const dOverpaidBeforeConfirm = await prisma.dossier.findUnique({
      where: { id: dOverpaid.id },
      include: { services: true },
    });
    assert(
      dOverpaidBeforeConfirm.paymentStatus === 'PAID' &&
        !dOverpaidBeforeConfirm.services.some((s) => s.serviceType === 'TRANSLATION_APOSTILLE'),
      'Test 10b: Pending CARD intent leaves 0 premature unpaid services and keeps dossier PAID'
    );

    // Confirm card payment -> activates service atomically
    await paymentService.confirmPaymentSuccess(atomicCardIntent.paymentIntentId);
    // Double-confirm idempotency check -> must NOT duplicate service row
    await paymentService.confirmPaymentSuccess(atomicCardIntent.paymentIntentId);

    const dOverpaidAfterConfirm = await prisma.dossier.findUnique({
      where: { id: dOverpaid.id },
      include: { services: true },
    });
    const transMatches = dOverpaidAfterConfirm.services.filter((s) => s.serviceType === 'TRANSLATION_APOSTILLE');
    assert(
      dOverpaidAfterConfirm.paymentStatus === 'PAID' &&
        transMatches.length === 1 &&
        dOverpaidAfterConfirm.totalAmount === Number((674 + translationPrice).toFixed(2)),
      'Test 10c: Confirming CARD intent idempotently activates exactly 1 service row and updates totalAmount',
      `matches=${transMatches.length}, total=${dOverpaidAfterConfirm.totalAmount}`
    );

    // =========================================================================
    // TEST 11: Abandoned / Unconfirmed CARD Intent Leaves 0 Orphan Services
    // =========================================================================
    await serviceService.purchaseAddonServices({
      dossierId: dOverpaid.id,
      user: clientUser,
      paymentMethod: 'CARD',
      items: [{ serviceType: 'EXPRESS_PROCESSING', applicantId: dOverpaid.applicants[0].id }],
    });
    const dAbandonedCheck = await prisma.dossier.findUnique({
      where: { id: dOverpaid.id },
      include: { services: true },
    });
    assert(
      dAbandonedCheck.paymentStatus === 'PAID' &&
        !dAbandonedCheck.services.some((s) => s.serviceType === 'EXPRESS_PROCESSING'),
      'Test 11: Abandoned CARD intent creates 0 orphan services and preserves PAID dossier status'
    );

    // =========================================================================
    // TEST 12: Atomic BANK WIRE SLIP Purchase (Approve Activates / Reject Leaves 0 Orphans)
    // =========================================================================
    const dSlip = await createPaidDossier({
      suffix: 'B1',
      paxCount: 1,
      govFee: 80,
      serviceFee: 0,
      extraFee: 0,
      totalAmount: 80,
      paidTxAmount: 80,
      bundledServices: [],
    });

    const slipApprove = await paymentService.submitBankPaymentSlip({
      dossierId: dSlip.id,
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      amount: Number((smsPrice * eurToAznRate).toFixed(2)),
      currency: 'AZN',
      referenceCode: `SLIP-OK-${stamp}`,
      fileUrl: '/uploads/test-slip-ok.pdf',
      fileName: 'test-slip-ok.pdf',
      bankName: 'ABB',
      senderName: 'Buy Services Client',
      purpose: 'Value-Added Services (1 item)',
      scope: 'ADDITIONAL_SERVICES',
      pendingAddonServices: [{ serviceType: 'SMS_TRACKING', applicantId: dSlip.applicants[0].id }],
    });

    const dSlipBeforeApprove = await prisma.dossier.findUnique({
      where: { id: dSlip.id },
      include: { services: true },
    });
    assert(
      dSlipBeforeApprove.paymentStatus === 'PAID' &&
        !dSlipBeforeApprove.services.some((s) => s.serviceType === 'SMS_TRACKING'),
      'Test 12a: Submitting BANK SLIP does not prematurely activate unpaid service or flip PAID dossier to PENDING'
    );

    await paymentService.reviewBankPaymentSlip({
      receiptId: slipApprove.id,
      adminUserId: adminUser.id,
      action: 'APPROVED',
      adminNotes: 'Verified',
    });

    const dSlipAfterApprove = await prisma.dossier.findUnique({
      where: { id: dSlip.id },
      include: { services: true },
    });
    assert(
      dSlipAfterApprove.paymentStatus === 'PAID' &&
        dSlipAfterApprove.services.some((s) => s.serviceType === 'SMS_TRACKING' && s.status === 'ACTIVE'),
      'Test 12b: Admin approving BANK SLIP atomically activates pending add-on service'
    );

    const slipReject = await paymentService.submitBankPaymentSlip({
      dossierId: dSlip.id,
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      amount: Number((courierPrice * eurToAznRate).toFixed(2)),
      currency: 'AZN',
      referenceCode: `SLIP-REJ-${stamp}`,
      fileUrl: '/uploads/test-slip-rej.pdf',
      fileName: 'test-slip-rej.pdf',
      bankName: 'ABB',
      senderName: 'Buy Services Client',
      purpose: 'Value-Added Services (1 item)',
      scope: 'ADDITIONAL_SERVICES',
      pendingAddonServices: [{ serviceType: 'COURIER', applicantId: dSlip.applicants[0].id }],
    });

    await paymentService.reviewBankPaymentSlip({
      receiptId: slipReject.id,
      adminUserId: adminUser.id,
      action: 'REJECTED',
      adminNotes: 'Mismatch',
    });

    const dSlipAfterReject = await prisma.dossier.findUnique({
      where: { id: dSlip.id },
      include: { services: true },
    });
    assert(
      dSlipAfterReject.paymentStatus === 'PAID' &&
        !dSlipAfterReject.services.some((s) => s.serviceType === 'COURIER'),
      'Test 12c: Admin rejecting BANK SLIP leaves 0 orphan services and keeps dossier PAID'
    );

    // =========================================================================
    // TEST 13: 100% Free Promo on Atomic CARD Purchase Settles Instantly at €0.00
    // =========================================================================
    const promo100 = await promoService.createPromoCode(
      {
        code: `BSV100_${stamp}`,
        title: '100% Free Add-On',
        discountType: 'PERCENTAGE',
        discountValue: 100,
        applyTarget: 'SERVICE_AND_EXTRAS_ONLY',
        applicableScope: 'ADDITIONAL_SERVICES',
        maxUses: 5,
        maxUsesPerUser: 2,
      },
      adminUser.id
    );
    cleanup.promoIds.push(promo100.id);

    const previewDriftPromo = await promoService.validatePromoCode({
      code: promo100.code,
      userId: clientUser.id,
      userRole: 'INDIVIDUAL',
      dossierId: dDrift.id,
      scope: 'ADDITIONAL_SERVICES',
      cartItems: [{ serviceType: 'TRANSLATION_APOSTILLE', applicantId: dDrift.applicants[0].id }],
    });
    assert(
      previewDriftPromo.originalAmountEur === translationPrice && previewDriftPromo.finalAmountEur === 0,
      'Test 13a: Promo preview on PAID dossier with drift computes strictly on cart items subtotal',
      `orig=${previewDriftPromo.originalAmountEur}, final=${previewDriftPromo.finalAmountEur}`
    );

    const freeCardRes = await serviceService.purchaseAddonServices({
      dossierId: dDrift.id,
      user: clientUser,
      paymentMethod: 'CARD',
      promoCode: promo100.code,
      items: [{ serviceType: 'TRANSLATION_APOSTILLE', applicantId: dDrift.applicants[0].id }],
    });
    assert(
      freeCardRes.zeroDueSettled === true &&
        freeCardRes.amount === 0 &&
        Array.isArray(freeCardRes.services) &&
        freeCardRes.services.length === 1,
      'Test 13b: 100% Free Promo settles atomic CARD add-on purchase instantly at €0.00 (NO "already fully paid" error)'
    );

    // =========================================================================
    // TEST 14: Unified FX Rate Across Wallet, Service, and Promo Engines
    // =========================================================================
    const walletRate = await walletService.getEurToAznRate(prisma);
    assert(
      walletRate === eurToAznRate && previewDriftPromo.eurToAznRate === eurToAznRate,
      'Test 14: Wallet, Service, and Promo modules all use the exact same unified FX rate',
      `wallet=${walletRate}, service=${eurToAznRate}, promo=${previewDriftPromo.eurToAznRate}`
    );
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  } finally {
    // Allow fire-and-forget post-payment receipt hooks to finish before deleting test dossiers
    await new Promise((r) => setTimeout(r, 400));
    // Full FK-safe cleanup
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
    console.log(`\n=== Buy Services Paid Dossier E2E Result: ${passed} passed, ${failed} failed ===`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

run();

/* eslint-disable no-console */
const jwt = require('jsonwebtoken');
const prisma = require('../config/db');
const env = require('../config/env');

const API_BASE = process.env.API_BASE_URL || 'http://localhost:5000/api/v1';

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

function mintToken(user) {
  return jwt.sign(
    { userId: user.id, id: user.id, email: user.email, role: user.role },
    env.JWT_SECRET,
    { expiresIn: '2h' }
  );
}

async function apiRaw(method, endpoint, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const arrayBuf = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
  const text = buffer.toString('utf8');
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return {
    status: res.status,
    ok: res.ok,
    contentType: res.headers.get('content-type') || '',
    disposition: res.headers.get('content-disposition') || '',
    rowCountHeader: res.headers.get('x-export-row-count'),
    buffer,
    text,
    json,
  };
}

async function run() {
  const stamp = Date.now().toString().slice(-6);
  const cleanup = {
    userIds: [],
    promoIds: [],
    redemptionIds: [],
  };

  try {
    console.log('=== Admin Promo Codes Customizable Report Export (CSV / PDF / JSON) E2E ===');

    // 1. Setup Admin + 2 Customer Users (including one with CSV formula injection payload in companyName!)
    const adminUser = await prisma.user.create({
      data: {
        email: `promoexp_admin_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Export Officer',
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(adminUser.id);

    const customerA = await prisma.user.create({
      data: {
        email: `secret_alice_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Alice SecretName',
        phone: '+994501119988',
        companyName: '=SUM(A1:A2)',
        role: 'INDIVIDUAL',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(customerA.id);

    const customerB = await prisma.user.create({
      data: {
        email: `bob_agent_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Bob AgentOwner',
        phone: '+994552223344',
        companyName: 'Caspian Tours LLC',
        role: 'AGENT_TUR_OPERATOR',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(customerB.id);

    const adminToken = mintToken(adminUser);
    const clientToken = mintToken(customerA);

    // 2. Create 2 Promo Codes + 3 Redemptions across distinct dates, portals & payment methods
    const promo1 = await prisma.promoCode.create({
      data: {
        code: `EXP1_${stamp}`,
        title: `Winter Promo ${stamp}`,
        discountType: 'PERCENTAGE',
        discountValue: 20,
        applyTarget: 'TOTAL_AMOUNT',
        applicableScope: 'ALL',
        allowedPortalsJson: ['INDIVIDUAL', 'GROUP_AGENT', 'CORPORATE'],
        status: 'ACTIVE',
        currentUses: 2,
        createdByUserId: adminUser.id,
      },
    });
    cleanup.promoIds.push(promo1.id);

    const promo2 = await prisma.promoCode.create({
      data: {
        code: `EXP2_${stamp}`,
        title: `VIP Fixed ${stamp}`,
        discountType: 'FIXED_EUR',
        discountValue: 15,
        applyTarget: 'TOTAL_AMOUNT',
        applicableScope: 'ALL',
        allowedPortalsJson: ['INDIVIDUAL', 'GROUP_AGENT'],
        status: 'ACTIVE',
        currentUses: 1,
        createdByUserId: adminUser.id,
      },
    });
    cleanup.promoIds.push(promo2.id);

    // Redemption 1: Jan 15, 2026 — INDIVIDUAL, WALLET, APPLIED, Customer A (inside narrow test range)
    const red1 = await prisma.promoCodeRedemption.create({
      data: {
        promoCodeId: promo1.id,
        promoCodeSnapshot: promo1.code,
        discountTypeSnapshot: 'PERCENTAGE',
        discountValueSnapshot: 20,
        userId: customerA.id,
        portalType: 'INDIVIDUAL',
        scope: 'DOSSIER_PAYMENT',
        paymentMethod: 'WALLET',
        originalAmountEur: 100,
        eligibleAmountEur: 100,
        discountAmountEur: 20,
        finalAmountEur: 80,
        status: 'APPLIED',
        reservedAt: new Date('2026-01-15T10:00:00.000Z'),
        confirmedAt: new Date('2026-01-15T10:05:00.000Z'),
      },
    });
    cleanup.redemptionIds.push(red1.id);

    // Redemption 2: Jan 20, 2026 — GROUP_AGENT, CARD, APPLIED, Customer B (inside narrow test range)
    const red2 = await prisma.promoCodeRedemption.create({
      data: {
        promoCodeId: promo1.id,
        promoCodeSnapshot: promo1.code,
        discountTypeSnapshot: 'PERCENTAGE',
        discountValueSnapshot: 20,
        userId: customerB.id,
        portalType: 'GROUP_AGENT',
        scope: 'GROUP_BATCH_PAYMENT',
        paymentMethod: 'CARD',
        originalAmountEur: 250,
        eligibleAmountEur: 250,
        discountAmountEur: 50,
        finalAmountEur: 200,
        status: 'APPLIED',
        reservedAt: new Date('2026-01-20T14:00:00.000Z'),
        confirmedAt: new Date('2026-01-20T14:02:00.000Z'),
      },
    });
    cleanup.redemptionIds.push(red2.id);

    // Redemption 3: Mar 10, 2026 — INDIVIDUAL, BANK_TRANSFER, APPLIED, Customer A (OUTSIDE Jan range)
    const red3 = await prisma.promoCodeRedemption.create({
      data: {
        promoCodeId: promo2.id,
        promoCodeSnapshot: promo2.code,
        discountTypeSnapshot: 'FIXED_EUR',
        discountValueSnapshot: 15,
        userId: customerA.id,
        portalType: 'INDIVIDUAL',
        scope: 'DOSSIER_PAYMENT',
        paymentMethod: 'BANK_TRANSFER',
        originalAmountEur: 120,
        eligibleAmountEur: 120,
        discountAmountEur: 15,
        finalAmountEur: 105,
        status: 'APPLIED',
        reservedAt: new Date('2026-03-10T09:00:00.000Z'),
        confirmedAt: new Date('2026-03-10T09:30:00.000Z'),
      },
    });
    cleanup.redemptionIds.push(red3.id);

    // 3. RBAC & Validation Guards
    const clientPreviewRes = await apiRaw('POST', '/admin/promocodes/export/preview', {
      token: clientToken,
      body: { reportType: 'REDEMPTIONS', format: 'CSV', columns: ['promoCode'] },
    });
    assert(clientPreviewRes.status === 403, 'Non-admin receives 403 on export preview');

    const clientExportRes = await apiRaw('POST', '/admin/promocodes/export', {
      token: clientToken,
      body: { reportType: 'REDEMPTIONS', format: 'CSV', columns: ['promoCode'] },
    });
    assert(clientExportRes.status === 403, 'Non-admin receives 403 on export download');

    const emptyColsRes = await apiRaw('POST', '/admin/promocodes/export', {
      token: adminToken,
      body: { reportType: 'REDEMPTIONS', format: 'CSV', columns: [] },
    });
    assert(emptyColsRes.status === 400, 'Empty columns array rejected with 400');

    const badDateOrderRes = await apiRaw('POST', '/admin/promocodes/export', {
      token: adminToken,
      body: {
        reportType: 'REDEMPTIONS',
        format: 'CSV',
        dateFrom: '2026-05-01',
        dateTo: '2026-01-01',
        columns: ['promoCode'],
      },
    });
    assert(badDateOrderRes.status === 400, 'Inverted dateFrom > dateTo rejected with 400');

    // 4. Date Range + Payment Method Filtering on Preview
    const previewJanRes = await apiRaw('POST', '/admin/promocodes/export/preview', {
      token: adminToken,
      body: {
        reportType: 'REDEMPTIONS',
        format: 'CSV',
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        promoCodeIds: [promo1.id, promo2.id],
        columns: ['promoCode', 'discountAmountEur', 'finalAmountEur'],
      },
    });
    assert(
      previewJanRes.status === 200 &&
        previewJanRes.json?.data?.totalRows === 2 &&
        previewJanRes.json?.data?.summary?.totalDiscountEur === 70 &&
        previewJanRes.json?.data?.summary?.netCollectedEur === 280,
      'Preview date range (Jan 2026) excludes Mar 2026 record and computes exact EUR totals (2 rows, -70, 280)'
    );

    const previewCardOnlyRes = await apiRaw('POST', '/admin/promocodes/export/preview', {
      token: adminToken,
      body: {
        reportType: 'REDEMPTIONS',
        format: 'CSV',
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        promoCodeIds: [promo1.id, promo2.id],
        paymentMethods: ['CARD'],
        columns: ['promoCode', 'paymentMethod', 'discountAmountEur'],
      },
    });
    assert(
      previewCardOnlyRes.status === 200 &&
        previewCardOnlyRes.json?.data?.totalRows === 1 &&
        previewCardOnlyRes.json?.data?.previewRows?.[0]?.paymentMethod === 'CARD',
      'Payment method filter (CARD) isolates exact matching redemption'
    );

    // 5. Strict Privacy Enforcement: Export CSV WITHOUT userName, userEmail, paymentMethod
    const noPiiCsvRes = await apiRaw('POST', '/admin/promocodes/export', {
      token: adminToken,
      body: {
        reportType: 'REDEMPTIONS',
        format: 'CSV',
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        promoCodeIds: [promo1.id, promo2.id],
        columns: ['promoCode', 'portalType', 'discountAmountEur', 'finalAmountEur'],
        includeSummaryRow: true,
      },
    });
    assert(
      noPiiCsvRes.status === 200 &&
        noPiiCsvRes.contentType.includes('text/csv') &&
        noPiiCsvRes.disposition.includes('.csv') &&
        noPiiCsvRes.rowCountHeader === '2',
      'CSV export without PII returned 200 with attachment headers and rowCount=2'
    );
    const noPiiCsvText = noPiiCsvRes.text;
    assert(
      !noPiiCsvText.includes('Alice SecretName') &&
        !noPiiCsvText.includes(`secret_alice_${stamp}@eurotech.test`) &&
        !noPiiCsvText.includes('Bob AgentOwner') &&
        !noPiiCsvText.includes('Payment Method') &&
        !noPiiCsvText.includes('WALLET') &&
        noPiiCsvText.includes(promo1.code) &&
        noPiiCsvText.includes('TOTAL (2 records)'),
      'CSV strictly excludes toggled-off userName, userEmail, and paymentMethod while including selected columns + TOTAL row'
    );

    // 6. Export CSV WITH userName, userEmail, companyName, paymentMethod -> Verify inclusion + CSV Formula Injection defense
    const withPiiCsvRes = await apiRaw('POST', '/admin/promocodes/export', {
      token: adminToken,
      body: {
        reportType: 'REDEMPTIONS',
        format: 'CSV',
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        promoCodeIds: [promo1.id],
        columns: ['promoCode', 'userName', 'userEmail', 'companyName', 'paymentMethod', 'discountAmountEur'],
        includeSummaryRow: false,
      },
    });
    const withPiiCsvText = withPiiCsvRes.text;
    assert(
      withPiiCsvRes.status === 200 &&
        withPiiCsvText.includes('Alice SecretName') &&
        withPiiCsvText.includes(`secret_alice_${stamp}@eurotech.test`) &&
        withPiiCsvText.includes('WALLET') &&
        withPiiCsvText.includes('CARD') &&
        !withPiiCsvText.includes('TOTAL ('),
      'CSV with PII enabled includes exact user names, emails, payment methods, and honors includeSummaryRow=false'
    );
    assert(
      withPiiCsvText.includes("'=SUM(A1:A2)"),
      'CSV neutralizes Excel formula injection (=SUM(A1:A2) prefixed safely with apostrophe)'
    );

    // 7. JSON Export with strict column projection
    const jsonExportRes = await apiRaw('POST', '/admin/promocodes/export', {
      token: adminToken,
      body: {
        reportType: 'REDEMPTIONS',
        format: 'JSON',
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        promoCodeIds: [promo1.id],
        columns: ['promoCode', 'discountAmountEur'],
      },
    });
    assert(
      jsonExportRes.status === 200 &&
        jsonExportRes.contentType.includes('application/json') &&
        jsonExportRes.json?.rows?.length === 2 &&
        Object.keys(jsonExportRes.json.rows[0]).length === 2 &&
        jsonExportRes.json.rows[0].userEmail === undefined &&
        jsonExportRes.json.rows[0].paymentMethod === undefined,
      'JSON export strictly projects ONLY requested columns (zero unrequested keys)'
    );

    // 8. PDF Export returns valid %PDF- binary document
    const pdfExportRes = await apiRaw('POST', '/admin/promocodes/export', {
      token: adminToken,
      body: {
        reportType: 'REDEMPTIONS',
        format: 'PDF',
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        promoCodeIds: [promo1.id],
        columns: ['promoCode', 'userName', 'paymentMethod', 'discountAmountEur', 'finalAmountEur', 'status'],
        includeSummaryRow: true,
      },
    });
    assert(
      pdfExportRes.status === 200 &&
        pdfExportRes.contentType.includes('application/pdf') &&
        pdfExportRes.buffer.slice(0, 5).toString('ascii') === '%PDF-' &&
        pdfExportRes.buffer.length > 1000,
      'PDF export generated valid Landscape A4 %PDF- document'
    );

    // 9. CODES_SUMMARY mode aggregates accurately within date range
    const summaryJsonRes = await apiRaw('POST', '/admin/promocodes/export', {
      token: adminToken,
      body: {
        reportType: 'CODES_SUMMARY',
        format: 'JSON',
        dateFrom: '2026-01-01',
        dateTo: '2026-01-31',
        promoCodeIds: [promo1.id, promo2.id],
        columns: ['code', 'redemptionsInRange', 'uniqueUsersInRange', 'discountGrantedEur', 'netCollectedEur'],
      },
    });
    const summaryRows = summaryJsonRes.json?.rows || [];
    const sRow1 = summaryRows.find((r) => r.code === promo1.code);
    const sRow2 = summaryRows.find((r) => r.code === promo2.code);
    assert(
      summaryJsonRes.status === 200 &&
        summaryRows.length === 2 &&
        sRow1?.redemptionsInRange === '2' &&
        sRow1?.uniqueUsersInRange === '2' &&
        sRow1?.discountGrantedEur === '70.00' &&
        sRow2?.redemptionsInRange === '0' &&
        sRow2?.discountGrantedEur === '0.00',
      'CODES_SUMMARY mode accurately aggregates redemptions strictly within Jan 2026 date range'
    );

    // 10. AuditLog entry recorded
    const exportAudits = await prisma.auditLog.findMany({
      where: { userId: adminUser.id, action: 'PROMO_REPORT_EXPORTED' },
    });
    assert(exportAudits.length >= 4, `AuditLog recorded PROMO_REPORT_EXPORTED entries (${exportAudits.length})`);
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  } finally {
    console.log('Cleaning up synthetic test data...');
    for (const rId of cleanup.redemptionIds) {
      await prisma.promoCodeRedemption.delete({ where: { id: rId } }).catch(() => {});
    }
    for (const pId of cleanup.promoIds) {
      await prisma.promoCode.delete({ where: { id: pId } }).catch(() => {});
    }
    for (const uId of cleanup.userIds) {
      await prisma.auditLog.deleteMany({ where: { userId: uId } }).catch(() => {});
      await prisma.user.delete({ where: { id: uId } }).catch(() => {});
    }
    await prisma.$disconnect();

    console.log(`\nSUMMARY: ${passed} passed, ${failed} failed.`);
    if (failed > 0) process.exit(1);
  }
}

run();

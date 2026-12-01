const prisma = require('../../../config/db');
const { DEFAULT_EUR_TO_AZN_RATE, convertEurToAzn, convertToEur } = require('../../../config/constants');
const { getPricingCatalog } = require('../../service/pricingConfig.service');
const walletService = require('../../payment/wallet.service');

const VALID_RANGES = ['7D', '30D', '90D', '12M', 'ALL'];
const VALID_BATCH_STATUSES = ['ALL', 'DRAFT', 'PROCESSING', 'COMPLETED'];

const DOSSIER_PIPELINE_STAGES = [
  { status: 'RECEIVED', label: 'Received' },
  { status: 'UNDER_REVIEW', label: 'Under Review' },
  { status: 'NEEDS_CORRECTION', label: 'Needs Correction' },
  { status: 'SUBMITTED_TO_CONSULATE', label: 'At Consulate' },
  { status: 'APPROVED', label: 'Approved' },
  { status: 'REJECTED', label: 'Rejected' },
];

const PROVIDER_LABELS = {
  WALLET: 'Company Wallet',
  STRIPE: 'Corporate Card',
  BANK_TRANSFER: 'Bank Wire Transfer',
  LOCAL_BANK: 'Local Bank Gateway',
  PROMO_FULL_COVERAGE: '100% Promo Covered',
};

function normalizeProvider(rawProvider) {
  const p = String(rawProvider || 'STRIPE').toUpperCase();
  if (p === 'STRIPE_CARD' || p === 'CARD') return 'STRIPE';
  if (p === 'WALLET' || p === 'BANK_TRANSFER' || p === 'LOCAL_BANK' || p === 'PROMO_FULL_COVERAGE') {
    return p;
  }
  return 'STRIPE';
}

function isWalletTopupTransaction(tx) {
  if (!tx) return false;
  const prov = String(tx.paymentProvider || '').toUpperCase();
  if (prov === 'WALLET_TOPUP') return true;
  const meta = tx.metadataJson && typeof tx.metadataJson === 'object' ? tx.metadataJson : {};
  if (String(meta.purpose || '').toUpperCase().includes('TOPUP')) return true;
  if (String(tx.orderReference || '').toUpperCase().includes('TOPUP')) return true;
  return false;
}

function normalizeBatchStage(rawStatus) {
  const s = String(rawStatus || 'DRAFT').toUpperCase();
  if (s === 'COMPLETED') return 'COMPLETED';
  if (['PROCESSING', 'SUBMITTED', 'READY'].includes(s)) return 'PROCESSING';
  return 'DRAFT';
}

function matchesBatchStatusFilter(rawStatus, filter) {
  if (!filter || filter === 'ALL') return true;
  return normalizeBatchStage(rawStatus) === filter;
}

function calcDeltaPct(current, previous) {
  const cur = Number(current || 0);
  const prev = Number(previous || 0);
  if (prev <= 0) {
    return cur > 0 ? 100.0 : 0.0;
  }
  return Number((((cur - prev) / prev) * 100).toFixed(1));
}

function startOfUtcDay(d) {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
}

function formatDayKey(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatMonthKey(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function formatDayLabel(d) {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function formatMonthLabel(d) {
  return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
}

function resolveDateWindows(rawRange) {
  const range = VALID_RANGES.includes(String(rawRange || '30D').toUpperCase())
    ? String(rawRange || '30D').toUpperCase()
    : '30D';
  const now = new Date();
  const todayStart = startOfUtcDay(now);

  if (range === '7D') {
    const startDate = new Date(todayStart.getTime() - 6 * 86400 * 1000);
    const prevStartDate = new Date(startDate.getTime() - 7 * 86400 * 1000);
    return { range, granularity: 'DAY', startDate, endDate: now, prevStartDate, prevEndDate: startDate };
  }
  if (range === '30D') {
    const startDate = new Date(todayStart.getTime() - 29 * 86400 * 1000);
    const prevStartDate = new Date(startDate.getTime() - 30 * 86400 * 1000);
    return { range, granularity: 'DAY', startDate, endDate: now, prevStartDate, prevEndDate: startDate };
  }
  if (range === '90D') {
    const startDate = new Date(todayStart.getTime() - 89 * 86400 * 1000);
    const prevStartDate = new Date(startDate.getTime() - 90 * 86400 * 1000);
    return { range, granularity: 'WEEK', startDate, endDate: now, prevStartDate, prevEndDate: startDate };
  }
  if (range === '12M') {
    const startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1, 0, 0, 0, 0));
    const prevStartDate = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth() - 11, 1, 0, 0, 0, 0));
    return { range, granularity: 'MONTH', startDate, endDate: now, prevStartDate, prevEndDate: startDate };
  }
  return { range: 'ALL', granularity: 'MONTH', startDate: null, endDate: now, prevStartDate: null, prevEndDate: null };
}

function buildEmptyTimeSeriesBuckets({ range, granularity, startDate, endDate, earliestDate = null }) {
  const buckets = [];
  const map = new Map();

  const makeEntry = (key, label) => ({
    key,
    label,
    batches: 0,
    employees: 0,
    approved: 0,
    spendEur: 0,
    spendAzn: 0,
  });

  if (granularity === 'DAY') {
    const days = range === '7D' ? 7 : 30;
    const base = startOfUtcDay(startDate);
    for (let i = 0; i < days; i++) {
      const d = new Date(base.getTime() + i * 86400 * 1000);
      const key = formatDayKey(d);
      const entry = makeEntry(key, formatDayLabel(d));
      buckets.push(entry);
      map.set(key, entry);
    }
    return { buckets, map, getBucketKey: (dt) => formatDayKey(new Date(dt)) };
  }

  if (granularity === 'WEEK') {
    const base = startOfUtcDay(startDate);
    const totalWeeks = 13;
    for (let i = 0; i < totalWeeks; i++) {
      const wStart = new Date(base.getTime() + i * 7 * 86400 * 1000);
      const key = `W${String(i + 1).padStart(2, '0')}`;
      const entry = makeEntry(key, formatDayLabel(wStart));
      buckets.push(entry);
      map.set(key, entry);
    }
    const baseMs = base.getTime();
    return {
      buckets,
      map,
      getBucketKey: (dt) => {
        const diffDays = Math.floor((startOfUtcDay(new Date(dt)).getTime() - baseMs) / 86400000);
        const idx = Math.max(0, Math.min(totalWeeks - 1, Math.floor(diffDays / 7)));
        return `W${String(idx + 1).padStart(2, '0')}`;
      },
    };
  }

  const now = new Date(endDate);
  let cursor;
  if (range === '12M') {
    cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  } else {
    const sixMonthsAgo = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
    if (earliestDate) {
      const e = new Date(earliestDate);
      const eMonth = new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), 1));
      cursor = eMonth < sixMonthsAgo ? eMonth : sixMonthsAgo;
    } else {
      cursor = sixMonthsAgo;
    }
    const max24 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 23, 1));
    if (cursor < max24) cursor = max24;
  }

  const endMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  while (cursor <= endMonth) {
    const key = formatMonthKey(cursor);
    const entry = makeEntry(key, formatMonthLabel(cursor));
    buckets.push(entry);
    map.set(key, entry);
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1));
  }

  return { buckets, map, getBucketKey: (dt) => formatMonthKey(new Date(dt)) };
}

function isInWindow(dt, startDate, endDate) {
  if (!dt) return false;
  const t = new Date(dt).getTime();
  if (isNaN(t)) return false;
  if (startDate && t < startDate.getTime()) return false;
  if (endDate && t > endDate.getTime()) return false;
  return true;
}

function isInPrevWindow(dt, prevStartDate, prevEndDate) {
  if (!dt || !prevStartDate || !prevEndDate) return false;
  const t = new Date(dt).getTime();
  if (isNaN(t)) return false;
  return t >= prevStartDate.getTime() && t < prevEndDate.getTime();
}

/**
 * Computes strictly company-scoped Corporate HR Executive Analytics
 * powering GET /api/v1/corporate/analytics.
 *
 * ZERO cross-company, Tour Operator, or Individual B2C data can ever enter any metric.
 */
async function getCorporateExecutiveAnalytics(
  corporateUserId,
  { range: rawRange = '30D', batchStatus: rawBatchStatus = 'ALL' } = {}
) {
  const batchStatusFilter = VALID_BATCH_STATUSES.includes(String(rawBatchStatus || 'ALL').toUpperCase())
    ? String(rawBatchStatus || 'ALL').toUpperCase()
    : 'ALL';

  const window = resolveDateWindows(rawRange);
  const { range, granularity, startDate, endDate, prevStartDate, prevEndDate } = window;

  const [user, catalog, eurToAznRateRaw, walletObj] = await Promise.all([
    prisma.user.findUnique({
      where: { id: corporateUserId },
      select: { id: true, fullName: true, companyName: true, email: true },
    }),
    getPricingCatalog(),
    walletService.getEurToAznRate(),
    walletService.getOrCreateWallet(corporateUserId),
  ]);

  const eurToAznRate = Number(eurToAznRateRaw || DEFAULT_EUR_TO_AZN_RATE) || 1.85;
  const walletSummary = await walletService.recalculateWalletBalances(walletObj.id);
  const wallet = walletSummary.wallet || walletObj;

  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  const todayUtc = startOfUtcDay(endDate);

  // Strictly company-scoped parallel Prisma queries
  const [
    allBatches,
    allCorpDossiers,
    allSettledTxs,
    docStatusGroups,
    allInvoices,
    allDirectoryEmployees,
    allDepartments,
    pendingBankSlips,
    walletTransactions,
    corpAppointments,
    appliedPromoRedemptions,
    recentAuditLogs,
  ] = await Promise.all([
    // 1. All CORPORATE Batches belonging ONLY to this company
    prisma.groupBatch.findMany({
      where: { userId: corporateUserId, portalType: 'CORPORATE' },
      include: {
        dossiers: {
          include: {
            country: { select: { id: true, code: true, nameEn: true, nameAz: true } },
            applicants: {
              select: {
                id: true,
                documents: { select: { id: true, status: true } },
              },
            },
          },
        },
        invoices: { select: { id: true, invoiceNumber: true, amount: true, status: true, dueDate: true } },
        appointments: {
          include: { timeSlot: { select: { date: true, slotDate: true, startTime: true, location: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),

    // 2. All CORPORATE Dossiers belonging ONLY to this company
    prisma.dossier.findMany({
      where: { userId: corporateUserId, portalType: 'CORPORATE' },
      select: {
        id: true,
        dossierNumber: true,
        groupBatchId: true,
        status: true,
        paymentStatus: true,
        totalAmount: true,
        discountAmount: true,
        appliedPromoCode: true,
        countryId: true,
        createdAt: true,
        updatedAt: true,
        country: { select: { id: true, code: true, nameEn: true, nameAz: true } },
        groupBatch: { select: { id: true, code: true, name: true, status: true, packageTier: true } },
        _count: { select: { applicants: true } },
      },
    }),

    // 3. Settled/Refunded transactions belonging ONLY to this company
    prisma.transaction.findMany({
      where: { userId: corporateUserId, status: { in: ['PAID', 'REFUNDED'] } },
      select: {
        id: true,
        dossierId: true,
        amount: true,
        currency: true,
        status: true,
        paymentProvider: true,
        orderReference: true,
        metadataJson: true,
        createdAt: true,
        dossier: {
          select: {
            id: true,
            portalType: true,
            countryId: true,
            groupBatchId: true,
            groupBatch: { select: { status: true, packageTier: true } },
          },
        },
      },
    }),

    // 4. Document verification health strictly for THIS company's CORPORATE dossiers
    prisma.applicantDocument.groupBy({
      by: ['status'],
      where: {
        dossier: {
          userId: corporateUserId,
          portalType: 'CORPORATE',
        },
      },
      _count: { id: true },
    }),

    // 5. All Corporate Proforma Invoices belonging ONLY to this company
    prisma.corporateInvoice.findMany({
      where: { corporateUserId },
      select: { id: true, groupBatchId: true, invoiceNumber: true, amount: true, discountAmount: true, status: true, dueDate: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    }),

    // 6. All Company Employee Directory records + Visa History (for Passport Radar & Active Visas)
    prisma.corporateEmployee.findMany({
      where: { corporateUserId },
      include: { visaHistory: { select: { id: true, status: true } } },
    }),

    // 7. Real Corporate Departments belonging ONLY to this company (NO fake auto-seeding!)
    prisma.corporateDepartment.findMany({
      where: { corporateUserId },
      orderBy: { annualBudget: 'desc' },
    }),

    // 8. Pending Bank Slips belonging ONLY to this company
    prisma.bankPaymentReceipt.findMany({
      where: { userId: corporateUserId, status: 'PENDING' },
      select: { id: true, amount: true, currency: true, createdAt: true },
    }),

    // 9. Company Wallet transactions
    prisma.walletTransaction.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),

    // 10. Corporate Appointments belonging ONLY to this company
    prisma.appointment.findMany({
      where: { userId: corporateUserId },
      include: {
        timeSlot: { select: { date: true, slotDate: true, startTime: true, location: true } },
        groupBatch: { select: { id: true, code: true, name: true, destination: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),

    // 11. Applied Promo Redemptions belonging ONLY to this company
    prisma.promoCodeRedemption.findMany({
      where: {
        userId: corporateUserId,
        status: 'APPLIED',
        ...(startDate ? { confirmedAt: { gte: startDate, lte: endDate } } : {}),
      },
      select: {
        id: true,
        promoCodeId: true,
        promoCodeSnapshot: true,
        originalAmountEur: true,
        discountAmountEur: true,
        finalAmountEur: true,
      },
    }),

    // 12. Company Audit Logs for live HR activity stream
    prisma.auditLog.findMany({
      where: { userId: corporateUserId },
      orderBy: { createdAt: 'desc' },
      take: 12,
    }),
  ]);

  // --- Directory, Active Visas & Passport Expiry Radar ---
  const nowMs = endDate.getTime();
  let activeVisasCount = 0;
  let passportValid = 0;
  let passportWarning = 0;
  let passportCritical = 0;
  let passportExpired = 0;
  let passportUnknown = 0;
  const urgentPassportAlerts = [];

  for (const emp of allDirectoryEmployees) {
    activeVisasCount += (emp.visaHistory || []).filter((v) => v.status === 'ACTIVE').length;
    if (!emp.passportExpiry) {
      passportUnknown += 1;
    } else {
      const expDate = new Date(emp.passportExpiry);
      const daysRemaining = Math.ceil((expDate.getTime() - nowMs) / 86400000);
      if (daysRemaining < 0) {
        passportExpired += 1;
        urgentPassportAlerts.push({
          id: emp.id,
          name: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Employee',
          department: emp.department || 'General',
          passportNumber: emp.passportNumber || 'N/A',
          daysRemaining,
          status: 'EXPIRED',
        });
      } else if (daysRemaining < 90) {
        passportCritical += 1;
        urgentPassportAlerts.push({
          id: emp.id,
          name: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Employee',
          department: emp.department || 'General',
          passportNumber: emp.passportNumber || 'N/A',
          daysRemaining,
          status: 'CRITICAL',
        });
      } else if (daysRemaining <= 180) {
        passportWarning += 1;
        urgentPassportAlerts.push({
          id: emp.id,
          name: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Employee',
          department: emp.department || 'General',
          passportNumber: emp.passportNumber || 'N/A',
          daysRemaining,
          status: 'WARNING',
        });
      } else {
        passportValid += 1;
      }
    }
  }

  urgentPassportAlerts.sort((a, b) => a.daysRemaining - b.daysRemaining);
  const trackedPassports = passportValid + passportWarning + passportCritical + passportExpired;
  const passportCompliancePct =
    trackedPassports > 0 ? Number((((passportValid + passportWarning) / trackedPassports) * 100).toFixed(1)) : 100;

  const passportRadar = {
    total: allDirectoryEmployees.length,
    valid: passportValid,
    warning: passportWarning,
    critical: passportCritical,
    expired: passportExpired,
    unknown: passportUnknown,
    compliancePct: passportCompliancePct,
    urgentAlerts: urgentPassportAlerts.slice(0, 4),
  };

  // --- Real Corporate Departments Utilization ---
  const departments = allDepartments.map((dept) => {
    const empCount = allDirectoryEmployees.filter(
      (e) => e.department && e.department.toLowerCase() === dept.name.toLowerCase()
    ).length;
    const annualBudget = Number(dept.annualBudget || 0);
    const spentBudget = Number(dept.spentBudget || 0);
    const remainingBudget = Math.max(0, Number((annualBudget - spentBudget).toFixed(2)));
    const percentUsed = annualBudget > 0 ? Number(Math.min(100, (spentBudget / annualBudget) * 100).toFixed(1)) : 0;
    return {
      id: dept.id,
      name: dept.name,
      annualBudget,
      spentBudget,
      remainingBudget,
      percentUsed,
      employeeCount: empCount,
    };
  });

  // --- Filtered Batches & Dossiers by batchStatusFilter ---
  const filteredBatches = allBatches.filter((b) => matchesBatchStatusFilter(b.status, batchStatusFilter));
  const filteredBatchIdSet = new Set(filteredBatches.map((b) => b.id));

  const filteredDossiersAllTime = allCorpDossiers.filter(
    (d) => batchStatusFilter === 'ALL' || (d.groupBatchId && filteredBatchIdSet.has(d.groupBatchId))
  );

  const currentRangeBatches = filteredBatches.filter((b) => isInWindow(b.createdAt, startDate, endDate));
  const prevRangeBatches = prevStartDate && prevEndDate
    ? filteredBatches.filter((b) => isInPrevWindow(b.createdAt, prevStartDate, prevEndDate))
    : [];

  const currentRangeDossiers = filteredDossiersAllTime.filter((d) => isInWindow(d.createdAt, startDate, endDate));

  const countBatchPax = (b) => b.dossiers.reduce((sum, d) => sum + (d.applicants?.length || 0), 0);
  const totalBatches = currentRangeBatches.length;
  const prevBatchesCount = prevRangeBatches.length;
  const totalEmployeesInBatches = currentRangeBatches.reduce((sum, b) => sum + countBatchPax(b), 0);
  const prevEmployeesInBatches = prevRangeBatches.reduce((sum, b) => sum + countBatchPax(b), 0);
  const activeBatchesCount = filteredBatches.filter((b) => normalizeBatchStage(b.status) !== 'COMPLETED').length;

  // --- Filtered Non-Topup Transactions (Corporate Mobility Spend Analytics) ---
  const batchStatusById = new Map(allBatches.map((b) => [b.id, b.status]));
  const batchPkgById = new Map(allBatches.map((b) => [b.id, String(b.packageTier || 'standard').toLowerCase()]));
  const batchCountryById = new Map(allBatches.map((b) => [b.id, b.dossiers?.[0]?.countryId || null]));

  const corpSpendTxs = allSettledTxs.filter((tx) => {
    if (isWalletTopupTransaction(tx)) return false;
    const meta = tx.metadataJson && typeof tx.metadataJson === 'object' ? tx.metadataJson : {};
    const linkedBatchId = tx.dossier?.groupBatchId || meta.groupBatchId || null;
    if (batchStatusFilter !== 'ALL') {
      if (!linkedBatchId) return false;
      const st = tx.dossier?.groupBatch?.status || batchStatusById.get(linkedBatchId);
      if (!matchesBatchStatusFilter(st, batchStatusFilter)) return false;
    }
    return true;
  });

  const txDeltaEur = (tx) => {
    const amt = convertToEur(Math.abs(Number(tx.amount || 0)), tx.currency || 'EUR', eurToAznRate);
    return tx.status === 'REFUNDED' ? -amt : amt;
  };

  let allTimeNetSpendEur = 0;
  let currentNetSpendEur = 0;
  let prevNetSpendEur = 0;
  let paidTxCountInRange = 0;

  const paymentMethodMap = new Map();
  const spendByCountryId = new Map();
  const spendByPackageId = new Map();

  let earliestDate = null;
  for (const b of filteredBatches) {
    if (!earliestDate || b.createdAt < earliestDate) earliestDate = b.createdAt;
  }
  for (const tx of corpSpendTxs) {
    if (!earliestDate || tx.createdAt < earliestDate) earliestDate = tx.createdAt;
  }

  const tsBuilder = buildEmptyTimeSeriesBuckets({
    range,
    granularity,
    startDate,
    endDate,
    earliestDate,
  });

  for (const tx of corpSpendTxs) {
    const delta = txDeltaEur(tx);
    allTimeNetSpendEur += delta;

    if (isInWindow(tx.createdAt, startDate, endDate)) {
      currentNetSpendEur += delta;
      if (tx.status === 'PAID') paidTxCountInRange += 1;

      const bKey = tsBuilder.getBucketKey(tx.createdAt);
      const bucket = tsBuilder.map.get(bKey);
      if (bucket) bucket.spendEur += delta;

      if (tx.status === 'PAID') {
        const prov = normalizeProvider(tx.paymentProvider);
        const curProv = paymentMethodMap.get(prov) || { count: 0, amountEur: 0 };
        curProv.count += 1;
        curProv.amountEur += Math.max(0, delta);
        paymentMethodMap.set(prov, curProv);
      }

      const meta = tx.metadataJson && typeof tx.metadataJson === 'object' ? tx.metadataJson : {};
      const linkedBatchId = tx.dossier?.groupBatchId || meta.groupBatchId || null;
      const cId = tx.dossier?.countryId || (linkedBatchId ? batchCountryById.get(linkedBatchId) : null);
      if (cId) {
        spendByCountryId.set(cId, (spendByCountryId.get(cId) || 0) + delta);
      }

      const pkgId = String(
        tx.dossier?.groupBatch?.packageTier || (linkedBatchId ? batchPkgById.get(linkedBatchId) : 'standard')
      ).toLowerCase();
      spendByPackageId.set(pkgId, (spendByPackageId.get(pkgId) || 0) + delta);
    } else if (isInPrevWindow(tx.createdAt, prevStartDate, prevEndDate)) {
      prevNetSpendEur += delta;
    }
  }

  currentNetSpendEur = Number(Math.max(0, currentNetSpendEur).toFixed(2));
  prevNetSpendEur = Number(Math.max(0, prevNetSpendEur).toFixed(2));
  allTimeNetSpendEur = Number(Math.max(0, allTimeNetSpendEur).toFixed(2));

  // Populate Time-Series with Batches, Employees & Approved
  for (const b of currentRangeBatches) {
    const bKey = tsBuilder.getBucketKey(b.createdAt);
    const bucket = tsBuilder.map.get(bKey);
    if (bucket) {
      bucket.batches += 1;
      bucket.employees += countBatchPax(b);
    }
  }
  for (const d of currentRangeDossiers) {
    if (d.status === 'APPROVED') {
      const bKey = tsBuilder.getBucketKey(d.createdAt);
      const bucket = tsBuilder.map.get(bKey);
      if (bucket) bucket.approved += 1;
    }
  }

  const timeSeries = tsBuilder.buckets.map((b) => {
    const spendEur = Number(Math.max(0, b.spendEur).toFixed(2));
    return {
      key: b.key,
      label: b.label,
      batches: b.batches,
      employees: b.employees,
      approved: b.approved,
      spendEur,
      spendAzn: convertEurToAzn(spendEur, eurToAznRate),
    };
  });

  // --- Consular Pipeline & Approval Metrics ---
  const livePipelineCounts = new Map();
  let inProgressDossiersCount = 0;
  let underReviewCount = 0;
  let needsCorrectionCount = 0;
  let submittedToConsulateCount = 0;
  let approvedThisMonth = 0;

  for (const d of filteredDossiersAllTime) {
    livePipelineCounts.set(d.status, (livePipelineCounts.get(d.status) || 0) + 1);
    if (['RECEIVED', 'UNDER_REVIEW', 'NEEDS_CORRECTION', 'SUBMITTED_TO_CONSULATE'].includes(d.status)) {
      inProgressDossiersCount += 1;
    }
    if (d.status === 'UNDER_REVIEW') underReviewCount += 1;
    if (d.status === 'NEEDS_CORRECTION') needsCorrectionCount += 1;
    if (d.status === 'SUBMITTED_TO_CONSULATE') submittedToConsulateCount += 1;
    if (d.status === 'APPROVED' && d.updatedAt >= startOfMonth) {
      approvedThisMonth += 1;
    }
  }

  const rangePipelineCounts = new Map();
  let approvedCount = 0;
  let rejectedCount = 0;
  let turnaroundTotalMs = 0;
  let turnaroundSamples = 0;

  const destMap = new Map();
  for (const d of currentRangeDossiers) {
    rangePipelineCounts.set(d.status, (rangePipelineCounts.get(d.status) || 0) + 1);
    if (d.status === 'APPROVED') approvedCount += 1;
    if (d.status === 'REJECTED') rejectedCount += 1;

    if (d.status === 'APPROVED' || d.status === 'REJECTED') {
      const diffMs = Math.max(0, new Date(d.updatedAt).getTime() - new Date(d.createdAt).getTime());
      turnaroundTotalMs += diffMs;
      turnaroundSamples += 1;
    }

    const cId = d.countryId || 'UNKNOWN';
    const existingDest = destMap.get(cId) || {
      countryId: cId,
      code: d.country?.code || 'EU',
      name: d.country?.nameEn || d.country?.nameAz || 'Schengen',
      dossiers: 0,
      applicants: 0,
      approved: 0,
      rejected: 0,
      revenueEur: 0,
    };
    existingDest.dossiers += 1;
    existingDest.applicants += d._count?.applicants || 0;
    if (d.status === 'APPROVED') existingDest.approved += 1;
    if (d.status === 'REJECTED') existingDest.rejected += 1;
    destMap.set(cId, existingDest);
  }

  const totalRangeDossiersSafe = Math.max(1, currentRangeDossiers.length);
  const statusPipeline = DOSSIER_PIPELINE_STAGES.map((st) => {
    const count = rangePipelineCounts.get(st.status) || 0;
    return {
      status: st.status,
      label: st.label,
      count,
      liveTotal: livePipelineCounts.get(st.status) || 0,
      sharePct: currentRangeDossiers.length > 0 ? Number(((count / totalRangeDossiersSafe) * 100).toFixed(1)) : 0,
    };
  });

  const decidedCount = approvedCount + rejectedCount;
  const approvalRatePct = decidedCount > 0 ? Number(((approvedCount / decidedCount) * 100).toFixed(1)) : 0;
  const avgTurnaroundDays =
    turnaroundSamples > 0 ? Number((turnaroundTotalMs / turnaroundSamples / 86400000).toFixed(1)) : 0;

  // --- Top Business Destinations (Top 8) ---
  const topDestinations = Array.from(destMap.values())
    .map((row) => {
      const spendEur = Number(Math.max(0, spendByCountryId.get(row.countryId) || 0).toFixed(2));
      const decided = row.approved + row.rejected;
      return {
        ...row,
        revenueEur: spendEur,
        approvalRatePct: decided > 0 ? Number(((row.approved / decided) * 100).toFixed(1)) : 0,
      };
    })
    .sort((a, b) => b.dossiers - a.dossiers || b.applicants - a.applicants || b.revenueEur - a.revenueEur)
    .slice(0, 8);

  // --- Package Tier Mix ---
  const pkgCatalogNames = new Map((catalog?.packages || []).map((p) => [String(p.id).toLowerCase(), p.name]));
  const pkgMap = new Map();
  for (const b of currentRangeBatches) {
    const pkgId = String(b.packageTier || 'standard').toLowerCase();
    const cur = pkgMap.get(pkgId) || {
      packageId: pkgId,
      label: pkgCatalogNames.get(pkgId) || pkgId.charAt(0).toUpperCase() + pkgId.slice(1),
      batches: 0,
      employees: 0,
      spendEur: 0,
    };
    cur.batches += 1;
    cur.employees += countBatchPax(b);
    pkgMap.set(pkgId, cur);
  }
  for (const [pkgId, spend] of spendByPackageId.entries()) {
    if (!pkgMap.has(pkgId) && spend > 0) {
      pkgMap.set(pkgId, {
        packageId: pkgId,
        label: pkgCatalogNames.get(pkgId) || pkgId.charAt(0).toUpperCase() + pkgId.slice(1),
        batches: 0,
        employees: 0,
        spendEur: 0,
      });
    }
    if (pkgMap.has(pkgId)) {
      pkgMap.get(pkgId).spendEur = Number(Math.max(0, spend).toFixed(2));
    }
  }
  const totalPkgEmp = Math.max(1, Array.from(pkgMap.values()).reduce((s, r) => s + r.employees, 0));
  const totalPkgSpend = Math.max(1, Array.from(pkgMap.values()).reduce((s, r) => s + r.spendEur, 0));
  const packageBreakdown = Array.from(pkgMap.values())
    .map((row) => ({
      ...row,
      sharePct: row.employees > 0 ? Number(((row.employees / totalPkgEmp) * 100).toFixed(1)) : 0,
      spendSharePct: row.spendEur > 0 ? Number(((row.spendEur / totalPkgSpend) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.employees - a.employees || b.spendEur - a.spendEur);

  // --- Payment Methods ---
  const totalPayVol = Array.from(paymentMethodMap.values()).reduce((s, v) => s + v.amountEur, 0);
  const paymentMethods = Array.from(paymentMethodMap.entries())
    .map(([provider, stats]) => ({
      provider,
      label: PROVIDER_LABELS[provider] || provider,
      count: stats.count,
      amountEur: Number(stats.amountEur.toFixed(2)),
      sharePct: totalPayVol > 0 ? Number(((stats.amountEur / totalPayVol) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.amountEur - a.amountEur);

  // --- Document Verification Health ---
  const docHealth = {
    total: 0,
    verified: 0,
    pending: 0,
    needsCorrection: 0,
    rejected: 0,
    verificationRatePct: 0,
  };
  for (const row of docStatusGroups) {
    const cnt = row._count?.id || 0;
    docHealth.total += cnt;
    if (row.status === 'VERIFIED') docHealth.verified += cnt;
    else if (row.status === 'PENDING') docHealth.pending += cnt;
    else if (row.status === 'NEEDS_CORRECTION') docHealth.needsCorrection += cnt;
    else if (row.status === 'REJECTED') docHealth.rejected += cnt;
  }
  docHealth.verificationRatePct =
    docHealth.total > 0 ? Number(((docHealth.verified / docHealth.total) * 100).toFixed(1)) : 0;

  // --- Corporate Proforma Invoices & Bank Slips ---
  let pendingInvoicesCount = 0;
  let pendingInvoicesEur = 0;
  let paidInvoicesCount = 0;
  let paidInvoicesEur = 0;

  for (const inv of allInvoices) {
    const netAmt = Math.max(0, Number(inv.amount || 0) - Number(inv.discountAmount || 0));
    if (inv.status === 'PENDING' || inv.status === 'OVERDUE') {
      pendingInvoicesCount += 1;
      pendingInvoicesEur += netAmt;
    } else if (inv.status === 'PAID') {
      paidInvoicesCount += 1;
      paidInvoicesEur += netAmt;
    }
  }
  pendingInvoicesEur = Number(pendingInvoicesEur.toFixed(2));
  paidInvoicesEur = Number(paidInvoicesEur.toFixed(2));

  const pendingBankSlipsCount = pendingBankSlips.length;
  const pendingBankSlipsEur = Number(
    pendingBankSlips
      .reduce((sum, s) => sum + convertToEur(Number(s.amount || 0), s.currency || 'EUR', eurToAznRate), 0)
      .toFixed(2)
  );

  // --- Appointments & 14-Day Corporate Schedule ---
  const apptByStatus = {
    CONFIRMED: 0,
    COMPLETED: 0,
    PENDING_PAYMENT: 0,
    RESCHEDULED: 0,
    CANCELLED: 0,
    NO_SHOW: 0,
  };

  const dailyScheduleMap = new Map();
  const dailySchedule = [];
  for (let i = 0; i < 14; i++) {
    const d = new Date(todayUtc.getTime() + i * 86400 * 1000);
    const key = formatDayKey(d);
    const entry = {
      date: key,
      label: formatDayLabel(d),
      booked: 0,
      capacity: 0,
      available: 0,
      occupancyPct: 0,
      groupsCount: 0,
    };
    dailySchedule.push(entry);
    dailyScheduleMap.set(key, entry);
  }

  let upcomingAppointmentsCount = 0;
  let totalBookedNext14d = 0;
  const upcomingList = [];

  for (const appt of corpAppointments) {
    if (apptByStatus[appt.status] !== undefined) {
      apptByStatus[appt.status] += 1;
    }

    const slotDateStr = appt.timeSlot?.slotDate || (appt.timeSlot?.date ? formatDayKey(new Date(appt.timeSlot.date)) : null);
    const isActiveAppt = ['CONFIRMED', 'PENDING_PAYMENT', 'RESCHEDULED'].includes(appt.status);

    if (isActiveAppt && slotDateStr && slotDateStr >= formatDayKey(todayUtc)) {
      upcomingAppointmentsCount += 1;
      upcomingList.push({
        id: appt.id,
        bookingCode: appt.bookingCode || null,
        date: slotDateStr,
        startTime: appt.timeSlot?.startTime || '10:00',
        location: appt.location || appt.timeSlot?.location || 'EuroTech Main Center',
        groupSize: Number(appt.groupSize || 1),
        status: appt.status,
        batchCode: appt.groupBatch?.code || null,
        batchName: appt.groupBatch?.name || 'Corporate Batch',
        destination: appt.groupBatch?.destination || 'Schengen',
      });

      const dayRow = dailyScheduleMap.get(slotDateStr);
      if (dayRow) {
        dayRow.booked += Number(appt.groupSize || 1);
        dayRow.groupsCount += 1;
        totalBookedNext14d += Number(appt.groupSize || 1);
      }
    }
  }

  upcomingList.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  const nextAppt = upcomingList[0] || null;

  const maxDailyBooked = Math.max(1, ...dailySchedule.map((r) => r.booked));
  for (const r of dailySchedule) {
    r.capacity = r.booked > 0 ? r.booked : 0;
    r.available = 0;
    r.occupancyPct = r.booked > 0 ? Number(((r.booked / maxDailyBooked) * 100).toFixed(1)) : 0;
  }

  // --- Promo Code Savings Impact ---
  let totalPromoDiscountEur = 0;
  let totalPromoOriginalEur = 0;
  const promoByCodeMap = new Map();
  for (const r of appliedPromoRedemptions) {
    const disc = Number(r.discountAmountEur || 0);
    const orig = Number(r.originalAmountEur || 0);
    totalPromoDiscountEur += disc;
    totalPromoOriginalEur += orig;
    const key = r.promoCodeId || r.promoCodeSnapshot;
    const cur = promoByCodeMap.get(key) || {
      id: r.promoCodeId,
      code: r.promoCodeSnapshot,
      redemptions: 0,
      discountEur: 0,
    };
    cur.redemptions += 1;
    cur.discountEur += disc;
    promoByCodeMap.set(key, cur);
  }
  totalPromoDiscountEur = Number(totalPromoDiscountEur.toFixed(2));
  const promoImpact = {
    redemptionsCount: appliedPromoRedemptions.length,
    totalDiscountEur: totalPromoDiscountEur,
    avgDiscountPct:
      totalPromoOriginalEur > 0 ? Number(((totalPromoDiscountEur / totalPromoOriginalEur) * 100).toFixed(1)) : 0,
    topCodes: Array.from(promoByCodeMap.values())
      .map((c) => ({ ...c, discountEur: Number(c.discountEur.toFixed(2)) }))
      .sort((a, b) => b.discountEur - a.discountEur || b.redemptions - a.redemptions)
      .slice(0, 4),
  };

  // --- Recent Batches (Top 8 filtered) ---
  const recentBatches = filteredBatches.slice(0, 8).map((b) => {
    const pd = b.dossiers?.[0] || null;
    const applicants = b.dossiers.flatMap((d) => d.applicants || []);
    const empCount = applicants.length;
    const allDocs = applicants.flatMap((a) => a.documents || []);
    const verifiedDocs = allDocs.filter((doc) => doc.status === 'VERIFIED').length;
    const actionDocs = allDocs.filter((doc) => ['REJECTED', 'NEEDS_CORRECTION'].includes(doc.status)).length;
    const pendingInv = (b.invoices || []).find((i) => i.status === 'PENDING' || i.status === 'OVERDUE');

    return {
      id: b.id,
      code: b.code,
      name: b.name,
      destination: pd?.country?.nameEn || b.destination || 'Schengen',
      countryCode: pd?.country?.code || 'EU',
      travelDate: b.travelDate ? new Date(b.travelDate).toISOString().split('T')[0] : null,
      packageTier: String(b.packageTier || 'standard').toLowerCase(),
      employeesCount: empCount,
      docsTotal: allDocs.length,
      docsVerified: verifiedDocs,
      docsActionRequired: actionDocs,
      totalAmountEur: Number(pd?.totalAmount || pendingInv?.amount || 0),
      discountAmountEur: Number(b.discountAmount || pd?.discountAmount || 0),
      appliedPromoCode: b.appliedPromoCode || pd?.appliedPromoCode || null,
      hasPendingInvoice: Boolean(pendingInv),
      paymentStatus: pd?.paymentStatus || (pendingInv ? 'PENDING' : 'PAID'),
      dossierStatus: pd?.status || 'RECEIVED',
      batchStatus: normalizeBatchStage(b.status),
      createdAt: b.createdAt,
    };
  });

  // --- Chronological Live HR Activity Feed (Strictly Scoped to Company) ---
  const rawActivities = [];
  for (const log of recentAuditLogs) {
    const details = log.details && typeof log.details === 'object' ? log.details : {};
    rawActivities.push({
      id: `audit-${log.id}`,
      type: log.action || 'AUDIT',
      title: String(log.action || 'HR Activity').replace(/_/g, ' '),
      description:
        details.message ||
        details.batchName ||
        details.employeeName ||
        'Corporate mobility operation recorded',
      timestamp: new Date(log.createdAt).toISOString(),
      isPositive: ['BATCH_CREATED', 'DELEGATION_SUBMITTED', 'WALLET_TOPUP'].includes(log.action),
    });
  }
  for (const wtx of walletTransactions.slice(0, 6)) {
    const amt = Math.abs(Number(wtx.amount || 0));
    rawActivities.push({
      id: `wtx-${wtx.id}`,
      type: wtx.referenceType || 'WALLET',
      title: wtx.referenceType === 'TOPUP' ? 'Company Wallet Top-Up' : 'Corporate Visa Settlement',
      description: `€${amt.toFixed(2)} — ${wtx.description || wtx.referenceId || 'Wallet transaction'}`,
      timestamp: new Date(wtx.createdAt).toISOString(),
      isPositive: wtx.type === 'CREDIT' && wtx.status === 'PAID',
    });
  }
  rawActivities.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const recentActivities = rawActivities.slice(0, 8);

  const walletBalanceEur = Number(Number(wallet.balance || 0).toFixed(2));
  const avgBatchValueEur = paidTxCountInRange > 0 ? Number((currentNetSpendEur / paidTxCountInRange).toFixed(2)) : 0;

  return {
    meta: {
      range,
      batchStatus: batchStatusFilter,
      granularity,
      eurToAznRate,
      generatedAt: new Date().toISOString(),
      companyName: user?.companyName || user?.fullName || 'Corporate Partner',
      totalDirectoryEmployees: allDirectoryEmployees.length,
      activeVisasCount,
    },
    kpis: {
      totalBatches,
      totalBatchesDeltaPct: calcDeltaPct(totalBatches, prevBatchesCount),
      activeBatchesCount,
      totalEmployeesInBatches,
      totalEmployeesDeltaPct: calcDeltaPct(totalEmployeesInBatches, prevEmployeesInBatches),
      totalDirectoryEmployees: allDirectoryEmployees.length,
      inProgressDossiersCount,
      underReviewCount,
      needsCorrectionCount,
      pendingDocumentsCount: docHealth.pending,
      actionRequiredDocsCount: docHealth.needsCorrection + docHealth.rejected,
      approvalRatePct,
      approvedCount,
      rejectedCount,
      approvedThisMonth,
      activeVisasCount,
      avgTurnaroundDays,
      netSpendEur: currentNetSpendEur,
      netSpendAzn: convertEurToAzn(currentNetSpendEur, eurToAznRate),
      netSpendDeltaPct: calcDeltaPct(currentNetSpendEur, prevNetSpendEur),
      avgBatchValueEur,
      allTimeNetSpendEur,
      walletBalanceEur,
      walletBalanceAzn: convertEurToAzn(walletBalanceEur, eurToAznRate),
      pendingInvoicesCount,
      pendingInvoicesEur,
      paidInvoicesCount,
      promoDiscountsEur: totalPromoDiscountEur,
      passportCompliancePct,
      passportCriticalCount: passportCritical,
      passportWarningCount: passportWarning,
      passportExpiredCount: passportExpired,
      upcomingAppointmentsCount,
      nextAppointmentDate: nextAppt?.date || null,
      nextAppointmentDestination: nextAppt?.destination || null,
    },
    triage: {
      pendingInvoicesCount,
      pendingInvoicesEur,
      docsNeedingActionCount: docHealth.needsCorrection + docHealth.rejected,
      passportAlertsCount: passportCritical + passportExpired,
      passportCriticalCount: passportCritical,
      passportExpiredCount: passportExpired,
      pendingBankSlipsCount,
      pendingBankSlipsEur,
      submittedToConsulateCount,
    },
    timeSeries,
    packageBreakdown,
    statusPipeline,
    documentHealth: docHealth,
    topDestinations,
    paymentMethods,
    treasury: {
      walletBalanceEur,
      walletBalanceAzn: convertEurToAzn(walletBalanceEur, eurToAznRate),
      pendingInvoicesCount,
      pendingInvoicesEur,
      paidInvoicesCount,
      paidInvoicesEur,
      pendingBankSlipsCount,
      pendingBankSlipsEur,
    },
    appointments: {
      upcomingConfirmedCount: upcomingAppointmentsCount,
      totalBookedNext14d,
      totalCapacityNext14d: totalBookedNext14d,
      occupancyPct: totalBookedNext14d > 0 ? 100 : 0,
      byStatus: apptByStatus,
      dailyCapacity: dailySchedule,
      upcomingList: upcomingList.slice(0, 4),
    },
    passportRadar,
    departments,
    promoImpact,
    recentBatches,
    recentActivities,
  };
}

module.exports = {
  getCorporateExecutiveAnalytics,
};

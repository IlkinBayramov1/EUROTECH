const prisma = require('../../../config/db');
const { DEFAULT_EUR_TO_AZN_RATE, convertEurToAzn, convertToEur } = require('../../../config/constants');
const { getAgentCommissionRate } = require('../../../utils/finance.util');
const { getPricingCatalog } = require('../../service/pricingConfig.service');
const walletService = require('../../payment/wallet.service');

const VALID_RANGES = ['7D', '30D', '90D', '12M', 'ALL'];
const VALID_GROUP_STATUSES = ['ALL', 'DRAFT', 'PROCESSING', 'COMPLETED'];

const DOSSIER_PIPELINE_STAGES = [
  { status: 'RECEIVED', label: 'Received' },
  { status: 'UNDER_REVIEW', label: 'Under Review' },
  { status: 'NEEDS_CORRECTION', label: 'Needs Correction' },
  { status: 'SUBMITTED_TO_CONSULATE', label: 'At Consulate' },
  { status: 'APPROVED', label: 'Approved' },
  { status: 'REJECTED', label: 'Rejected' },
];

const PROVIDER_LABELS = {
  WALLET: 'Agency Wallet',
  STRIPE: 'B2B Online Card',
  BANK_TRANSFER: 'Bank Wire Transfer',
  LOCAL_BANK: 'Local Bank Gateway',
  PROMO_FULL_COVERAGE: '100% Promo Covered',
};

const TIER_LADDER = [
  { tier: 'BRONZE', minPax: 0 },
  { tier: 'SILVER', minPax: 25 },
  { tier: 'GOLD', minPax: 60 },
  { tier: 'PLATINUM', minPax: 120 },
];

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

function normalizeGroupStage(rawStatus) {
  const s = String(rawStatus || 'DRAFT').toUpperCase();
  if (s === 'COMPLETED') return 'COMPLETED';
  if (['PROCESSING', 'SUBMITTED', 'READY'].includes(s)) return 'PROCESSING';
  return 'DRAFT';
}

function matchesGroupStatusFilter(rawStatus, filter) {
  if (!filter || filter === 'ALL') return true;
  return normalizeGroupStage(rawStatus) === filter;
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
    groups: 0,
    travelers: 0,
    approved: 0,
    spendEur: 0,
    spendAzn: 0,
    commissionsEur: 0,
    commissionsAzn: 0,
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

  // MONTH granularity (12M or ALL)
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
 * Computes strictly company-scoped Tour Operator Executive Analytics
 * powering GET /api/v1/agent/analytics.
 *
 * ZERO cross-agency or B2C/Corporate data can ever enter any metric.
 */
async function getAgentExecutiveAnalytics(agentUserId, { range: rawRange = '30D', groupStatus: rawGroupStatus = 'ALL' } = {}) {
  const groupStatusFilter = VALID_GROUP_STATUSES.includes(String(rawGroupStatus || 'ALL').toUpperCase())
    ? String(rawGroupStatus || 'ALL').toUpperCase()
    : 'ALL';

  const window = resolveDateWindows(rawRange);
  const { range, granularity, startDate, endDate, prevStartDate, prevEndDate } = window;

  const [user, catalog, eurToAznRateRaw, walletObj] = await Promise.all([
    prisma.user.findUnique({
      where: { id: agentUserId },
      select: { id: true, fullName: true, companyName: true, email: true, agentTier: true },
    }),
    getPricingCatalog(),
    walletService.getEurToAznRate(),
    walletService.getOrCreateWallet(agentUserId),
  ]);

  const eurToAznRate = Number(eurToAznRateRaw || DEFAULT_EUR_TO_AZN_RATE) || 1.85;
  const walletSummary = await walletService.recalculateWalletBalances(walletObj.id);
  const wallet = walletSummary.wallet || walletObj;

  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);

  const todayUtc = startOfUtcDay(endDate);

  // Strictly scoped parallel Prisma queries (ALL constrained to agentUserId)
  const [
    allGroups,
    allAgencyDossiers,
    allSettledTxs,
    docStatusGroups,
    pendingBankSlips,
    walletTransactions,
    payoutRequests,
    agencyAppointments,
    appliedPromoRedemptions,
  ] = await Promise.all([
    // 1. All Tour Groups belonging ONLY to this agency
    prisma.groupBatch.findMany({
      where: { userId: agentUserId, portalType: 'GROUP_AGENT' },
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
        appointments: {
          include: { timeSlot: { select: { date: true, slotDate: true, startTime: true, location: true } } },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),

    // 2. All GROUP_AGENT Dossiers belonging ONLY to this agency
    prisma.dossier.findMany({
      where: { userId: agentUserId, portalType: 'GROUP_AGENT' },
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

    // 3. Settled/Refunded transactions belonging ONLY to this agency
    prisma.transaction.findMany({
      where: { userId: agentUserId, status: { in: ['PAID', 'REFUNDED'] } },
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

    // 4. Document verification health strictly for THIS agency's GROUP_AGENT dossiers
    prisma.applicantDocument.groupBy({
      by: ['status'],
      where: {
        dossier: {
          userId: agentUserId,
          portalType: 'GROUP_AGENT',
        },
      },
      _count: { id: true },
    }),

    // 5. Pending Bank Slips belonging ONLY to this agency
    prisma.bankPaymentReceipt.findMany({
      where: { userId: agentUserId, status: 'PENDING' },
      select: { id: true, amount: true, currency: true, createdAt: true },
    }),

    // 6. Agency Wallet ledger transactions belonging ONLY to this agency's wallet
    prisma.walletTransaction.findMany({
      where: { walletId: wallet.id },
      orderBy: { createdAt: 'desc' },
    }),

    // 7. Agency Payout Requests belonging ONLY to this agency's wallet
    prisma.payoutRequest.findMany({
      where: { walletId: wallet.id },
      select: { id: true, amount: true, status: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    }),

    // 8. Agency Appointments belonging ONLY to this agency
    prisma.appointment.findMany({
      where: { userId: agentUserId },
      include: {
        timeSlot: { select: { date: true, slotDate: true, startTime: true, location: true } },
        groupBatch: { select: { id: true, code: true, name: true, destination: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),

    // 9. Applied Promo Code Redemptions belonging ONLY to this agency
    prisma.promoCodeRedemption.findMany({
      where: {
        userId: agentUserId,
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
  ]);

  // --- Agency Identity & Partner Tier Progress ---
  const agentTier = String(user?.agentTier || 'BRONZE').toUpperCase();
  const ratePerPaxEur = getAgentCommissionRate(agentTier, catalog);

  let lifetimePaidPax = 0;
  let lifetimeTravelersCount = 0;
  for (const g of allGroups) {
    const pax = g.dossiers.reduce((sum, d) => sum + (d.applicants?.length || 0), 0);
    lifetimeTravelersCount += pax;
    const isPaid = g.dossiers.length > 0 && g.dossiers.every((d) => d.paymentStatus === 'PAID');
    const stage = normalizeGroupStage(g.status);
    if (isPaid && ['PROCESSING', 'COMPLETED'].includes(stage)) {
      lifetimePaidPax += pax;
    }
  }

  const curTierIdx = Math.max(0, TIER_LADDER.findIndex((t) => t.tier === agentTier));
  const nextTierDef = curTierIdx < TIER_LADDER.length - 1 ? TIER_LADDER[curTierIdx + 1] : null;
  const curTierMin = TIER_LADDER[curTierIdx]?.minPax || 0;
  const tierProgress = {
    currentTier: agentTier,
    currentRatePerPaxEur: ratePerPaxEur,
    lifetimePaidPax,
    nextTier: nextTierDef ? nextTierDef.tier : null,
    nextTierMinPax: nextTierDef ? nextTierDef.minPax : null,
    nextTierRatePerPaxEur: nextTierDef ? getAgentCommissionRate(nextTierDef.tier, catalog) : ratePerPaxEur,
    paxRemaining: nextTierDef ? Math.max(0, nextTierDef.minPax - lifetimePaidPax) : 0,
    progressPct: nextTierDef
      ? Number(
          Math.min(
            100,
            Math.max(0, ((lifetimePaidPax - curTierMin) / Math.max(1, nextTierDef.minPax - curTierMin)) * 100)
          ).toFixed(1)
        )
      : 100,
  };

  // --- Filtered Groups & Dossiers by groupStatusFilter ---
  const filteredGroups = allGroups.filter((g) => matchesGroupStatusFilter(g.status, groupStatusFilter));
  const filteredGroupIdSet = new Set(filteredGroups.map((g) => g.id));

  const filteredDossiersAllTime = allAgencyDossiers.filter(
    (d) => groupStatusFilter === 'ALL' || (d.groupBatchId && filteredGroupIdSet.has(d.groupBatchId))
  );

  const currentRangeGroups = filteredGroups.filter((g) => isInWindow(g.createdAt, startDate, endDate));
  const prevRangeGroups = prevStartDate && prevEndDate
    ? filteredGroups.filter((g) => isInPrevWindow(g.createdAt, prevStartDate, prevEndDate))
    : [];

  const currentRangeDossiers = filteredDossiersAllTime.filter((d) => isInWindow(d.createdAt, startDate, endDate));

  // Count travelers in current & previous periods
  const countGroupPax = (g) => g.dossiers.reduce((sum, d) => sum + (d.applicants?.length || 0), 0);
  const totalGroups = currentRangeGroups.length;
  const prevGroupsCount = prevRangeGroups.length;
  const totalTravelersInRange = currentRangeGroups.reduce((sum, g) => sum + countGroupPax(g), 0);
  const prevTravelersCount = prevRangeGroups.reduce((sum, g) => sum + countGroupPax(g), 0);
  const activeGroupsCount = filteredGroups.filter((g) => normalizeGroupStage(g.status) !== 'COMPLETED').length;

  // --- Filtered Non-Topup Transactions (Spend Analytics) ---
  const groupStatusById = new Map(allGroups.map((g) => [g.id, g.status]));
  const groupPkgById = new Map(allGroups.map((g) => [g.id, String(g.packageTier || 'standard').toLowerCase()]));
  const groupCountryById = new Map(
    allGroups.map((g) => {
      const pd = g.dossiers?.[0];
      return [g.id, pd?.countryId || null];
    })
  );

  const agencySpendTxs = allSettledTxs.filter((tx) => {
    if (isWalletTopupTransaction(tx)) return false;
    const meta = tx.metadataJson && typeof tx.metadataJson === 'object' ? tx.metadataJson : {};
    const linkedBatchId = tx.dossier?.groupBatchId || meta.groupBatchId || null;
    if (groupStatusFilter !== 'ALL') {
      if (!linkedBatchId) return false;
      const st = tx.dossier?.groupBatch?.status || groupStatusById.get(linkedBatchId);
      if (!matchesGroupStatusFilter(st, groupStatusFilter)) return false;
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

  // Earliest date for ALL timeframe chart
  let earliestDate = null;
  for (const g of filteredGroups) {
    if (!earliestDate || g.createdAt < earliestDate) earliestDate = g.createdAt;
  }
  for (const tx of agencySpendTxs) {
    if (!earliestDate || tx.createdAt < earliestDate) earliestDate = tx.createdAt;
  }

  const tsBuilder = buildEmptyTimeSeriesBuckets({
    range,
    granularity,
    startDate,
    endDate,
    earliestDate,
  });

  for (const tx of agencySpendTxs) {
    const delta = txDeltaEur(tx);
    allTimeNetSpendEur += delta;

    if (isInWindow(tx.createdAt, startDate, endDate)) {
      currentNetSpendEur += delta;
      if (tx.status === 'PAID') paidTxCountInRange += 1;

      const bKey = tsBuilder.getBucketKey(tx.createdAt);
      const bucket = tsBuilder.map.get(bKey);
      if (bucket) {
        bucket.spendEur += delta;
      }

      if (tx.status === 'PAID') {
        const prov = normalizeProvider(tx.paymentProvider);
        const curProv = paymentMethodMap.get(prov) || { count: 0, amountEur: 0 };
        curProv.count += 1;
        curProv.amountEur += Math.max(0, delta);
        paymentMethodMap.set(prov, curProv);
      }

      const meta = tx.metadataJson && typeof tx.metadataJson === 'object' ? tx.metadataJson : {};
      const linkedBatchId = tx.dossier?.groupBatchId || meta.groupBatchId || null;
      const cId = tx.dossier?.countryId || (linkedBatchId ? groupCountryById.get(linkedBatchId) : null);
      if (cId) {
        spendByCountryId.set(cId, (spendByCountryId.get(cId) || 0) + delta);
      }

      const pkgId = String(
        tx.dossier?.groupBatch?.packageTier || (linkedBatchId ? groupPkgById.get(linkedBatchId) : 'standard')
      ).toLowerCase();
      spendByPackageId.set(pkgId, (spendByPackageId.get(pkgId) || 0) + delta);
    } else if (isInPrevWindow(tx.createdAt, prevStartDate, prevEndDate)) {
      prevNetSpendEur += delta;
    }
  }

  currentNetSpendEur = Number(Math.max(0, currentNetSpendEur).toFixed(2));
  prevNetSpendEur = Number(Math.max(0, prevNetSpendEur).toFixed(2));
  allTimeNetSpendEur = Number(Math.max(0, allTimeNetSpendEur).toFixed(2));

  // --- Commissions & Wallet Ledger Metrics ---
  let earnedCommissionsEur = 0;
  let prevEarnedCommissionsEur = 0;
  let lifetimeEarnedCommissionsEur = 0;
  let pendingCommissionsEur = 0;
  let totalWithdrawnEur = 0;

  for (const wtx of walletTransactions) {
    const amt = Math.abs(Number(wtx.amount || 0));
    if (wtx.referenceType === 'COMMISSION' && wtx.type === 'CREDIT') {
      if (wtx.status === 'PAID') {
        lifetimeEarnedCommissionsEur += amt;
        if (isInWindow(wtx.createdAt, startDate, endDate)) {
          earnedCommissionsEur += amt;
          const bKey = tsBuilder.getBucketKey(wtx.createdAt);
          const bucket = tsBuilder.map.get(bKey);
          if (bucket) bucket.commissionsEur += amt;
        } else if (isInPrevWindow(wtx.createdAt, prevStartDate, prevEndDate)) {
          prevEarnedCommissionsEur += amt;
        }
      } else if (wtx.status === 'PENDING') {
        pendingCommissionsEur += amt;
      }
    } else if (wtx.referenceType === 'PAYOUT' && wtx.status === 'PAID') {
      totalWithdrawnEur += amt;
    }
  }

  earnedCommissionsEur = Number(earnedCommissionsEur.toFixed(2));
  prevEarnedCommissionsEur = Number(prevEarnedCommissionsEur.toFixed(2));
  lifetimeEarnedCommissionsEur = Number(lifetimeEarnedCommissionsEur.toFixed(2));
  pendingCommissionsEur = Number(pendingCommissionsEur.toFixed(2));
  totalWithdrawnEur = Number(totalWithdrawnEur.toFixed(2));

  // --- Populate Time-Series with Groups, Travelers & Approved ---
  for (const g of currentRangeGroups) {
    const bKey = tsBuilder.getBucketKey(g.createdAt);
    const bucket = tsBuilder.map.get(bKey);
    if (bucket) {
      bucket.groups += 1;
      bucket.travelers += countGroupPax(g);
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
    const commissionsEur = Number(Math.max(0, b.commissionsEur).toFixed(2));
    return {
      key: b.key,
      label: b.label,
      groups: b.groups,
      travelers: b.travelers,
      approved: b.approved,
      spendEur,
      spendAzn: convertEurToAzn(spendEur, eurToAznRate),
      commissionsEur,
      commissionsAzn: convertEurToAzn(commissionsEur, eurToAznRate),
    };
  });

  // --- Consular Pipeline & Approval Metrics (Strictly Scoped to Agency Dossiers) ---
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

  // --- Top Destination Countries (Top 8) ---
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

  // --- Package Tier Mix (Standard / Premium / VIP) ---
  const pkgCatalogNames = new Map((catalog?.packages || []).map((p) => [String(p.id).toLowerCase(), p.name]));
  const pkgMap = new Map();
  for (const g of currentRangeGroups) {
    const pkgId = String(g.packageTier || 'standard').toLowerCase();
    const cur = pkgMap.get(pkgId) || {
      packageId: pkgId,
      label: pkgCatalogNames.get(pkgId) || pkgId.charAt(0).toUpperCase() + pkgId.slice(1),
      groups: 0,
      travelers: 0,
      spendEur: 0,
    };
    cur.groups += 1;
    cur.travelers += countGroupPax(g);
    pkgMap.set(pkgId, cur);
  }

  for (const [pkgId, spend] of spendByPackageId.entries()) {
    if (!pkgMap.has(pkgId) && spend > 0) {
      pkgMap.set(pkgId, {
        packageId: pkgId,
        label: pkgCatalogNames.get(pkgId) || pkgId.charAt(0).toUpperCase() + pkgId.slice(1),
        groups: 0,
        travelers: 0,
        spendEur: 0,
      });
    }
    if (pkgMap.has(pkgId)) {
      pkgMap.get(pkgId).spendEur = Number(Math.max(0, spend).toFixed(2));
    }
  }

  const totalPkgTravelers = Math.max(1, Array.from(pkgMap.values()).reduce((s, r) => s + r.travelers, 0));
  const totalPkgSpend = Math.max(1, Array.from(pkgMap.values()).reduce((s, r) => s + r.spendEur, 0));
  const packageBreakdown = Array.from(pkgMap.values())
    .map((row) => ({
      ...row,
      sharePct: row.travelers > 0 ? Number(((row.travelers / totalPkgTravelers) * 100).toFixed(1)) : 0,
      spendSharePct: row.spendEur > 0 ? Number(((row.spendEur / totalPkgSpend) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.travelers - a.travelers || b.spendEur - a.spendEur);

  // --- Payment Methods Breakdown ---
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

  // --- Pending Operational Triage ---
  let draftUnpaidGroupsCount = 0;
  let draftUnpaidEur = 0;
  for (const g of allGroups) {
    const pd = g.dossiers?.[0];
    const isPaid = g.dossiers.length > 0 && g.dossiers.every((d) => d.paymentStatus === 'PAID');
    if (!isPaid) {
      draftUnpaidGroupsCount += 1;
      draftUnpaidEur += Math.max(0, Number(pd?.totalAmount || 0) - Number(g.discountAmount || pd?.discountAmount || 0));
    }
  }
  draftUnpaidEur = Number(draftUnpaidEur.toFixed(2));

  const pendingBankSlipsCount = pendingBankSlips.length;
  const pendingBankSlipsEur = Number(
    pendingBankSlips
      .reduce((sum, s) => sum + convertToEur(Number(s.amount || 0), s.currency || 'EUR', eurToAznRate), 0)
      .toFixed(2)
  );

  const pendingPayoutsList = payoutRequests.filter((p) => p.status === 'PENDING');
  const pendingPayoutsCount = pendingPayoutsList.length;
  const pendingPayoutsEur = Number(
    pendingPayoutsList.reduce((sum, p) => sum + Number(p.amount || 0), 0).toFixed(2)
  );

  // --- Appointments & 14-Day Agency Schedule ---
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

  for (const appt of agencyAppointments) {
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
        groupCode: appt.groupBatch?.code || null,
        groupName: appt.groupBatch?.name || 'Tour Group',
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

  // --- Promo Savings Impact ---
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
      .slice(0, 5),
  };

  // --- Recent Groups (Top 8 filtered) ---
  const recentGroups = filteredGroups.slice(0, 8).map((g) => {
    const pd = g.dossiers?.[0] || null;
    const applicants = g.dossiers.flatMap((d) => d.applicants || []);
    const paxCount = applicants.length;
    const allDocs = applicants.flatMap((a) => a.documents || []);
    const verifiedDocs = allDocs.filter((doc) => doc.status === 'VERIFIED').length;
    const rejectedDocs = allDocs.filter((doc) => ['REJECTED', 'NEEDS_CORRECTION'].includes(doc.status)).length;

    return {
      id: g.id,
      code: g.code,
      name: g.name,
      destination: pd?.country?.nameEn || g.destination || 'Schengen',
      countryCode: pd?.country?.code || 'EU',
      travelDate: g.travelDate ? new Date(g.travelDate).toISOString().split('T')[0] : null,
      packageTier: String(g.packageTier || 'standard').toLowerCase(),
      paxCount,
      docsTotal: allDocs.length,
      docsVerified: verifiedDocs,
      docsActionRequired: rejectedDocs,
      totalAmountEur: Number(pd?.totalAmount || 0),
      discountAmountEur: Number(g.discountAmount || pd?.discountAmount || 0),
      appliedPromoCode: g.appliedPromoCode || pd?.appliedPromoCode || null,
      estimatedCommissionEur: Number((paxCount * ratePerPaxEur).toFixed(2)),
      paymentStatus: pd?.paymentStatus || 'PENDING',
      dossierStatus: pd?.status || 'RECEIVED',
      groupStatus: normalizeGroupStage(g.status),
      createdAt: g.createdAt,
    };
  });

  // --- Chronological Live Activity Feed (Strictly Scoped to Agency) ---
  const rawActivities = [];
  for (const g of allGroups.slice(0, 12)) {
    const pax = countGroupPax(g);
    const stage = normalizeGroupStage(g.status);
    rawActivities.push({
      id: `grp-${g.id}`,
      type: stage === 'DRAFT' ? 'GROUP_CREATED' : 'GROUP_SUBMITTED',
      title: stage === 'DRAFT' ? 'Group Draft Initialized' : 'Group Submitted for Processing',
      description: `${g.name} (${g.code}) — ${pax} pax to ${g.destination}`,
      timestamp: new Date(g.createdAt).toISOString(),
      isPositive: stage !== 'DRAFT',
    });
  }
  for (const appt of agencyAppointments.slice(0, 8)) {
    const slotDt = appt.timeSlot?.slotDate || (appt.timeSlot?.date ? formatDayKey(new Date(appt.timeSlot.date)) : '');
    rawActivities.push({
      id: `appt-${appt.id}`,
      type: 'APPOINTMENT',
      title: `Biometric Slot ${appt.status.replace(/_/g, ' ')}`,
      description: `${appt.groupBatch?.name || 'Tour Group'} (${appt.groupSize || 1} pax) — ${slotDt} ${appt.timeSlot?.startTime || ''}`.trim(),
      timestamp: new Date(appt.createdAt).toISOString(),
      isPositive: appt.status === 'CONFIRMED' || appt.status === 'COMPLETED',
    });
  }
  for (const wtx of walletTransactions.slice(0, 10)) {
    const amt = Math.abs(Number(wtx.amount || 0));
    const title =
      wtx.referenceType === 'COMMISSION'
        ? wtx.status === 'PAID'
          ? 'Commission Credited'
          : 'Commission Pending Clearing'
        : wtx.referenceType === 'TOPUP'
          ? 'Agency Wallet Top-Up'
          : wtx.referenceType === 'PAYOUT'
            ? 'Payout Request'
            : 'Visa Fee Settlement';
    rawActivities.push({
      id: `wtx-${wtx.id}`,
      type: wtx.referenceType || 'WALLET',
      title,
      description: `€${amt.toFixed(2)} — ${wtx.description || wtx.referenceId || 'Ledger entry'}`,
      timestamp: new Date(wtx.createdAt).toISOString(),
      isPositive: wtx.type === 'CREDIT' && wtx.status === 'PAID',
    });
  }

  rawActivities.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const recentActivities = rawActivities.slice(0, 8);

  const walletBalanceEur = Number(Number(wallet.balance || 0).toFixed(2));
  const avgGroupValueEur = paidTxCountInRange > 0 ? Number((currentNetSpendEur / paidTxCountInRange).toFixed(2)) : 0;

  return {
    meta: {
      range,
      groupStatus: groupStatusFilter,
      granularity,
      eurToAznRate,
      generatedAt: new Date().toISOString(),
      agencyName: user?.companyName || user?.fullName || 'Travel Agency Partner',
      agentTier,
      ratePerPaxEur,
    },
    kpis: {
      totalGroups,
      totalGroupsDeltaPct: calcDeltaPct(totalGroups, prevGroupsCount),
      activeGroupsCount,
      totalTravelersInRange,
      totalTravelersDeltaPct: calcDeltaPct(totalTravelersInRange, prevTravelersCount),
      lifetimeTravelersCount,
      inProgressDossiersCount,
      underReviewCount,
      needsCorrectionCount,
      pendingDocumentsCount: docHealth.pending,
      actionRequiredDocsCount: docHealth.needsCorrection + docHealth.rejected,
      approvalRatePct,
      approvedCount,
      rejectedCount,
      approvedThisMonth,
      avgTurnaroundDays,
      netSpendEur: currentNetSpendEur,
      netSpendAzn: convertEurToAzn(currentNetSpendEur, eurToAznRate),
      netSpendDeltaPct: calcDeltaPct(currentNetSpendEur, prevNetSpendEur),
      avgGroupValueEur,
      allTimeNetSpendEur,
      earnedCommissionsEur,
      earnedCommissionsAzn: convertEurToAzn(earnedCommissionsEur, eurToAznRate),
      earnedCommissionsDeltaPct: calcDeltaPct(earnedCommissionsEur, prevEarnedCommissionsEur),
      pendingCommissionsEur,
      lifetimeEarnedCommissionsEur,
      walletBalanceEur,
      walletBalanceAzn: convertEurToAzn(walletBalanceEur, eurToAznRate),
      upcomingAppointmentsCount,
      nextAppointmentDate: nextAppt?.date || null,
      nextAppointmentDestination: nextAppt?.destination || null,
      promoDiscountsEur: totalPromoDiscountEur,
    },
    triage: {
      draftUnpaidGroupsCount,
      draftUnpaidEur,
      docsNeedingActionCount: docHealth.needsCorrection + docHealth.rejected,
      pendingBankSlipsCount,
      pendingBankSlipsEur,
      pendingPayoutsCount,
      pendingPayoutsEur,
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
      pendingCommissionsEur,
      lifetimeEarnedCommissionsEur,
      totalWithdrawnEur,
      pendingBankSlipsCount,
      pendingBankSlipsEur,
      pendingPayoutsCount,
      pendingPayoutsEur,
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
    tierProgress,
    promoImpact,
    recentGroups,
    recentActivities,
  };
}

module.exports = {
  getAgentExecutiveAnalytics,
};

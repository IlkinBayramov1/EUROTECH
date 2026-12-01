const { PDFDocument, rgb, StandardFonts } = require('pdf-lib');
const prisma = require('../../../config/db');

const VALID_REPORT_TYPES = ['REDEMPTIONS', 'CODES_SUMMARY'];
const VALID_FORMATS = ['CSV', 'PDF', 'JSON'];
const VALID_PORTALS = ['INDIVIDUAL', 'GROUP_AGENT', 'CORPORATE'];
const VALID_REDEMPTION_STATUSES = ['RESERVED', 'APPLIED', 'RELEASED', 'REFUNDED'];
const VALID_DISPLAY_STATUSES = ['ACTIVE', 'INACTIVE', 'SCHEDULED', 'EXPIRED', 'EXHAUSTED', 'ARCHIVED'];

const REDEMPTION_COLUMNS = [
  { key: 'promoCode', label: 'Promo Code', group: 'promo', weight: 1.2, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'campaignTitle', label: 'Campaign Title', group: 'promo', weight: 1.5, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'discountRule', label: 'Discount Rule', group: 'promo', weight: 1.0, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'userName', label: 'Used By', group: 'identity', weight: 1.5, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'userEmail', label: 'Email Address', group: 'identity', weight: 1.8, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'userPhone', label: 'Phone Number', group: 'identity', weight: 1.2, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'companyName', label: 'Company / Agency', group: 'identity', weight: 1.5, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'userRole', label: 'Account Role', group: 'identity', weight: 1.1, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'portalType', label: 'Portal', group: 'order', weight: 1.1, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'scope', label: 'Payment Scope', group: 'order', weight: 1.3, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'targetReference', label: 'Order / Dossier Ref', group: 'order', weight: 1.4, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'destinationCountry', label: 'Destination Country', group: 'order', weight: 1.2, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'paymentMethod', label: 'Payment Method', group: 'finance', weight: 1.2, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'originalAmountEur', label: 'Original (EUR)', group: 'finance', weight: 1.0, align: 'right', numeric: true, defaultEnabled: true },
  { key: 'eligibleAmountEur', label: 'Eligible (EUR)', group: 'finance', weight: 1.0, align: 'right', numeric: true, defaultEnabled: false },
  { key: 'discountAmountEur', label: 'Discount (EUR)', group: 'finance', weight: 1.0, align: 'right', numeric: true, defaultEnabled: true },
  { key: 'finalAmountEur', label: 'Net Paid (EUR)', group: 'finance', weight: 1.0, align: 'right', numeric: true, defaultEnabled: true },
  { key: 'status', label: 'Status', group: 'audit', weight: 0.95, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'reservedAt', label: 'Used / Reserved At', group: 'audit', weight: 1.35, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'confirmedAt', label: 'Confirmed At', group: 'audit', weight: 1.35, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'releaseReason', label: 'Release / Refund Reason', group: 'audit', weight: 1.6, align: 'left', numeric: false, defaultEnabled: false },
];

const SUMMARY_COLUMNS = [
  { key: 'code', label: 'Promo Code', group: 'promo', weight: 1.2, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'title', label: 'Campaign Title', group: 'promo', weight: 1.5, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'status', label: 'Status', group: 'promo', weight: 0.95, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'discountRule', label: 'Discount Rule', group: 'promo', weight: 1.1, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'applyTarget', label: 'Apply Target', group: 'promo', weight: 1.3, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'allowedPortals', label: 'Allowed Portals', group: 'scope', weight: 1.4, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'applicableScope', label: 'Payment Scope', group: 'scope', weight: 1.3, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'country', label: 'Country Restriction', group: 'scope', weight: 1.2, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'usageQuota', label: 'Total Quota', group: 'usage', weight: 1.0, align: 'left', numeric: false, defaultEnabled: true },
  { key: 'redemptionsInRange', label: 'Uses (In Range)', group: 'usage', weight: 1.0, align: 'right', numeric: true, defaultEnabled: true },
  { key: 'uniqueUsersInRange', label: 'Unique Users', group: 'usage', weight: 1.0, align: 'right', numeric: true, defaultEnabled: true },
  { key: 'grossVolumeEur', label: 'Gross Volume (EUR)', group: 'finance', weight: 1.15, align: 'right', numeric: true, defaultEnabled: true },
  { key: 'discountGrantedEur', label: 'Discounts (EUR)', group: 'finance', weight: 1.15, align: 'right', numeric: true, defaultEnabled: true },
  { key: 'netCollectedEur', label: 'Net Collected (EUR)', group: 'finance', weight: 1.15, align: 'right', numeric: true, defaultEnabled: true },
  { key: 'validityWindow', label: 'Validity Window', group: 'audit', weight: 1.5, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'createdBy', label: 'Created By', group: 'audit', weight: 1.4, align: 'left', numeric: false, defaultEnabled: false },
  { key: 'createdAt', label: 'Created At', group: 'audit', weight: 1.25, align: 'left', numeric: false, defaultEnabled: false },
];

function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function roundMoney(val) {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

function formatMoney(val) {
  return roundMoney(val).toFixed(2);
}

function formatDateTime(val) {
  if (!val) return '';
  const d = new Date(val);
  if (isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function formatDateOnly(val) {
  if (!val) return '';
  const d = new Date(val);
  if (isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

function computeDisplayStatus(promo, now = new Date()) {
  if (!promo) return 'INACTIVE';
  if (promo.status === 'ARCHIVED') return 'ARCHIVED';
  if (promo.status === 'INACTIVE') return 'INACTIVE';
  if (promo.startsAt && new Date(promo.startsAt) > now) return 'SCHEDULED';
  if (promo.expiresAt && new Date(promo.expiresAt) < now) return 'EXPIRED';
  if (promo.maxUses !== null && promo.maxUses !== undefined && promo.currentUses >= promo.maxUses) {
    return 'EXHAUSTED';
  }
  return 'ACTIVE';
}

function formatPortalLabel(portal) {
  if (portal === 'GROUP_AGENT') return 'Tour Operator';
  if (portal === 'CORPORATE') return 'Corporate';
  return 'Individual';
}

function formatScopeLabel(scope) {
  switch (scope) {
    case 'DOSSIER_PAYMENT':
      return 'Individual Dossier';
    case 'GROUP_BATCH_PAYMENT':
      return 'Group / Corporate Invoice';
    case 'ADDITIONAL_SERVICES':
      return 'Additional Services';
    default:
      return 'All Payments';
  }
}

function formatDiscountRule(discountType, discountValue, maxDiscountEur = null) {
  if (discountType === 'PERCENTAGE') {
    const cap = maxDiscountEur ? ` (Cap EUR ${formatMoney(maxDiscountEur)})` : '';
    return `${Number(discountValue || 0)}%${cap}`;
  }
  return `EUR ${formatMoney(discountValue)}`;
}

function parseDateBounds(dateFrom, dateTo) {
  let start = null;
  let end = null;

  if (dateFrom !== undefined && dateFrom !== null && String(dateFrom).trim() !== '') {
    const raw = String(dateFrom).trim();
    const d = raw.length === 10 ? new Date(`${raw}T00:00:00.000Z`) : new Date(raw);
    if (isNaN(d.getTime())) {
      throw httpError(400, 'Invalid dateFrom format. Expected YYYY-MM-DD or ISO timestamp.');
    }
    start = d;
  }

  if (dateTo !== undefined && dateTo !== null && String(dateTo).trim() !== '') {
    const raw = String(dateTo).trim();
    const d = raw.length === 10 ? new Date(`${raw}T23:59:59.999Z`) : new Date(raw);
    if (isNaN(d.getTime())) {
      throw httpError(400, 'Invalid dateTo format. Expected YYYY-MM-DD or ISO timestamp.');
    }
    end = d;
  }

  if (start && end && start > end) {
    throw httpError(400, 'dateFrom cannot be later than dateTo.');
  }

  return { start, end };
}

function resolveSelectedColumns(reportType, requestedColumns) {
  const catalog = reportType === 'CODES_SUMMARY' ? SUMMARY_COLUMNS : REDEMPTION_COLUMNS;
  const catalogMap = new Map(catalog.map((c) => [c.key, c]));

  if (requestedColumns === undefined || requestedColumns === null) {
    return catalog.filter((c) => c.defaultEnabled);
  }

  if (!Array.isArray(requestedColumns)) {
    throw httpError(400, 'columns must be an array of column keys.');
  }

  const seen = new Set();
  const selected = [];
  for (const rawKey of requestedColumns) {
    const key = String(rawKey || '').trim();
    if (!key || seen.has(key)) continue;
    const def = catalogMap.get(key);
    if (def) {
      seen.add(key);
      selected.push(def);
    }
  }

  if (selected.length === 0) {
    throw httpError(400, 'At least one valid column must be selected for export.');
  }

  return selected;
}

function normalizeOptions(raw = {}) {
  const reportType = String(raw.reportType || 'REDEMPTIONS').trim().toUpperCase();
  if (!VALID_REPORT_TYPES.includes(reportType)) {
    throw httpError(400, `Unsupported reportType. Allowed: ${VALID_REPORT_TYPES.join(', ')}`);
  }

  const format = String(raw.format || 'CSV').trim().toUpperCase();
  if (!VALID_FORMATS.includes(format)) {
    throw httpError(400, `Unsupported format. Allowed: ${VALID_FORMATS.join(', ')}`);
  }

  const { start: dateStart, end: dateEnd } = parseDateBounds(raw.dateFrom, raw.dateTo);
  const dateField = raw.dateField === 'confirmedAt' ? 'confirmedAt' : 'reservedAt';

  const promoCodeIds = Array.isArray(raw.promoCodeIds)
    ? [...new Set(raw.promoCodeIds.map((x) => String(x || '').trim()).filter(Boolean))]
    : raw.promoCodeId
      ? [String(raw.promoCodeId).trim()].filter(Boolean)
      : [];

  const portals = Array.isArray(raw.portals)
    ? [...new Set(raw.portals.map((p) => String(p || '').trim().toUpperCase()).filter((p) => VALID_PORTALS.includes(p)))]
    : raw.portal && raw.portal !== 'ALL' && VALID_PORTALS.includes(String(raw.portal).toUpperCase())
      ? [String(raw.portal).toUpperCase()]
      : [];

  const statuses = Array.isArray(raw.statuses)
    ? [
        ...new Set(
          raw.statuses
            .map((s) => String(s || '').trim().toUpperCase())
            .filter((s) =>
              reportType === 'CODES_SUMMARY'
                ? VALID_DISPLAY_STATUSES.includes(s)
                : VALID_REDEMPTION_STATUSES.includes(s)
            )
        ),
      ]
    : [];

  const paymentMethods = Array.isArray(raw.paymentMethods)
    ? [...new Set(raw.paymentMethods.map((m) => String(m || '').trim().toUpperCase()).filter(Boolean))]
    : raw.paymentMethod && raw.paymentMethod !== 'ALL'
      ? [String(raw.paymentMethod).trim().toUpperCase()]
      : [];

  const selectedColumns = resolveSelectedColumns(reportType, raw.columns);
  const includeSummaryRow = raw.includeSummaryRow !== false;

  return {
    reportType,
    format,
    dateFrom: raw.dateFrom ? String(raw.dateFrom).trim() : null,
    dateTo: raw.dateTo ? String(raw.dateTo).trim() : null,
    dateStart,
    dateEnd,
    dateField,
    promoCodeIds,
    portals,
    statuses,
    paymentMethods,
    selectedColumns,
    includeSummaryRow,
  };
}

function projectRow(fullRecord, selectedColumns) {
  const projected = {};
  for (const col of selectedColumns) {
    projected[col.key] = fullRecord[col.key] !== undefined && fullRecord[col.key] !== null ? fullRecord[col.key] : '';
  }
  return projected;
}

async function queryRedemptionsDataset(opts) {
  const where = {};

  if (opts.promoCodeIds.length > 0) {
    where.promoCodeId = { in: opts.promoCodeIds };
  }
  if (opts.portals.length > 0) {
    where.portalType = { in: opts.portals };
  }
  if (opts.statuses.length > 0) {
    where.status = { in: opts.statuses };
  }
  if (opts.paymentMethods.length > 0) {
    where.paymentMethod = { in: opts.paymentMethods };
  }
  if (opts.dateStart || opts.dateEnd) {
    const rangeClause = {};
    if (opts.dateStart) rangeClause.gte = opts.dateStart;
    if (opts.dateEnd) rangeClause.lte = opts.dateEnd;
    where[opts.dateField] = rangeClause;
  }

  const redemptions = await prisma.promoCodeRedemption.findMany({
    where,
    include: {
      promoCode: {
        select: {
          id: true,
          code: true,
          title: true,
          maxDiscountEur: true,
          country: { select: { code: true, nameEn: true } },
        },
      },
      user: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          companyName: true,
          role: true,
        },
      },
      dossier: {
        select: {
          id: true,
          dossierNumber: true,
          country: { select: { code: true, nameEn: true } },
        },
      },
      groupBatch: {
        select: {
          id: true,
          code: true,
          name: true,
          destination: true,
        },
      },
      corporateInvoice: {
        select: {
          id: true,
          invoiceNumber: true,
        },
      },
    },
    orderBy: [{ reservedAt: 'desc' }],
    take: 10000,
  });

  const uniqueUserIds = new Set();
  const uniqueCodeIds = new Set();
  let confirmedCount = 0;
  let reservedCount = 0;
  let releasedCount = 0;
  let refundedCount = 0;
  let grossVolumeEur = 0;
  let eligibleVolumeEur = 0;
  let totalDiscountEur = 0;
  let netCollectedEur = 0;

  const rows = redemptions.map((r) => {
    uniqueUserIds.add(r.userId);
    uniqueCodeIds.add(r.promoCodeId);
    if (r.status === 'APPLIED') confirmedCount += 1;
    else if (r.status === 'RESERVED') reservedCount += 1;
    else if (r.status === 'RELEASED') releasedCount += 1;
    else if (r.status === 'REFUNDED') refundedCount += 1;

    grossVolumeEur += Number(r.originalAmountEur || 0);
    eligibleVolumeEur += Number(r.eligibleAmountEur || 0);
    totalDiscountEur += Number(r.discountAmountEur || 0);
    netCollectedEur += Number(r.finalAmountEur || 0);

    const targetRef =
      r.dossier?.dossierNumber ||
      r.groupBatch?.code ||
      r.corporateInvoice?.invoiceNumber ||
      formatScopeLabel(r.scope);

    const destination =
      r.dossier?.country?.nameEn ||
      r.groupBatch?.destination ||
      r.promoCode?.country?.nameEn ||
      'All Destinations';

    const fullRecord = {
      promoCode: r.promoCodeSnapshot || r.promoCode?.code || '',
      campaignTitle: r.promoCode?.title || '',
      discountRule: formatDiscountRule(r.discountTypeSnapshot, r.discountValueSnapshot, r.promoCode?.maxDiscountEur),
      userName: r.user?.fullName || '',
      userEmail: r.user?.email || '',
      userPhone: r.user?.phone || '',
      companyName: r.user?.companyName || '',
      userRole: r.user?.role || '',
      portalType: formatPortalLabel(r.portalType),
      scope: formatScopeLabel(r.scope),
      targetReference: targetRef,
      destinationCountry: destination,
      paymentMethod: r.paymentMethod || '',
      originalAmountEur: formatMoney(r.originalAmountEur),
      eligibleAmountEur: formatMoney(r.eligibleAmountEur),
      discountAmountEur: formatMoney(r.discountAmountEur),
      finalAmountEur: formatMoney(r.finalAmountEur),
      status: r.status,
      reservedAt: formatDateTime(r.reservedAt),
      confirmedAt: formatDateTime(r.confirmedAt),
      releaseReason: r.releaseReason || '',
    };

    return projectRow(fullRecord, opts.selectedColumns);
  });

  const summary = {
    totalRows: rows.length,
    confirmedCount,
    reservedCount,
    releasedCount,
    refundedCount,
    uniqueUsersCount: uniqueUserIds.size,
    uniqueCodesCount: uniqueCodeIds.size,
    grossVolumeEur: roundMoney(grossVolumeEur),
    eligibleVolumeEur: roundMoney(eligibleVolumeEur),
    totalDiscountEur: roundMoney(totalDiscountEur),
    netCollectedEur: roundMoney(netCollectedEur),
  };

  return { rows, summary };
}

async function queryCodesSummaryDataset(opts) {
  const promoWhere = {};
  if (opts.promoCodeIds.length > 0) {
    promoWhere.id = { in: opts.promoCodeIds };
  }

  const redemptionFilter = {
    status: 'APPLIED',
  };
  if (opts.portals.length > 0) {
    redemptionFilter.portalType = { in: opts.portals };
  }
  if (opts.paymentMethods.length > 0) {
    redemptionFilter.paymentMethod = { in: opts.paymentMethods };
  }
  if (opts.dateStart || opts.dateEnd) {
    const rangeClause = {};
    if (opts.dateStart) rangeClause.gte = opts.dateStart;
    if (opts.dateEnd) rangeClause.lte = opts.dateEnd;
    redemptionFilter[opts.dateField] = rangeClause;
  }

  const promos = await prisma.promoCode.findMany({
    where: promoWhere,
    include: {
      country: { select: { code: true, nameEn: true } },
      createdBy: { select: { fullName: true, email: true } },
      redemptions: {
        where: redemptionFilter,
        select: {
          id: true,
          userId: true,
          originalAmountEur: true,
          discountAmountEur: true,
          finalAmountEur: true,
        },
      },
    },
    orderBy: [{ createdAt: 'desc' }],
  });

  const now = new Date();
  let totalRedemptionsInRange = 0;
  const globalUniqueUsers = new Set();
  let grossVolumeEur = 0;
  let totalDiscountEur = 0;
  let netCollectedEur = 0;

  const filteredPromos = promos.filter((p) => {
    const displayStatus = computeDisplayStatus(p, now);
    if (opts.statuses.length > 0 && !opts.statuses.includes(displayStatus)) {
      return false;
    }
    if (opts.portals.length > 0) {
      const allowed = Array.isArray(p.allowedPortalsJson) ? p.allowedPortalsJson : VALID_PORTALS;
      const intersects = opts.portals.some((reqP) => allowed.includes(reqP));
      if (!intersects) return false;
    }
    return true;
  });

  const rows = filteredPromos.map((p) => {
    const displayStatus = computeDisplayStatus(p, now);
    const allowed = Array.isArray(p.allowedPortalsJson) ? p.allowedPortalsJson : VALID_PORTALS;
    const redList = p.redemptions || [];
    const codeUsers = new Set(redList.map((r) => r.userId));
    codeUsers.forEach((uid) => globalUniqueUsers.add(uid));

    const codeGross = redList.reduce((acc, r) => acc + Number(r.originalAmountEur || 0), 0);
    const codeDisc = redList.reduce((acc, r) => acc + Number(r.discountAmountEur || 0), 0);
    const codeNet = redList.reduce((acc, r) => acc + Number(r.finalAmountEur || 0), 0);

    totalRedemptionsInRange += redList.length;
    grossVolumeEur += codeGross;
    totalDiscountEur += codeDisc;
    netCollectedEur += codeNet;

    const validFrom = formatDateOnly(p.startsAt) || 'Any';
    const validTo = formatDateOnly(p.expiresAt) || 'No expiry';

    const fullRecord = {
      code: p.code,
      title: p.title || '',
      status: displayStatus,
      discountRule: formatDiscountRule(p.discountType, p.discountValue, p.maxDiscountEur),
      applyTarget: p.applyTarget === 'SERVICE_AND_EXTRAS_ONLY' ? 'Services & Extras Only' : 'Total Amount',
      allowedPortals: allowed.map(formatPortalLabel).join(', '),
      applicableScope: formatScopeLabel(p.applicableScope),
      country: p.country ? `${p.country.code} (${p.country.nameEn})` : 'All Countries',
      usageQuota: `${p.currentUses || 0} / ${p.maxUses ?? 'Unlimited'}`,
      redemptionsInRange: String(redList.length),
      uniqueUsersInRange: String(codeUsers.size),
      grossVolumeEur: formatMoney(codeGross),
      discountGrantedEur: formatMoney(codeDisc),
      netCollectedEur: formatMoney(codeNet),
      validityWindow: `${validFrom} to ${validTo}`,
      createdBy: p.createdBy ? `${p.createdBy.fullName} (${p.createdBy.email})` : '',
      createdAt: formatDateTime(p.createdAt),
    };

    return projectRow(fullRecord, opts.selectedColumns);
  });

  const summary = {
    totalRows: rows.length,
    confirmedCount: totalRedemptionsInRange,
    reservedCount: 0,
    releasedCount: 0,
    refundedCount: 0,
    uniqueUsersCount: globalUniqueUsers.size,
    uniqueCodesCount: rows.length,
    grossVolumeEur: roundMoney(grossVolumeEur),
    eligibleVolumeEur: roundMoney(grossVolumeEur),
    totalDiscountEur: roundMoney(totalDiscountEur),
    netCollectedEur: roundMoney(netCollectedEur),
  };

  return { rows, summary };
}

function escapeCsvCell(rawVal, isNumericColumn = false) {
  let str = rawVal === undefined || rawVal === null ? '' : String(rawVal);

  // Neutralize Excel CSV Formula Injection on non-numeric text values
  if (!isNumericColumn && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildTotalsRow(reportType, selectedColumns, summary) {
  const totals = {};
  let labelAssigned = false;

  for (const col of selectedColumns) {
    if (col.key === 'originalAmountEur' || col.key === 'grossVolumeEur') {
      totals[col.key] = formatMoney(summary.grossVolumeEur);
    } else if (col.key === 'eligibleAmountEur') {
      totals[col.key] = formatMoney(summary.eligibleVolumeEur);
    } else if (col.key === 'discountAmountEur' || col.key === 'discountGrantedEur') {
      totals[col.key] = formatMoney(summary.totalDiscountEur);
    } else if (col.key === 'finalAmountEur' || col.key === 'netCollectedEur') {
      totals[col.key] = formatMoney(summary.netCollectedEur);
    } else if (col.key === 'redemptionsInRange') {
      totals[col.key] = String(summary.confirmedCount);
    } else if (col.key === 'uniqueUsersInRange') {
      totals[col.key] = String(summary.uniqueUsersCount);
    } else if (!labelAssigned && !col.numeric) {
      totals[col.key] = `TOTAL (${summary.totalRows} ${reportType === 'CODES_SUMMARY' ? 'codes' : 'records'})`;
      labelAssigned = true;
    } else {
      totals[col.key] = '';
    }
  }

  return totals;
}

function renderCsvBuffer({ reportType, selectedColumns, rows, summary, includeSummaryRow }) {
  const lines = [];
  lines.push(selectedColumns.map((c) => escapeCsvCell(c.label, false)).join(','));

  for (const row of rows) {
    lines.push(selectedColumns.map((c) => escapeCsvCell(row[c.key], c.numeric)).join(','));
  }

  if (includeSummaryRow && rows.length > 0) {
    const totals = buildTotalsRow(reportType, selectedColumns, summary);
    lines.push(selectedColumns.map((c) => escapeCsvCell(totals[c.key], c.numeric)).join(','));
  }

  // UTF-8 BOM so Microsoft Excel renders international characters cleanly
  return Buffer.from(`\uFEFF${lines.join('\r\n')}`, 'utf8');
}

function sanitizeTextForPdf(text) {
  if (text === undefined || text === null) return '';
  const charMap = {
    'ə': 'e', 'Ə': 'E',
    'ı': 'i', 'İ': 'I',
    'ş': 's', 'Ş': 'S',
    'ç': 'c', 'Ç': 'C',
    'ğ': 'g', 'Ğ': 'G',
    'ö': 'o', 'Ö': 'O',
    'ü': 'u', 'Ü': 'U',
    '€': 'EUR ',
    '—': '-',
    '–': '-',
    '·': '|',
  };
  return String(text)
    .replace(/[əƏıİşŞçÇğĞöÖüÜ€—–·]/g, (m) => charMap[m] || m)
    .replace(/[^\x20-\x7E]/g, ' ');
}

function truncateTextToWidth(text, maxWidth, font, fontSize) {
  const safe = sanitizeTextForPdf(text);
  if (!safe) return '-';
  if (font.widthOfTextAtSize(safe, fontSize) <= maxWidth) return safe;

  const ellipsis = '...';
  const ellipsisW = font.widthOfTextAtSize(ellipsis, fontSize);
  let trimmed = safe;
  while (trimmed.length > 1 && font.widthOfTextAtSize(trimmed, fontSize) + ellipsisW > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}${ellipsis}`;
}

async function renderPdfBuffer({ reportType, selectedColumns, rows, summary, meta, includeSummaryRow }) {
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Landscape A4
  const pageWidth = 841.89;
  const pageHeight = 595.28;
  const marginX = 32;
  const tableWidth = pageWidth - marginX * 2;
  const totalWeight = selectedColumns.reduce((acc, c) => acc + (c.weight || 1), 0) || 1;
  const colWidths = selectedColumns.map((c) => ((c.weight || 1) / totalWeight) * tableWidth);
  const colFontSize = selectedColumns.length > 12 ? 6.5 : selectedColumns.length > 8 ? 7.2 : 8.2;
  const headerFontSize = selectedColumns.length > 12 ? 6.8 : 7.8;

  const pages = [];
  const createPage = (isFirstPage) => {
    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    pages.push(page);

    // Top branding header
    page.drawRectangle({
      x: marginX,
      y: pageHeight - 76,
      width: tableWidth,
      height: 50,
      color: rgb(0.06, 0.12, 0.21),
    });

    const reportTitle =
      reportType === 'CODES_SUMMARY'
        ? 'EUROTECH PROMO CODES PERFORMANCE REPORT'
        : 'EUROTECH PROMO CODE REDEMPTIONS REPORT';

    page.drawText(reportTitle, {
      x: marginX + 14,
      y: pageHeight - 48,
      size: 13,
      font: boldFont,
      color: rgb(1, 1, 1),
    });

    const rangeLabel = `Date Range: ${meta.dateFrom || 'All Time'} to ${meta.dateTo || 'Present'} | Generated: ${meta.generatedAt}`;
    page.drawText(sanitizeTextForPdf(rangeLabel), {
      x: marginX + 14,
      y: pageHeight - 65,
      size: 8,
      font,
      color: rgb(0.78, 0.85, 0.94),
    });

    let cursorY = pageHeight - 90;

    if (isFirstPage && includeSummaryRow) {
      const kpiCards = [
        { label: reportType === 'CODES_SUMMARY' ? 'PROMO CODES' : 'MATCHED RECORDS', value: String(summary.totalRows) },
        { label: 'CONFIRMED USES', value: String(summary.confirmedCount) },
        { label: 'GROSS VOLUME', value: `EUR ${formatMoney(summary.grossVolumeEur)}` },
        { label: 'TOTAL DISCOUNTS', value: `-EUR ${formatMoney(summary.totalDiscountEur)}` },
        { label: 'NET COLLECTED', value: `EUR ${formatMoney(summary.netCollectedEur)}` },
      ];
      const gap = 10;
      const cardW = (tableWidth - gap * (kpiCards.length - 1)) / kpiCards.length;
      const cardH = 42;

      kpiCards.forEach((card, idx) => {
        const cx = marginX + idx * (cardW + gap);
        page.drawRectangle({
          x: cx,
          y: cursorY - cardH,
          width: cardW,
          height: cardH,
          color: rgb(0.97, 0.98, 1),
          borderColor: rgb(0.86, 0.89, 0.94),
          borderWidth: 0.8,
        });
        page.drawText(card.label, {
          x: cx + 10,
          y: cursorY - 15,
          size: 6.8,
          font: boldFont,
          color: rgb(0.39, 0.45, 0.55),
        });
        page.drawText(card.value, {
          x: cx + 10,
          y: cursorY - 32,
          size: 10.5,
          font: boldFont,
          color: rgb(0.06, 0.12, 0.21),
        });
      });

      cursorY -= cardH + 14;
    }

    // Table header row
    const headerRowH = 22;
    page.drawRectangle({
      x: marginX,
      y: cursorY - headerRowH,
      width: tableWidth,
      height: headerRowH,
      color: rgb(0.93, 0.95, 0.98),
      borderColor: rgb(0.82, 0.86, 0.92),
      borderWidth: 0.6,
    });

    let colX = marginX;
    selectedColumns.forEach((col, i) => {
      const w = colWidths[i];
      const labelTxt = truncateTextToWidth(col.label, w - 8, boldFont, headerFontSize);
      const textW = boldFont.widthOfTextAtSize(labelTxt, headerFontSize);
      const tx = col.align === 'right' ? colX + w - textW - 4 : colX + 4;
      page.drawText(labelTxt, {
        x: tx,
        y: cursorY - 14.5,
        size: headerFontSize,
        font: boldFont,
        color: rgb(0.12, 0.2, 0.34),
      });
      colX += w;
    });

    cursorY -= headerRowH;
    return { page, cursorY };
  };

  let { page, cursorY } = createPage(true);
  const rowHeight = 18;
  const bottomLimit = 44;

  if (rows.length === 0) {
    page.drawText('No records matched the selected filter criteria.', {
      x: marginX + 12,
      y: cursorY - 22,
      size: 9.5,
      font,
      color: rgb(0.4, 0.46, 0.55),
    });
  } else {
    rows.forEach((row, rowIdx) => {
      if (cursorY - rowHeight < bottomLimit) {
        const next = createPage(false);
        page = next.page;
        cursorY = next.cursorY;
      }

      if (rowIdx % 2 === 1) {
        page.drawRectangle({
          x: marginX,
          y: cursorY - rowHeight,
          width: tableWidth,
          height: rowHeight,
          color: rgb(0.985, 0.99, 0.997),
        });
      }

      page.drawLine({
        start: { x: marginX, y: cursorY - rowHeight },
        end: { x: marginX + tableWidth, y: cursorY - rowHeight },
        thickness: 0.4,
        color: rgb(0.9, 0.92, 0.95),
      });

      let colX = marginX;
      selectedColumns.forEach((col, i) => {
        const w = colWidths[i];
        const cellTxt = truncateTextToWidth(row[col.key], w - 8, font, colFontSize);
        const textW = font.widthOfTextAtSize(cellTxt, colFontSize);
        const tx = col.align === 'right' ? colX + w - textW - 4 : colX + 4;
        page.drawText(cellTxt, {
          x: tx,
          y: cursorY - 12.5,
          size: colFontSize,
          font,
          color: rgb(0.12, 0.16, 0.23),
        });
        colX += w;
      });

      cursorY -= rowHeight;
    });

    if (includeSummaryRow) {
      if (cursorY - rowHeight < bottomLimit) {
        const next = createPage(false);
        page = next.page;
        cursorY = next.cursorY;
      }
      const totals = buildTotalsRow(reportType, selectedColumns, summary);
      page.drawRectangle({
        x: marginX,
        y: cursorY - rowHeight,
        width: tableWidth,
        height: rowHeight,
        color: rgb(0.93, 0.96, 1),
        borderColor: rgb(0.75, 0.83, 0.95),
        borderWidth: 0.6,
      });

      let colX = marginX;
      selectedColumns.forEach((col, i) => {
        const w = colWidths[i];
        const cellTxt = totals[col.key] ? truncateTextToWidth(totals[col.key], w - 8, boldFont, colFontSize) : '';
        if (cellTxt) {
          const textW = boldFont.widthOfTextAtSize(cellTxt, colFontSize);
          const tx = col.align === 'right' ? colX + w - textW - 4 : colX + 4;
          page.drawText(cellTxt, {
            x: tx,
            y: cursorY - 12.5,
            size: colFontSize,
            font: boldFont,
            color: rgb(0.06, 0.14, 0.3),
          });
        }
        colX += w;
      });
    }
  }

  // Page numbers & confidentiality footer
  const totalPages = pages.length;
  pages.forEach((p, idx) => {
    p.drawText(`EuroTech Services Kft. — Promo Codes Financial Audit Report`, {
      x: marginX,
      y: 20,
      size: 7.2,
      font,
      color: rgb(0.45, 0.5, 0.58),
    });
    const pageStr = `Page ${idx + 1} of ${totalPages}`;
    const pageStrW = font.widthOfTextAtSize(pageStr, 7.2);
    p.drawText(pageStr, {
      x: pageWidth - marginX - pageStrW,
      y: 20,
      size: 7.2,
      font,
      color: rgb(0.45, 0.5, 0.58),
    });
  });

  const pdfBytes = await pdfDoc.save();
  return Buffer.from(pdfBytes);
}

function renderJsonBuffer({ reportType, selectedColumns, rows, summary, meta }) {
  const payload = {
    exportedAt: meta.generatedAt,
    reportType,
    filters: {
      dateFrom: meta.dateFrom,
      dateTo: meta.dateTo,
      dateField: meta.dateField,
      promoCodeIds: meta.promoCodeIds,
      portals: meta.portals,
      statuses: meta.statuses,
      paymentMethods: meta.paymentMethods,
    },
    columns: selectedColumns.map((c) => ({ key: c.key, label: c.label })),
    summary,
    rows,
  };
  return Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
}

async function previewPromoExport(rawOptions = {}) {
  const opts = normalizeOptions(rawOptions);
  const { rows, summary } =
    opts.reportType === 'CODES_SUMMARY'
      ? await queryCodesSummaryDataset(opts)
      : await queryRedemptionsDataset(opts);

  return {
    reportType: opts.reportType,
    totalRows: rows.length,
    summary,
    columns: opts.selectedColumns.map((c) => ({
      key: c.key,
      label: c.label,
      group: c.group,
      align: c.align,
    })),
    previewRows: rows.slice(0, 5),
  };
}

async function generatePromoExportReport(rawOptions = {}, actorId = null) {
  const opts = normalizeOptions(rawOptions);
  const { rows, summary } =
    opts.reportType === 'CODES_SUMMARY'
      ? await queryCodesSummaryDataset(opts)
      : await queryRedemptionsDataset(opts);

  const generatedAt = formatDateTime(new Date());
  const stamp = new Date().toISOString().slice(0, 10);
  const baseName =
    opts.reportType === 'CODES_SUMMARY'
      ? `EuroTech_Promo_Summary_${stamp}`
      : `EuroTech_Promo_Redemptions_${stamp}`;

  const meta = {
    generatedAt,
    dateFrom: opts.dateFrom,
    dateTo: opts.dateTo,
    dateField: opts.dateField,
    promoCodeIds: opts.promoCodeIds,
    portals: opts.portals,
    statuses: opts.statuses,
    paymentMethods: opts.paymentMethods,
  };

  let buffer;
  let contentType;
  let fileName;

  if (opts.format === 'PDF') {
    buffer = await renderPdfBuffer({
      reportType: opts.reportType,
      selectedColumns: opts.selectedColumns,
      rows,
      summary,
      meta,
      includeSummaryRow: opts.includeSummaryRow,
    });
    contentType = 'application/pdf';
    fileName = `${baseName}.pdf`;
  } else if (opts.format === 'JSON') {
    buffer = renderJsonBuffer({
      reportType: opts.reportType,
      selectedColumns: opts.selectedColumns,
      rows,
      summary,
      meta,
    });
    contentType = 'application/json; charset=utf-8';
    fileName = `${baseName}.json`;
  } else {
    buffer = renderCsvBuffer({
      reportType: opts.reportType,
      selectedColumns: opts.selectedColumns,
      rows,
      summary,
      includeSummaryRow: opts.includeSummaryRow,
    });
    contentType = 'text/csv; charset=utf-8';
    fileName = `${baseName}.csv`;
  }

  try {
    await prisma.auditLog.create({
      data: {
        userId: actorId || null,
        action: 'PROMO_REPORT_EXPORTED',
        details: {
          reportType: opts.reportType,
          format: opts.format,
          dateFrom: opts.dateFrom,
          dateTo: opts.dateTo,
          promoCodeIds: opts.promoCodeIds,
          columns: opts.selectedColumns.map((c) => c.key),
          rowCount: rows.length,
        },
      },
    });
  } catch (auditErr) {
    console.warn('[PromoExport] Audit log failed:', auditErr?.message || auditErr);
  }

  return {
    buffer,
    contentType,
    fileName,
    rowCount: rows.length,
  };
}

module.exports = {
  REDEMPTION_COLUMNS,
  SUMMARY_COLUMNS,
  previewPromoExport,
  generatePromoExportReport,
};

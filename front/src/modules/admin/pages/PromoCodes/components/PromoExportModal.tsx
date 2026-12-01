import React, { useEffect, useMemo, useState } from 'react';
import {
  promoService,
  type PromoCodeItem,
  type PromoExportFormat,
  type PromoExportOptions,
  type PromoExportPreviewResponse,
  type PromoExportReportType,
  type PromoPortalType,
} from '@/shared/api/services/promo.service';
import { useToast } from '@/shared/context/ToastContext';

interface ColumnDef {
  key: string;
  label: string;
  group: string;
  pii?: boolean;
  defaultEnabled: boolean;
}

const REDEMPTION_COLUMN_DEFS: ColumnDef[] = [
  { key: 'promoCode', label: 'Promo Code', group: 'Promo Details', defaultEnabled: true },
  { key: 'campaignTitle', label: 'Campaign Title', group: 'Promo Details', defaultEnabled: false },
  { key: 'discountRule', label: 'Discount Rule', group: 'Promo Details', defaultEnabled: true },

  { key: 'userName', label: 'Used By (Full Name)', group: 'Customer / Identity (PII)', pii: true, defaultEnabled: true },
  { key: 'userEmail', label: 'Email Address', group: 'Customer / Identity (PII)', pii: true, defaultEnabled: true },
  { key: 'userPhone', label: 'Phone Number', group: 'Customer / Identity (PII)', pii: true, defaultEnabled: false },
  { key: 'companyName', label: 'Company / Agency', group: 'Customer / Identity (PII)', pii: true, defaultEnabled: false },
  { key: 'userRole', label: 'Account Role', group: 'Customer / Identity (PII)', pii: true, defaultEnabled: false },

  { key: 'portalType', label: 'Portal Channel', group: 'Order & Channel', defaultEnabled: true },
  { key: 'scope', label: 'Payment Scope', group: 'Order & Channel', defaultEnabled: false },
  { key: 'targetReference', label: 'Dossier / Batch / Invoice Ref', group: 'Order & Channel', defaultEnabled: true },
  { key: 'destinationCountry', label: 'Destination Country', group: 'Order & Channel', defaultEnabled: false },

  { key: 'paymentMethod', label: 'Payment Method', group: 'Financials & Payment', defaultEnabled: true },
  { key: 'originalAmountEur', label: 'Original Amount (EUR)', group: 'Financials & Payment', defaultEnabled: true },
  { key: 'eligibleAmountEur', label: 'Eligible Amount (EUR)', group: 'Financials & Payment', defaultEnabled: false },
  { key: 'discountAmountEur', label: 'Discount Granted (EUR)', group: 'Financials & Payment', defaultEnabled: true },
  { key: 'finalAmountEur', label: 'Net Paid (EUR)', group: 'Financials & Payment', defaultEnabled: true },

  { key: 'status', label: 'Redemption Status', group: 'Audit & Status', defaultEnabled: true },
  { key: 'reservedAt', label: 'Used / Reserved Timestamp', group: 'Audit & Status', defaultEnabled: true },
  { key: 'confirmedAt', label: 'Confirmed Timestamp', group: 'Audit & Status', defaultEnabled: false },
  { key: 'releaseReason', label: 'Release / Refund Reason', group: 'Audit & Status', defaultEnabled: false },
];

const SUMMARY_COLUMN_DEFS: ColumnDef[] = [
  { key: 'code', label: 'Promo Code', group: 'Promo Details', defaultEnabled: true },
  { key: 'title', label: 'Campaign Title', group: 'Promo Details', defaultEnabled: true },
  { key: 'status', label: 'Display Status', group: 'Promo Details', defaultEnabled: true },
  { key: 'discountRule', label: 'Discount Rule', group: 'Promo Details', defaultEnabled: true },
  { key: 'applyTarget', label: 'Apply Target', group: 'Promo Details', defaultEnabled: false },

  { key: 'allowedPortals', label: 'Allowed Portals', group: 'Eligibility & Scope', defaultEnabled: true },
  { key: 'applicableScope', label: 'Payment Scope', group: 'Eligibility & Scope', defaultEnabled: false },
  { key: 'country', label: 'Country Restriction', group: 'Eligibility & Scope', defaultEnabled: false },

  { key: 'usageQuota', label: 'Usage Quota', group: 'Usage & Financials', defaultEnabled: true },
  { key: 'redemptionsInRange', label: 'Confirmed Uses (In Range)', group: 'Usage & Financials', defaultEnabled: true },
  { key: 'uniqueUsersInRange', label: 'Unique Users (In Range)', group: 'Usage & Financials', defaultEnabled: true },
  { key: 'grossVolumeEur', label: 'Gross Volume (EUR)', group: 'Usage & Financials', defaultEnabled: true },
  { key: 'discountGrantedEur', label: 'Discounts Granted (EUR)', group: 'Usage & Financials', defaultEnabled: true },
  { key: 'netCollectedEur', label: 'Net Collected (EUR)', group: 'Usage & Financials', defaultEnabled: true },

  { key: 'validityWindow', label: 'Validity Dates', group: 'Audit Metadata', defaultEnabled: false },
  { key: 'createdBy', label: 'Created By Admin', group: 'Audit Metadata', pii: true, defaultEnabled: false },
  { key: 'createdAt', label: 'Created Timestamp', group: 'Audit Metadata', defaultEnabled: false },
];

const PORTAL_FILTER_OPTIONS: Array<{ value: PromoPortalType; label: string }> = [
  { value: 'INDIVIDUAL', label: 'Individual' },
  { value: 'GROUP_AGENT', label: 'Tour Operator' },
  { value: 'CORPORATE', label: 'Corporate' },
];

const REDEMPTION_STATUS_OPTIONS = [
  { value: 'APPLIED', label: 'Applied (Confirmed)' },
  { value: 'RESERVED', label: 'Reserved (Pending)' },
  { value: 'RELEASED', label: 'Released' },
  { value: 'REFUNDED', label: 'Refunded' },
];

const SUMMARY_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'SCHEDULED', label: 'Scheduled' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'EXHAUSTED', label: 'Exhausted' },
  { value: 'ARCHIVED', label: 'Archived' },
];

const PAYMENT_METHOD_OPTIONS = [
  { value: 'WALLET', label: 'Wallet' },
  { value: 'CARD', label: 'Card' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
  { value: 'FREE_PROMO', label: '100% Promo (Free)' },
];

type DatePreset = 'ALL' | '7D' | '30D' | '90D' | 'THIS_MONTH' | 'LAST_MONTH' | 'THIS_YEAR' | 'CUSTOM';

function toDateInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function resolveDatePreset(preset: DatePreset): { from: string; to: string } {
  const now = new Date();
  if (preset === 'ALL') return { from: '', to: '' };
  if (preset === '7D') {
    const start = new Date(now);
    start.setDate(start.getDate() - 6);
    return { from: toDateInput(start), to: toDateInput(now) };
  }
  if (preset === '30D') {
    const start = new Date(now);
    start.setDate(start.getDate() - 29);
    return { from: toDateInput(start), to: toDateInput(now) };
  }
  if (preset === '90D') {
    const start = new Date(now);
    start.setDate(start.getDate() - 89);
    return { from: toDateInput(start), to: toDateInput(now) };
  }
  if (preset === 'THIS_MONTH') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { from: toDateInput(start), to: toDateInput(now) };
  }
  if (preset === 'LAST_MONTH') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { from: toDateInput(start), to: toDateInput(end) };
  }
  if (preset === 'THIS_YEAR') {
    const start = new Date(now.getFullYear(), 0, 1);
    return { from: toDateInput(start), to: toDateInput(now) };
  }
  return { from: '', to: '' };
}

interface PromoExportModalProps {
  isOpen: boolean;
  promoCodes: PromoCodeItem[];
  initialPromoId?: string | null;
  onClose: () => void;
}

export default function PromoExportModal({
  isOpen,
  promoCodes,
  initialPromoId = null,
  onClose,
}: PromoExportModalProps) {
  const { showSuccess, showError } = useToast();

  const [reportType, setReportType] = useState<PromoExportReportType>('REDEMPTIONS');
  const [format, setFormat] = useState<PromoExportFormat>('CSV');
  const [datePreset, setDatePreset] = useState<DatePreset>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [dateField, setDateField] = useState<'reservedAt' | 'confirmedAt'>('reservedAt');

  const [selectedPromoIds, setSelectedPromoIds] = useState<string[]>([]);
  const [promoSearch, setPromoSearch] = useState('');
  const [selectedPortals, setSelectedPortals] = useState<PromoPortalType[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [selectedPaymentMethods, setSelectedPaymentMethods] = useState<string[]>([]);

  const [redemptionColumns, setRedemptionColumns] = useState<string[]>(() =>
    REDEMPTION_COLUMN_DEFS.filter((c) => c.defaultEnabled).map((c) => c.key)
  );
  const [summaryColumns, setSummaryColumns] = useState<string[]>(() =>
    SUMMARY_COLUMN_DEFS.filter((c) => c.defaultEnabled).map((c) => c.key)
  );
  const [includeSummaryRow, setIncludeSummaryRow] = useState(true);

  const [preview, setPreview] = useState<PromoExportPreviewResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  // Sync initial promo preselection when modal opens
  useEffect(() => {
    if (!isOpen) return;
    if (initialPromoId) {
      setSelectedPromoIds([initialPromoId]);
      setReportType('REDEMPTIONS');
    } else {
      setSelectedPromoIds([]);
    }
  }, [isOpen, initialPromoId]);

  const activeCatalog = reportType === 'CODES_SUMMARY' ? SUMMARY_COLUMN_DEFS : REDEMPTION_COLUMN_DEFS;
  const activeColumns = reportType === 'CODES_SUMMARY' ? summaryColumns : redemptionColumns;
  const setActiveColumns = reportType === 'CODES_SUMMARY' ? setSummaryColumns : setRedemptionColumns;

  const groupedCatalog = useMemo(() => {
    const map: Record<string, ColumnDef[]> = {};
    for (const col of activeCatalog) {
      if (!map[col.group]) map[col.group] = [];
      map[col.group].push(col);
    }
    return Object.entries(map);
  }, [activeCatalog]);

  const filteredPromoList = useMemo(() => {
    const q = promoSearch.trim().toLowerCase();
    if (!q) return promoCodes;
    return promoCodes.filter(
      (p) =>
        p.code.toLowerCase().includes(q) ||
        String(p.title || '').toLowerCase().includes(q)
    );
  }, [promoCodes, promoSearch]);

  const exportPayload: PromoExportOptions = useMemo(
    () => ({
      reportType,
      format,
      dateFrom: dateFrom || null,
      dateTo: dateTo || null,
      dateField,
      promoCodeIds: selectedPromoIds,
      portals: selectedPortals,
      statuses: selectedStatuses,
      paymentMethods: reportType === 'REDEMPTIONS' ? selectedPaymentMethods : [],
      columns: activeColumns,
      includeSummaryRow,
    }),
    [
      reportType,
      format,
      dateFrom,
      dateTo,
      dateField,
      selectedPromoIds,
      selectedPortals,
      selectedStatuses,
      selectedPaymentMethods,
      activeColumns,
      includeSummaryRow,
    ]
  );

  // Live debounced preview whenever filters or toggled columns change
  useEffect(() => {
    if (!isOpen) return;
    if (activeColumns.length === 0) {
      setPreview(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoadingPreview(true);
      try {
        const res = await promoService.previewExport(exportPayload);
        if (!cancelled) {
          setPreview(res);
        }
      } catch (err) {
        if (!cancelled) {
          setPreview(null);
        }
      } finally {
        if (!cancelled) {
          setLoadingPreview(false);
        }
      }
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, exportPayload, activeColumns.length]);

  if (!isOpen) return null;

  const handleDatePresetClick = (preset: DatePreset) => {
    setDatePreset(preset);
    if (preset !== 'CUSTOM') {
      const { from, to } = resolveDatePreset(preset);
      setDateFrom(from);
      setDateTo(to);
    }
  };

  const handleSwitchReportType = (nextType: PromoExportReportType) => {
    setReportType(nextType);
    setSelectedStatuses([]);
  };

  const toggleColumn = (key: string) => {
    setActiveColumns((prev) => {
      if (prev.includes(key)) {
        return prev.filter((k) => k !== key);
      }
      // Preserve clean catalog order when re-enabling
      const nextSet = new Set([...prev, key]);
      return activeCatalog.filter((c) => nextSet.has(c.key)).map((c) => c.key);
    });
  };

  const applyColumnPreset = (preset: 'DEFAULT' | 'ALL' | 'FINANCE_NO_PII' | 'MARKETING' | 'CLEAR') => {
    if (preset === 'CLEAR') {
      setActiveColumns([]);
      return;
    }
    if (preset === 'ALL') {
      setActiveColumns(activeCatalog.map((c) => c.key));
      return;
    }
    if (preset === 'DEFAULT') {
      setActiveColumns(activeCatalog.filter((c) => c.defaultEnabled).map((c) => c.key));
      return;
    }
    if (preset === 'FINANCE_NO_PII') {
      if (reportType === 'CODES_SUMMARY') {
        setActiveColumns([
          'code',
          'title',
          'status',
          'discountRule',
          'redemptionsInRange',
          'grossVolumeEur',
          'discountGrantedEur',
          'netCollectedEur',
        ]);
      } else {
        setActiveColumns([
          'promoCode',
          'discountRule',
          'portalType',
          'targetReference',
          'paymentMethod',
          'originalAmountEur',
          'discountAmountEur',
          'finalAmountEur',
          'status',
          'reservedAt',
        ]);
      }
      return;
    }
    if (preset === 'MARKETING') {
      if (reportType === 'CODES_SUMMARY') {
        setActiveColumns([
          'code',
          'title',
          'status',
          'discountRule',
          'allowedPortals',
          'country',
          'usageQuota',
          'redemptionsInRange',
          'uniqueUsersInRange',
          'discountGrantedEur',
        ]);
      } else {
        setActiveColumns([
          'promoCode',
          'campaignTitle',
          'discountRule',
          'portalType',
          'destinationCountry',
          'discountAmountEur',
          'status',
          'reservedAt',
        ]);
      }
    }
  };

  const toggleInArray = <T extends string>(
    setter: React.Dispatch<React.SetStateAction<T[]>>,
    val: T
  ) => {
    setter((prev) => (prev.includes(val) ? prev.filter((x) => x !== val) : [...prev, val]));
  };

  const handleDownload = async () => {
    if (activeColumns.length === 0) {
      showError('Please enable at least one data column to export.');
      return;
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      showError('Start date cannot be later than end date.');
      return;
    }

    setIsExporting(true);
    try {
      const { fileName, rowCount } = await promoService.downloadExport(exportPayload);
      showSuccess(`Exported ${fileName} (${rowCount} ${rowCount === 1 ? 'record' : 'records'}).`);
      onClose();
    } catch (err: any) {
      showError(err?.message || 'Failed to export promo report.');
    } finally {
      setIsExporting(false);
    }
  };

  const statusOptions = reportType === 'CODES_SUMMARY' ? SUMMARY_STATUS_OPTIONS : REDEMPTION_STATUS_OPTIONS;

  return (
    <div className="promo-modal-overlay" onClick={onClose}>
      <div className="promo-modal-dialog export-wide" onClick={(e) => e.stopPropagation()}>
        <div className="promo-modal-header">
          <div>
            <h2>Export Promo Codes Report</h2>
            <p>
              Customize date range, filters, and toggle individual data columns (including customer identity, email, and payment method) before exporting.
            </p>
          </div>
          <button type="button" className="promo-modal-close" onClick={onClose}>
            &times;
          </button>
        </div>

        <div className="promo-export-body">
          {/* 1. REPORT TYPE & FORMAT */}
          <div className="export-top-grid">
            <div className="export-panel-box">
              <span className="export-section-label">1. Report Scope</span>
              <div className="export-segmented-control">
                <button
                  type="button"
                  className={reportType === 'REDEMPTIONS' ? 'active' : ''}
                  onClick={() => handleSwitchReportType('REDEMPTIONS')}
                >
                  Redemptions Ledger (Per Usage)
                </button>
                <button
                  type="button"
                  className={reportType === 'CODES_SUMMARY' ? 'active' : ''}
                  onClick={() => handleSwitchReportType('CODES_SUMMARY')}
                >
                  Promo Codes Summary
                </button>
              </div>
            </div>

            <div className="export-panel-box">
              <span className="export-section-label">2. File Format</span>
              <div className="export-format-pills">
                <button
                  type="button"
                  className={`export-format-btn ${format === 'CSV' ? 'active' : ''}`}
                  onClick={() => setFormat('CSV')}
                >
                  <strong>Excel / CSV</strong>
                  <span>.csv (UTF-8)</span>
                </button>
                <button
                  type="button"
                  className={`export-format-btn ${format === 'PDF' ? 'active' : ''}`}
                  onClick={() => setFormat('PDF')}
                >
                  <strong>Executive PDF</strong>
                  <span>.pdf (Landscape)</span>
                </button>
                <button
                  type="button"
                  className={`export-format-btn ${format === 'JSON' ? 'active' : ''}`}
                  onClick={() => setFormat('JSON')}
                >
                  <strong>Audit JSON</strong>
                  <span>.json (API)</span>
                </button>
              </div>
            </div>
          </div>

          {/* 2. DATE RANGE & FILTERS */}
          <div className="export-panel-box">
            <div className="export-section-head">
              <span className="export-section-label">3. Date Range &amp; Data Filters</span>
              {reportType === 'REDEMPTIONS' && (
                <div className="export-date-field-select">
                  <label htmlFor="export-date-field">Filter date by:</label>
                  <select
                    id="export-date-field"
                    value={dateField}
                    onChange={(e) => setDateField(e.target.value as 'reservedAt' | 'confirmedAt')}
                  >
                    <option value="reservedAt">Usage / Reserved Date</option>
                    <option value="confirmedAt">Confirmation Date</option>
                  </select>
                </div>
              )}
            </div>

            <div className="export-date-presets">
              {(
                [
                  ['ALL', 'All Time'],
                  ['7D', 'Last 7 Days'],
                  ['30D', 'Last 30 Days'],
                  ['90D', 'Last 90 Days'],
                  ['THIS_MONTH', 'This Month'],
                  ['LAST_MONTH', 'Last Month'],
                  ['THIS_YEAR', 'This Year'],
                ] as Array<[DatePreset, string]>
              ).map(([presetKey, label]) => (
                <button
                  key={presetKey}
                  type="button"
                  className={`export-preset-pill ${datePreset === presetKey ? 'active' : ''}`}
                  onClick={() => handleDatePresetClick(presetKey)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="export-filters-grid">
              <div className="promo-field">
                <label>From Date</label>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    setDatePreset('CUSTOM');
                  }}
                />
              </div>

              <div className="promo-field">
                <label>To Date</label>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    setDatePreset('CUSTOM');
                  }}
                />
              </div>

              <div className="promo-field">
                <label>Portals (Empty = All)</label>
                <div className="export-mini-checks">
                  {PORTAL_FILTER_OPTIONS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      className={`export-filter-chip ${selectedPortals.includes(p.value) ? 'selected' : ''}`}
                      onClick={() => toggleInArray(setSelectedPortals, p.value)}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="promo-field">
                <label>Statuses (Empty = All)</label>
                <div className="export-mini-checks">
                  {statusOptions.map((st) => (
                    <button
                      key={st.value}
                      type="button"
                      className={`export-filter-chip ${selectedStatuses.includes(st.value) ? 'selected' : ''}`}
                      onClick={() => toggleInArray(setSelectedStatuses, st.value)}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              {reportType === 'REDEMPTIONS' && (
                <div className="promo-field full-span">
                  <label>Payment Methods (Empty = All)</label>
                  <div className="export-mini-checks">
                    {PAYMENT_METHOD_OPTIONS.map((pm) => (
                      <button
                        key={pm.value}
                        type="button"
                        className={`export-filter-chip ${selectedPaymentMethods.includes(pm.value) ? 'selected' : ''}`}
                        onClick={() => toggleInArray(setSelectedPaymentMethods, pm.value)}
                      >
                        {pm.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {promoCodes.length > 0 && (
                <div className="promo-field full-span">
                  <div className="export-promo-select-head">
                    <label>
                      Promo Codes ({selectedPromoIds.length === 0 ? 'All Codes' : `${selectedPromoIds.length} selected`})
                    </label>
                    <div className="export-promo-select-tools">
                      {promoCodes.length > 6 && (
                        <input
                          type="text"
                          className="export-inline-search"
                          placeholder="Filter codes..."
                          value={promoSearch}
                          onChange={(e) => setPromoSearch(e.target.value)}
                        />
                      )}
                      {selectedPromoIds.length > 0 && (
                        <button
                          type="button"
                          className="export-link-btn"
                          onClick={() => setSelectedPromoIds([])}
                        >
                          Clear Selection (Use All)
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="export-promo-chips-scroll">
                    {filteredPromoList.map((p) => {
                      const isSel = selectedPromoIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`export-filter-chip code-chip ${isSel ? 'selected' : ''}`}
                          onClick={() => toggleInArray(setSelectedPromoIds, p.id)}
                        >
                          <code>{p.code}</code>
                          {p.title && <span className="chip-sub-title">{p.title}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 3. GRANULAR FIELD VISIBILITY TOGGLES */}
          <div className="export-panel-box">
            <div className="export-section-head">
              <div>
                <span className="export-section-label">
                  4. Included Data Columns ({activeColumns.length} / {activeCatalog.length} enabled)
                </span>
                <p className="export-section-hint">
                  Turn off any field to exclude it completely from the exported file (enforced server-side for privacy).
                </p>
              </div>
              <div className="export-column-presets">
                <button type="button" className="export-preset-sm" onClick={() => applyColumnPreset('DEFAULT')}>
                  Default
                </button>
                <button type="button" className="export-preset-sm" onClick={() => applyColumnPreset('FINANCE_NO_PII')}>
                  Finance (No PII)
                </button>
                <button type="button" className="export-preset-sm" onClick={() => applyColumnPreset('MARKETING')}>
                  Marketing
                </button>
                <button type="button" className="export-preset-sm" onClick={() => applyColumnPreset('ALL')}>
                  Select All
                </button>
                <button type="button" className="export-preset-sm danger" onClick={() => applyColumnPreset('CLEAR')}>
                  Clear All
                </button>
              </div>
            </div>

            <div className="export-columns-groups-grid">
              {groupedCatalog.map(([groupName, cols]) => (
                <div key={groupName} className="export-col-group-card">
                  <h5>{groupName}</h5>
                  <div className="export-col-toggles-list">
                    {cols.map((col) => {
                      const checked = activeColumns.includes(col.key);
                      return (
                        <label
                          key={col.key}
                          className={`export-col-toggle ${checked ? 'is-on' : 'is-off'}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleColumn(col.key)}
                          />
                          <span className="export-toggle-track" aria-hidden="true">
                            <span className="export-toggle-thumb" />
                          </span>
                          <span className="export-col-label-text">
                            {col.label}
                            {col.pii && <span className="pii-badge">PII</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="export-extra-options">
              <label className="promo-checkbox-label">
                <input
                  type="checkbox"
                  checked={includeSummaryRow}
                  onChange={(e) => setIncludeSummaryRow(e.target.checked)}
                />
                <span>Include executive totals summary row / KPI block in CSV and PDF export</span>
              </label>
            </div>
          </div>

          {/* 4. LIVE PREVIEW */}
          <div className="export-panel-box preview-box">
            <div className="export-section-head">
              <span className="export-section-label">5. Live Export Preview</span>
              {loadingPreview ? (
                <span className="export-preview-status">Refreshing preview...</span>
              ) : preview ? (
                <div className="export-preview-kpis">
                  <span className="preview-kpi-pill">
                    Records: <strong>{preview.totalRows}</strong>
                  </span>
                  <span className="preview-kpi-pill">
                    Gross: <strong>€{Number(preview.summary.grossVolumeEur || 0).toFixed(2)}</strong>
                  </span>
                  <span className="preview-kpi-pill discount">
                    Discounts: <strong>-€{Number(preview.summary.totalDiscountEur || 0).toFixed(2)}</strong>
                  </span>
                  <span className="preview-kpi-pill net">
                    Net: <strong>€{Number(preview.summary.netCollectedEur || 0).toFixed(2)}</strong>
                  </span>
                </div>
              ) : null}
            </div>

            {activeColumns.length === 0 ? (
              <div className="export-preview-empty">
                Enable at least one column above to preview and export the report.
              </div>
            ) : !preview || preview.previewRows.length === 0 ? (
              <div className="export-preview-empty">
                {loadingPreview
                  ? 'Calculating matching records...'
                  : 'No records match the currently selected filters and date range.'}
              </div>
            ) : (
              <>
                <div className="export-preview-table-wrap">
                  <table className="export-preview-table">
                    <thead>
                      <tr>
                        {preview.columns.map((c) => (
                          <th key={c.key} style={{ textAlign: c.align }}>
                            {c.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.previewRows.map((row, rIdx) => (
                        <tr key={rIdx}>
                          {preview.columns.map((c) => (
                            <td key={c.key} style={{ textAlign: c.align }}>
                              {row[c.key] || '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {preview.totalRows > preview.previewRows.length && (
                  <div className="export-preview-footnote">
                    Showing first {preview.previewRows.length} of {preview.totalRows} matching records. The downloaded file will contain all {preview.totalRows} records.
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <div className="promo-modal-footer export-footer">
          <span className="export-footer-meta">
            {activeColumns.length} {activeColumns.length === 1 ? 'column' : 'columns'} · Format: <strong>{format}</strong>
          </span>
          <div className="export-footer-btns">
            <button type="button" className="promo-btn-secondary" onClick={onClose} disabled={isExporting}>
              Cancel
            </button>
            <button
              type="button"
              className="promo-btn-primary"
              onClick={handleDownload}
              disabled={isExporting || activeColumns.length === 0}
            >
              {isExporting ? 'Generating Report...' : `Download ${format} Report`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

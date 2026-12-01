import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/shared/context/AuthContext';
import { corporateService } from '@/shared/api/services/corporate.service';
import type { DashboardRange, DossierStatusType, TimeSeriesPoint } from '@/shared/types/admin.types';
import type { CorporateBatchStageFilter, CorporateDashboardAnalytics } from '@/shared/types/corporate.types';
import {
  TrendAreaChart,
  DonutChart,
  HorizontalBarChart,
  PipelineFunnelChart,
  SlotCapacityChart,
  type DonutSegment,
  type DestinationMetricMode,
} from '@/shared/components/AnalyticsCharts';
import './CorporateDashboard.css';

const RANGE_OPTIONS: Array<{ value: DashboardRange; label: string }> = [
  { value: '7D', label: '7 Days' },
  { value: '30D', label: '30 Days' },
  { value: '90D', label: '90 Days' },
  { value: '12M', label: '12 Months' },
  { value: 'ALL', label: 'All Time' },
];

const BATCH_STAGE_OPTIONS: Array<{ value: CorporateBatchStageFilter; label: string }> = [
  { value: 'ALL', label: 'All Batches' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'PROCESSING', label: 'Processing' },
  { value: 'COMPLETED', label: 'Completed' },
];

const PACKAGE_COLORS: Record<string, string> = {
  standard: '#2563EB',
  premium: '#7C3AED',
  vip: '#059669',
};

const PAYMENT_COLORS: Record<string, string> = {
  WALLET: '#2563EB',
  STRIPE: '#0F1E36',
  BANK_TRANSFER: '#7C3AED',
  LOCAL_BANK: '#0EA5E9',
  PROMO_FULL_COVERAGE: '#059669',
};

type CorporateTrendMode = 'spend' | 'employees' | 'dual';

function formatCurrencyEur(val: number, decimals = 2): string {
  return `€${Number(val || 0).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function escapeCsvCell(v: unknown): string {
  const s = String(v ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export default function CorporateDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [range, setRange] = useState<DashboardRange>('30D');
  const [batchStatus, setBatchStatus] = useState<CorporateBatchStageFilter>('ALL');
  const [trendMode, setTrendMode] = useState<CorporateTrendMode>('dual');
  const [pkgMetric, setPkgMetric] = useState<'employees' | 'spend'>('employees');
  const [destMetric, setDestMetric] = useState<DestinationMetricMode>('dossiers');

  const [analytics, setAnalytics] = useState<CorporateDashboardAnalytics | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAnalytics = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setErrorMsg(null);

      try {
        const res = await corporateService.getAnalytics({ range, batchStatus });
        const payload = res.data?.analytics || (res as any).analytics || null;
        if (payload) {
          setAnalytics(payload);
        } else {
          setErrorMsg('Unable to parse corporate analytics payload.');
        }
      } catch (err: any) {
        console.error('Corporate analytics load error:', err);
        setErrorMsg(err?.message || 'Failed to load company mobility analytics.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [range, batchStatus]
  );

  useEffect(() => {
    loadAnalytics(false);
  }, [loadAnalytics]);

  const navigateToBatches = (params?: Record<string, string>) => {
    const sp = new URLSearchParams(params || {});
    const qs = sp.toString();
    navigate(`/corporate/batches${qs ? `?${qs}` : ''}`);
  };

  // Map corporate time-series into shared TrendAreaChart contract
  const trendChartData: TimeSeriesPoint[] = useMemo(() => {
    if (!analytics?.timeSeries) return [];
    return analytics.timeSeries.map((pt) => ({
      key: pt.key,
      label: pt.label,
      applications: pt.employees,
      applicants: pt.employees,
      approved: pt.approved,
      revenueEur: pt.spendEur,
      revenueAzn: pt.spendAzn,
    }));
  }, [analytics?.timeSeries]);

  const packageDonutSegments: DonutSegment[] = useMemo(() => {
    if (!analytics?.packageBreakdown) return [];
    const fallbackPalette = ['#2563EB', '#7C3AED', '#059669', '#D97706', '#0EA5E9'];
    return analytics.packageBreakdown.map((row, idx) => ({
      id: row.packageId,
      label: row.label,
      value: pkgMetric === 'spend' ? row.spendEur : row.employees,
      secondaryText:
        pkgMetric === 'spend'
          ? `${row.batches} batch • ${row.employees} emp`
          : `${row.batches} batch • ${formatCurrencyEur(row.spendEur, 0)}`,
      color: PACKAGE_COLORS[row.packageId] || fallbackPalette[idx % fallbackPalette.length],
      sharePct: pkgMetric === 'spend' ? row.spendSharePct : row.sharePct,
    }));
  }, [analytics?.packageBreakdown, pkgMetric]);

  const paymentDonutSegments: DonutSegment[] = useMemo(() => {
    if (!analytics?.paymentMethods) return [];
    return analytics.paymentMethods.map((row) => ({
      id: row.provider,
      label: row.label,
      value: row.amountEur,
      secondaryText: `${row.count} tx`,
      color: PAYMENT_COLORS[row.provider] || '#475569',
      sharePct: row.sharePct,
    }));
  }, [analytics?.paymentMethods]);

  const handleExportCsv = () => {
    if (!analytics) return;
    const lines: string[] = [];
    const pushRow = (cells: unknown[]) => lines.push(cells.map(escapeCsvCell).join(','));

    pushRow(['EuroTech Corporate Mobility Executive Analytics Report']);
    pushRow(['Company', analytics.meta.companyName]);
    pushRow(['Timeframe', analytics.meta.range, 'Batch Stage', analytics.meta.batchStatus]);
    pushRow(['FX Rate', `1 EUR = ${analytics.meta.eurToAznRate} AZN`, 'Generated At', analytics.meta.generatedAt]);
    pushRow([]);

    pushRow(['EXECUTIVE KPI SUMMARY']);
    pushRow(['Metric', 'Value', 'Comparison / Detail']);
    pushRow([
      'Employee Batches (In Range)',
      analytics.kpis.totalBatches,
      `Delta: ${analytics.kpis.totalBatchesDeltaPct}% | Active: ${analytics.kpis.activeBatchesCount}`,
    ]);
    pushRow([
      'Employees in Batches (In Range)',
      analytics.kpis.totalEmployeesInBatches,
      `Delta: ${analytics.kpis.totalEmployeesDeltaPct}% | Directory: ${analytics.kpis.totalDirectoryEmployees}`,
    ]);
    pushRow([
      'Visa Approval Rate (%)',
      `${analytics.kpis.approvalRatePct}%`,
      `Approved: ${analytics.kpis.approvedCount} | Rejected: ${analytics.kpis.rejectedCount} | Active Visas: ${analytics.kpis.activeVisasCount}`,
    ]);
    pushRow([
      'Net Mobility Spend (EUR)',
      analytics.kpis.netSpendEur.toFixed(2),
      `${analytics.kpis.netSpendAzn.toFixed(2)} AZN | Delta: ${analytics.kpis.netSpendDeltaPct}%`,
    ]);
    pushRow([
      'Company Wallet Balance (EUR)',
      analytics.kpis.walletBalanceEur.toFixed(2),
      `Pending Invoices: ${analytics.kpis.pendingInvoicesCount} (EUR ${analytics.kpis.pendingInvoicesEur.toFixed(2)})`,
    ]);
    pushRow([
      'Passport Compliance (%)',
      `${analytics.kpis.passportCompliancePct}%`,
      `Expired: ${analytics.kpis.passportExpiredCount} | Critical: ${analytics.kpis.passportCriticalCount} | Warning: ${analytics.kpis.passportWarningCount}`,
    ]);
    pushRow([]);

    pushRow(['TIME SERIES BREAKDOWN']);
    pushRow(['Bucket', 'Label', 'Batches', 'Employees', 'Approved', 'Spend (EUR)', 'Spend (AZN)']);
    for (const pt of analytics.timeSeries) {
      pushRow([
        pt.key,
        pt.label,
        pt.batches,
        pt.employees,
        pt.approved,
        pt.spendEur.toFixed(2),
        pt.spendAzn.toFixed(2),
      ]);
    }
    pushRow([]);

    pushRow(['TOP BUSINESS DESTINATIONS']);
    pushRow(['Code', 'Country', 'Batches', 'Employees', 'Spend (EUR)', 'Approval Rate (%)']);
    for (const d of analytics.topDestinations) {
      pushRow([d.code, d.name, d.dossiers, d.applicants, d.revenueEur.toFixed(2), `${d.approvalRatePct}%`]);
    }
    pushRow([]);

    pushRow(['CONSULAR PIPELINE']);
    pushRow(['Status', 'Period Count', 'Share (%)', 'Live Total']);
    for (const st of analytics.statusPipeline) {
      pushRow([st.label, st.count, `${st.sharePct}%`, st.liveTotal]);
    }
    pushRow([]);

    if (analytics.departments.length > 0) {
      pushRow(['DEPARTMENT COST CENTERS']);
      pushRow(['Department', 'Employees', 'Annual Budget (EUR)', 'Spent (EUR)', 'Remaining (EUR)', 'Used (%)']);
      for (const dep of analytics.departments) {
        pushRow([
          dep.name,
          dep.employeeCount,
          dep.annualBudget.toFixed(2),
          dep.spentBudget.toFixed(2),
          dep.remainingBudget.toFixed(2),
          `${dep.percentUsed}%`,
        ]);
      }
    }

    const csvBlob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(csvBlob);
    const a = document.createElement('a');
    a.href = url;
    const safeCompany = analytics.meta.companyName.replace(/[^a-zA-Z0-9_-]/g, '_');
    a.download = `EuroTech_Corporate_Analytics_${safeCompany}_${analytics.meta.range}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const renderDeltaPill = (deltaPct: number) => {
    if (range === 'ALL') return null;
    const isPos = deltaPct > 0;
    const isNeg = deltaPct < 0;
    return (
      <span className={`delta-pill ${isPos ? 'delta-up' : isNeg ? 'delta-down' : 'delta-flat'}`}>
        {isPos ? '+' : ''}
        {deltaPct.toFixed(1)}%
      </span>
    );
  };

  const getDossierBadgeClass = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return 'badge-approved';
      case 'REJECTED':
        return 'badge-rejected';
      case 'UNDER_REVIEW':
        return 'badge-review';
      case 'NEEDS_CORRECTION':
        return 'badge-warning';
      case 'SUBMITTED_TO_CONSULATE':
        return 'badge-consulate';
      default:
        return 'badge-received';
    }
  };

  const getPaymentBadgeClass = (status: string) => {
    switch (status) {
      case 'PAID':
        return 'pay-badge-paid';
      case 'REFUNDED':
        return 'pay-badge-refunded';
      default:
        return 'pay-badge-pending';
    }
  };

  const kpis = analytics?.kpis;
  const triage = analytics?.triage;
  const treasury = analytics?.treasury;
  const appointments = analytics?.appointments;
  const passportRadar = analytics?.passportRadar;
  const departments = analytics?.departments || [];
  const promoImpact = analytics?.promoImpact;
  const recentBatches = analytics?.recentBatches || [];
  const recentActivities = analytics?.recentActivities || [];

  const companyDisplayName = analytics?.meta.companyName || user?.companyName || user?.fullName || 'Corporate Mobility';
  const lastUpdatedStr = analytics?.meta.generatedAt
    ? new Date(analytics.meta.generatedAt).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
    : '—';

  const granularityLabel =
    analytics?.meta.granularity === 'DAY'
      ? 'Daily breakdown'
      : analytics?.meta.granularity === 'WEEK'
        ? 'Weekly cohorts'
        : 'Monthly totals';

  const trendChartMappedMode =
    trendMode === 'employees' ? 'applications' : trendMode === 'dual' ? 'dual' : 'revenue';

  const radarTotal = Math.max(1, passportRadar?.total || 0);
  const passportUrgentCount = (kpis?.passportExpiredCount || 0) + (kpis?.passportCriticalCount || 0);

  return (
    <div className="corp-exec-dashboard">
      {/* --- 1. TOP EXECUTIVE HEADER & CONTROLS --- */}
      <div className="corp-dash-header">
        <div>
          <div className="corp-title-row">
            <h1 className="corp-dash-title">{companyDisplayName} — Analytics</h1>
            {analytics && (
              <span className="corp-company-chip">
                {analytics.meta.totalDirectoryEmployees} Directory Staff &bull; {analytics.meta.activeVisasCount} Active Visas
              </span>
            )}
          </div>
          <p className="corp-dash-subtitle">
            Company-scoped corporate mobility throughput, consular approval metrics, proforma settlement, and passport compliance.
            <span className="dash-sync-meta">Updated {lastUpdatedStr}</span>
          </p>
        </div>

        <div className="corp-header-actions">
          <button
            type="button"
            className="btn-refresh"
            onClick={() => loadAnalytics(true)}
            disabled={refreshing}
            title="Refresh live corporate analytics"
          >
            <svg
              className={refreshing ? 'spin-icon' : ''}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="23 4 23 10 17 10" />
              <polyline points="1 20 1 14 7 14" />
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
            </svg>
            Refresh
          </button>

          <button
            type="button"
            className="btn-export-csv"
            onClick={handleExportCsv}
            disabled={!analytics || loading}
            title="Download corporate mobility analytics CSV report"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Export CSV
          </button>

          <button
            type="button"
            className="btn-action-primary"
            onClick={() => navigate('/corporate/create-batch')}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            New Employee Batch
          </button>
        </div>
      </div>

      {/* --- FILTER TOOLBAR (TIME RANGE + BATCH STAGE) --- */}
      <div className="corp-filter-toolbar">
        <div className="toolbar-group">
          <span className="toolbar-label">Timeframe</span>
          <div className="segmented-control" role="tablist" aria-label="Analytics Timeframe">
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={range === opt.value}
                className={`seg-btn ${range === opt.value ? 'active' : ''}`}
                onClick={() => setRange(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="toolbar-group">
          <span className="toolbar-label">Batch Stage</span>
          <div className="segmented-control" role="tablist" aria-label="Batch Stage Filter">
            {BATCH_STAGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={batchStatus === opt.value}
                className={`seg-btn ${batchStatus === opt.value ? 'active' : ''}`}
                onClick={() => setBatchStatus(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {analytics && (
          <div className="toolbar-rate-chip" title="Live EUR to AZN exchange rate from System Settings">
            FX Rate: <strong>1 EUR = {analytics.meta.eurToAznRate.toFixed(2)} AZN</strong>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="dash-error-banner">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => loadAnalytics(true)}>Retry</button>
        </div>
      )}

      {/* --- 2. 6 EXECUTIVE KPI CARDS (STRICTLY COMPANY-SCOPED) --- */}
      <div className="corp-kpi-grid">
        {/* KPI 1: Employees in Batches */}
        <div className="corp-stat-card-exec" onClick={() => navigateToBatches()}>
          <div className="stat-card-header">
            <span className="stat-title">Employees in Batches ({range})</span>
            <div className="stat-icon icon-blue">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
            </div>
          </div>
          <div className="stat-value-row">
            <span className="stat-value">{loading ? '—' : kpis?.totalEmployeesInBatches ?? 0}</span>
            {!loading && kpis && renderDeltaPill(kpis.totalEmployeesDeltaPct)}
          </div>
          <div className="stat-meta text-slate">
            <strong>{kpis?.totalBatches ?? 0}</strong> batches in period &bull;{' '}
            <strong>{kpis?.activeBatchesCount ?? 0}</strong> active &bull;{' '}
            <strong>{kpis?.totalDirectoryEmployees ?? 0}</strong> directory
          </div>
        </div>

        {/* KPI 2: In Consular Workflow & Action Needed */}
        <div
          className={`corp-stat-card-exec ${(kpis?.actionRequiredDocsCount || 0) > 0 || (kpis?.needsCorrectionCount || 0) > 0 ? 'card-urgent' : ''}`}
          onClick={() => navigateToBatches()}
        >
          <div className="stat-card-header">
            <span className="stat-title">In Consular Workflow</span>
            <div className="stat-icon icon-amber">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
            </div>
          </div>
          <div className="stat-value-row">
            <span className="stat-value">{loading ? '—' : kpis?.inProgressDossiersCount ?? 0}</span>
            {!loading && kpis && (
              <span className="kpi-sub-pill pill-amber">
                {kpis.underReviewCount} review &bull; {kpis.needsCorrectionCount} corr.
              </span>
            )}
          </div>
          <div className="stat-meta text-amber">
            <strong>{kpis?.pendingDocumentsCount ?? 0}</strong> docs pending &bull;{' '}
            <strong>{kpis?.actionRequiredDocsCount ?? 0}</strong> needing fix
          </div>
        </div>

        {/* KPI 3: Visa Approval Rate & Active Visas */}
        <div className="corp-stat-card-exec" onClick={() => navigateToBatches()}>
          <div className="stat-card-header">
            <span className="stat-title">Approval Rate ({range})</span>
            <div className="stat-icon icon-emerald">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
                <polyline points="22 4 12 14.01 9 11.01" />
              </svg>
            </div>
          </div>
          <div className="stat-value-row">
            <span className="stat-value">
              {loading ? '—' : `${(kpis?.approvalRatePct ?? 0).toFixed(1)}%`}
            </span>
            {!loading && kpis && (
              <span className="kpi-sub-pill pill-emerald">
                Avg {kpis.avgTurnaroundDays > 0 ? `${kpis.avgTurnaroundDays.toFixed(1)}d` : 'N/A'}
              </span>
            )}
          </div>
          <div className="stat-meta text-emerald">
            <strong>{kpis?.approvedCount ?? 0}</strong> approved / <strong>{kpis?.rejectedCount ?? 0}</strong> rejected &bull;{' '}
            <strong>{kpis?.activeVisasCount ?? 0}</strong> active visas
          </div>
        </div>

        {/* KPI 4: Net Mobility Spend (EUR) */}
        <div className="corp-stat-card-exec" onClick={() => navigate('/corporate/finance')}>
          <div className="stat-card-header">
            <span className="stat-title">Net Mobility Spend ({range})</span>
            <div className="stat-icon icon-navy">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="5" width="20" height="14" rx="2" ry="2" />
                <line x1="2" y1="10" x2="22" y2="10" />
              </svg>
            </div>
          </div>
          <div className="stat-value-row">
            <span className="stat-value">
              {loading ? '—' : formatCurrencyEur(kpis?.netSpendEur ?? 0, 2)}
            </span>
            {!loading && kpis && renderDeltaPill(kpis.netSpendDeltaPct)}
          </div>
          <div className="stat-meta text-slate">
            <strong>
              {(kpis?.netSpendAzn ?? 0).toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}{' '}
              AZN
            </strong>{' '}
            &bull; Avg Batch {formatCurrencyEur(kpis?.avgBatchValueEur ?? 0, 2)}
          </div>
        </div>

        {/* KPI 5: Company Wallet & Proforma Invoices */}
        <div className="corp-stat-card-exec" onClick={() => navigate('/corporate/finance')}>
          <div className="stat-card-header">
            <span className="stat-title">Company Wallet &amp; Invoices</span>
            <div className="stat-icon icon-emerald">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="1" x2="12" y2="23" />
                <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
              </svg>
            </div>
          </div>
          <div className="stat-value-row">
            <span className="stat-value">
              {loading ? '—' : formatCurrencyEur(kpis?.walletBalanceEur ?? 0, 2)}
            </span>
            {!loading && kpis && (
              <span className={`kpi-sub-pill ${kpis.pendingInvoicesCount > 0 ? 'pill-amber' : 'pill-emerald'}`}>
                {kpis.pendingInvoicesCount} pending inv.
              </span>
            )}
          </div>
          <div className="stat-meta text-slate">
            Pending: <strong>{formatCurrencyEur(kpis?.pendingInvoicesEur ?? 0, 2)}</strong> &bull; Promo saved{' '}
            <strong>{formatCurrencyEur(kpis?.promoDiscountsEur ?? 0, 2)}</strong>
          </div>
        </div>

        {/* KPI 6: Passport Compliance & Biometric Schedule */}
        <div
          className={`corp-stat-card-exec ${passportUrgentCount > 0 ? 'card-danger' : ''}`}
          onClick={() => navigate('/corporate/employees')}
        >
          <div className="stat-card-header">
            <span className="stat-title">Passport Compliance &amp; Slots</span>
            <div className={`stat-icon ${passportUrgentCount > 0 ? 'icon-red' : 'icon-purple'}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
            </div>
          </div>
          <div className="stat-value-row">
            <span className="stat-value">
              {loading ? '—' : `${(kpis?.passportCompliancePct ?? 100).toFixed(0)}%`}
            </span>
            {!loading && kpis && (
              <span className={`kpi-sub-pill ${passportUrgentCount > 0 ? 'pill-red' : 'pill-purple'}`}>
                {passportUrgentCount > 0
                  ? `${passportUrgentCount} urgent`
                  : `${kpis.upcomingAppointmentsCount} slots`}
              </span>
            )}
          </div>
          <div className={`stat-meta ${passportUrgentCount > 0 ? 'text-red' : 'text-slate'}`}>
            Expired <strong>{kpis?.passportExpiredCount ?? 0}</strong> &bull; Critical{' '}
            <strong>{kpis?.passportCriticalCount ?? 0}</strong> &bull; Next:{' '}
            <strong>{kpis?.nextAppointmentDate || 'No slots'}</strong>
          </div>
        </div>
      </div>

      {/* --- 3. LIVE HR OPERATIONAL TRIAGE BAR --- */}
      <div className="corp-triage-bar">
        <div className="triage-item" onClick={() => navigate('/corporate/finance')}>
          <div className="triage-dot dot-blue" />
          <div className="triage-text">
            <span>Pending Proforma Invoices</span>
            <small>{formatCurrencyEur(triage?.pendingInvoicesEur ?? 0, 2)} awaiting settlement</small>
          </div>
          <span className={`triage-count-badge ${(triage?.pendingInvoicesCount || 0) > 0 ? 'badge-warn' : ''}`}>
            {triage?.pendingInvoicesCount ?? 0}
          </span>
          <span className="triage-arrow">&rarr;</span>
        </div>

        <div className="triage-item" onClick={() => navigateToBatches()}>
          <div className="triage-dot dot-amber" />
          <div className="triage-text">
            <span>Documents Needing Fix</span>
            <small>Rejected or correction requested</small>
          </div>
          <span className={`triage-count-badge ${(triage?.docsNeedingActionCount || 0) > 0 ? 'badge-warn' : ''}`}>
            {triage?.docsNeedingActionCount ?? 0}
          </span>
          <span className="triage-arrow">&rarr;</span>
        </div>

        <div className="triage-item" onClick={() => navigate('/corporate/employees')}>
          <div className="triage-dot dot-red" />
          <div className="triage-text">
            <span>Passport Expiry Alerts</span>
            <small>
              {triage?.passportExpiredCount ?? 0} expired &bull; {triage?.passportCriticalCount ?? 0} critical (&lt;90d)
            </small>
          </div>
          <span className={`triage-count-badge ${(triage?.passportAlertsCount || 0) > 0 ? 'badge-danger' : ''}`}>
            {triage?.passportAlertsCount ?? 0}
          </span>
          <span className="triage-arrow">&rarr;</span>
        </div>

        <div className="triage-item" onClick={() => navigate('/corporate/finance')}>
          <div className="triage-dot dot-purple" />
          <div className="triage-text">
            <span>Bank Slips &amp; At Embassy</span>
            <small>
              {triage?.pendingBankSlipsCount ?? 0} slips ({formatCurrencyEur(triage?.pendingBankSlipsEur ?? 0, 0)}) &bull;{' '}
              {triage?.submittedToConsulateCount ?? 0} at embassy
            </small>
          </div>
          <span className="triage-count-badge">{triage?.submittedToConsulateCount ?? 0}</span>
          <span className="triage-arrow">&rarr;</span>
        </div>
      </div>

      {/* --- 4. ROW 3: PRIMARY ANALYTICS (8FR TIME SERIES + 4FR PACKAGE MIX DONUT) --- */}
      <div className="dash-row-8-4">
        <div className="corp-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Mobility Spend &amp; Employee Volume Trend</h3>
              <p>
                {granularityLabel} &bull; Excludes wallet top-ups &amp; deducts refunds for exact net company expenditure.
              </p>
            </div>
            <div className="mini-toggle-group">
              <button
                type="button"
                className={`mini-toggle-btn ${trendMode === 'spend' ? 'active' : ''}`}
                onClick={() => setTrendMode('spend')}
              >
                Spend (€)
              </button>
              <button
                type="button"
                className={`mini-toggle-btn ${trendMode === 'employees' ? 'active' : ''}`}
                onClick={() => setTrendMode('employees')}
              >
                Employees
              </button>
              <button
                type="button"
                className={`mini-toggle-btn ${trendMode === 'dual' ? 'active' : ''}`}
                onClick={() => setTrendMode('dual')}
              >
                Combined
              </button>
            </div>
          </div>

          {loading ? (
            <div className="corp-loading-state compact">
              <div className="spinner" />
              <span>Calculating corporate mobility time-series...</span>
            </div>
          ) : (
            <TrendAreaChart
              data={trendChartData}
              mode={trendChartMappedMode}
              eurToAznRate={analytics?.meta.eurToAznRate || 1.85}
              currencyLabel="Net Mobility Spend"
              currencyLegend="Net Mobility Spend (EUR)"
              countLabel="Employees"
              countUnit="emp"
              countLegend="Employees Delegated"
              primaryColor="#2563EB"
            />
          )}
        </div>

        <div className="corp-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Service Package Tier Mix</h3>
              <p>Breakdown of your corporate batches by service tier.</p>
            </div>
            <div className="mini-toggle-group">
              <button
                type="button"
                className={`mini-toggle-btn ${pkgMetric === 'employees' ? 'active' : ''}`}
                onClick={() => setPkgMetric('employees')}
              >
                Employees
              </button>
              <button
                type="button"
                className={`mini-toggle-btn ${pkgMetric === 'spend' ? 'active' : ''}`}
                onClick={() => setPkgMetric('spend')}
              >
                Spend
              </button>
            </div>
          </div>

          {loading ? (
            <div className="corp-loading-state compact">
              <div className="spinner" />
              <span>Aggregating package tiers...</span>
            </div>
          ) : (
            <DonutChart
              segments={packageDonutSegments}
              centerLabel={pkgMetric === 'spend' ? 'Net Spend' : 'Employees'}
              centerValue={
                pkgMetric === 'spend'
                  ? formatCurrencyEur(kpis?.netSpendEur ?? 0, 0)
                  : String(kpis?.totalEmployeesInBatches ?? 0)
              }
              formatValue={(v) => (pkgMetric === 'spend' ? formatCurrencyEur(v, 2) : `${v} emp`)}
              emptyMessage="No employee batches created in this timeframe."
            />
          )}
        </div>
      </div>

      {/* --- 5. ROW 4: PIPELINE FUNNEL + TOP BUSINESS DESTINATIONS (6FR / 6FR) --- */}
      <div className="dash-row-6-6">
        <div className="corp-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Consular Status Pipeline &amp; Document Health</h3>
              <p>Stage volume for your company dossiers &amp; live employee document verification ratio.</p>
            </div>
            <button type="button" className="panel-link-btn" onClick={() => navigateToBatches()}>
              Employee Batches &rarr;
            </button>
          </div>

          {loading || !analytics ? (
            <div className="corp-loading-state compact">
              <div className="spinner" />
              <span>Building consular pipeline...</span>
            </div>
          ) : (
            <PipelineFunnelChart
              stages={analytics.statusPipeline}
              documentHealth={analytics.documentHealth}
              avgTurnaroundDays={analytics.kpis.avgTurnaroundDays}
              onStageClick={(_status: DossierStatusType) => navigateToBatches()}
            />
          )}
        </div>

        <div className="corp-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Top Business Destinations</h3>
              <p>Your company destinations ranked by batches, spend, or consular approval % (Top 8).</p>
            </div>
            <div className="mini-toggle-group">
              <button
                type="button"
                className={`mini-toggle-btn ${destMetric === 'dossiers' ? 'active' : ''}`}
                onClick={() => setDestMetric('dossiers')}
              >
                Batches
              </button>
              <button
                type="button"
                className={`mini-toggle-btn ${destMetric === 'revenue' ? 'active' : ''}`}
                onClick={() => setDestMetric('revenue')}
              >
                Spend
              </button>
              <button
                type="button"
                className={`mini-toggle-btn ${destMetric === 'approvalRate' ? 'active' : ''}`}
                onClick={() => setDestMetric('approvalRate')}
              >
                Approval %
              </button>
            </div>
          </div>

          {loading ? (
            <div className="corp-loading-state compact">
              <div className="spinner" />
              <span>Ranking business destinations...</span>
            </div>
          ) : (
            <HorizontalBarChart
              rows={analytics?.topDestinations || []}
              metric={destMetric}
              countUnitLabel="batches"
              onRowClick={(row) => navigateToBatches({ destination: row.name })}
            />
          )}
        </div>
      </div>

      {/* --- 6. ROW 5: 3-COLUMN TREASURY, BIOMETRIC SCHEDULE & PASSPORT RADAR / DEPARTMENTS --- */}
      <div className="dash-row-4-4-4">
        {/* Col 1: Settlement Channels & Corporate Treasury */}
        <div className="corp-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Settlement Channels &amp; Treasury</h3>
              <p>Payment mix, pre-funded wallet &amp; proforma invoice status.</p>
            </div>
            <button type="button" className="panel-link-btn" onClick={() => navigate('/corporate/finance')}>
              Finance &rarr;
            </button>
          </div>

          {loading || !treasury ? (
            <div className="corp-loading-state compact">
              <div className="spinner" />
              <span>Reconciling corporate treasury...</span>
            </div>
          ) : (
            <div className="treasury-panel-body">
              <DonutChart
                segments={paymentDonutSegments}
                centerLabel="Settled Spend"
                centerValue={formatCurrencyEur(
                  paymentDonutSegments.reduce((s, r) => s + r.value, 0),
                  0
                )}
                formatValue={(v) => formatCurrencyEur(v, 2)}
                emptyMessage="No settled payments in this timeframe."
              />

              <div className="treasury-summary-box">
                <div className="treasury-row-main">
                  <span>Pre-Funded Company Wallet</span>
                  <strong>{formatCurrencyEur(treasury.walletBalanceEur, 2)}</strong>
                </div>
                <div className="treasury-mini-grid">
                  <div>
                    <span>Pending Inv.</span>
                    <strong>{formatCurrencyEur(treasury.pendingInvoicesEur, 0)}</strong>
                  </div>
                  <div>
                    <span>Paid Invoices</span>
                    <strong>{formatCurrencyEur(treasury.paidInvoicesEur, 0)}</strong>
                  </div>
                  <div>
                    <span>Pending Slips</span>
                    <strong>{formatCurrencyEur(treasury.pendingBankSlipsEur, 0)}</strong>
                  </div>
                </div>
                <div className="treasury-pending-strip">
                  <span>
                    Invoices: <strong>{treasury.pendingInvoicesCount}</strong> open / <strong>{treasury.paidInvoicesCount}</strong> paid
                  </span>
                  <span>
                    Bank Slips: <strong>{treasury.pendingBankSlipsCount}</strong>
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Col 2: Employee Biometric Schedule (Next 14 Days) */}
        <div className="corp-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Employee Biometric Schedule</h3>
              <p>Your company&apos;s scheduled biometric appointments (next 14 days).</p>
            </div>
            <button type="button" className="panel-link-btn" onClick={() => navigate('/corporate/appointments')}>
              Schedule &rarr;
            </button>
          </div>

          {loading || !appointments ? (
            <div className="corp-loading-state compact">
              <div className="spinner" />
              <span>Loading biometric schedule...</span>
            </div>
          ) : (
            <>
              <SlotCapacityChart
                variant="agency_schedule"
                upcomingConfirmedCount={appointments.upcomingConfirmedCount}
                dailyCapacity={appointments.dailyCapacity}
                byStatus={appointments.byStatus}
                totalBookedNext14d={appointments.totalBookedNext14d}
                totalCapacityNext14d={appointments.totalCapacityNext14d}
                occupancyPct={appointments.occupancyPct}
              />

              {appointments.upcomingList.length > 0 && (
                <div className="upcoming-appts-mini">
                  {appointments.upcomingList.slice(0, 3).map((ap) => (
                    <div
                      key={ap.id}
                      className="upcoming-appt-row"
                      onClick={() => navigate('/corporate/appointments')}
                    >
                      <div>
                        <strong>{ap.batchName}</strong>
                        <span>
                          {ap.destination} &bull; {ap.groupSize} emp
                        </span>
                      </div>
                      <div className="upcoming-appt-date">
                        <strong>{ap.date}</strong>
                        <span>{ap.startTime}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Col 3: Passport Expiry Radar, Department Cost Centers & Promo Savings */}
        <div className="corp-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Passport Radar &amp; Cost Centers</h3>
              <p>Employee passport validity compliance &amp; real department budgets.</p>
            </div>
            <button type="button" className="panel-link-btn" onClick={() => navigate('/corporate/employees')}>
              Directory &rarr;
            </button>
          </div>

          {loading || !passportRadar || !promoImpact ? (
            <div className="corp-loading-state compact">
              <div className="spinner" />
              <span>Analyzing compliance &amp; budgets...</span>
            </div>
          ) : (
            <div className="corp-radar-stack">
              {/* Passport Expiry Radar */}
              <div className="corp-sub-block">
                <div className="corp-sub-block-head">
                  <span>Passport Expiry Radar ({passportRadar.total} Staff)</span>
                  <strong>{passportRadar.compliancePct}% Compliant</strong>
                </div>

                {passportRadar.total > 0 ? (
                  <>
                    <div className="passport-stacked-bar">
                      {passportRadar.valid > 0 && (
                        <div
                          className="pb-valid"
                          style={{ width: `${(passportRadar.valid / radarTotal) * 100}%` }}
                          title={`Valid: ${passportRadar.valid}`}
                        />
                      )}
                      {passportRadar.warning > 0 && (
                        <div
                          className="pb-warning"
                          style={{ width: `${(passportRadar.warning / radarTotal) * 100}%` }}
                          title={`Warning (90-180d): ${passportRadar.warning}`}
                        />
                      )}
                      {passportRadar.critical > 0 && (
                        <div
                          className="pb-critical"
                          style={{ width: `${(passportRadar.critical / radarTotal) * 100}%` }}
                          title={`Critical (<90d): ${passportRadar.critical}`}
                        />
                      )}
                      {passportRadar.expired > 0 && (
                        <div
                          className="pb-expired"
                          style={{ width: `${(passportRadar.expired / radarTotal) * 100}%` }}
                          title={`Expired: ${passportRadar.expired}`}
                        />
                      )}
                      {passportRadar.unknown > 0 && (
                        <div
                          className="pb-unknown"
                          style={{ width: `${(passportRadar.unknown / radarTotal) * 100}%` }}
                          title={`Missing Expiry Date: ${passportRadar.unknown}`}
                        />
                      )}
                    </div>

                    <div className="passport-legend-row">
                      <span className="passport-legend-item">
                        <span className="passport-legend-dot pb-valid" /> Valid: {passportRadar.valid}
                      </span>
                      <span className="passport-legend-item">
                        <span className="passport-legend-dot pb-warning" /> Warn: {passportRadar.warning}
                      </span>
                      <span className="passport-legend-item">
                        <span className="passport-legend-dot pb-critical" /> Crit: {passportRadar.critical}
                      </span>
                      <span className="passport-legend-item">
                        <span className="passport-legend-dot pb-expired" /> Exp: {passportRadar.expired}
                      </span>
                    </div>

                    {passportRadar.urgentAlerts.length > 0 && (
                      <div className="passport-urgent-list">
                        {passportRadar.urgentAlerts.map((alert) => (
                          <div key={alert.id} className="passport-urgent-row">
                            <div>
                              <strong>{alert.name}</strong>{' '}
                              <span style={{ color: '#64748B' }}>({alert.department})</span>
                            </div>
                            <span
                              className={`passport-urgent-days ${
                                alert.status === 'EXPIRED'
                                  ? 'expired'
                                  : alert.status === 'CRITICAL'
                                    ? 'critical'
                                    : 'warning'
                              }`}
                            >
                              {alert.status === 'EXPIRED'
                                ? 'Expired'
                                : `${alert.daysRemaining}d left`}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="corp-mini-empty">No employees registered in corporate directory yet.</div>
                )}
              </div>

              {/* Real Department Cost Centers */}
              <div className="corp-sub-block">
                <div className="corp-sub-block-head">
                  <span>Department Cost Centers</span>
                  <strong>{departments.length} active</strong>
                </div>

                {departments.length === 0 ? (
                  <div className="corp-mini-empty">
                    No departments configured yet. Add cost centers in Finance.
                  </div>
                ) : (
                  <div className="dept-budget-list">
                    {departments.slice(0, 4).map((dep) => (
                      <div key={dep.id} className="dept-budget-row">
                        <div className="dept-budget-top">
                          <strong>
                            {dep.name} ({dep.employeeCount})
                          </strong>
                          <span>
                            {formatCurrencyEur(dep.spentBudget, 0)} / {formatCurrencyEur(dep.annualBudget, 0)} ({dep.percentUsed}%)
                          </span>
                        </div>
                        <div className="dept-budget-track">
                          <div
                            className={`dept-budget-fill ${dep.percentUsed >= 85 ? 'high' : ''}`}
                            style={{ width: `${Math.min(100, Math.max(2, dep.percentUsed))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Promo Code Savings Strip */}
              <div className="corp-promo-strip">
                <span>
                  Promo Savings ({range}): <strong>{promoImpact.redemptionsCount}</strong> applied
                </span>
                <strong>-{formatCurrencyEur(promoImpact.totalDiscountEur, 2)}</strong>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* --- 7. ROW 6: RECENT EMPLOYEE BATCHES TABLE (8FR) + LIVE HR ACTIVITY FEED (4FR) --- */}
      <div className="dash-row-8-4">
        <div className="corp-panel">
          <div className="panel-header">
            <div className="panel-title-area">
              <h3>Recent Employee Batches</h3>
              <p>
                Latest corporate delegations owned by your company
                {batchStatus !== 'ALL' ? ` (stage: ${batchStatus})` : ''}.
              </p>
            </div>
            <button type="button" className="panel-link-btn" onClick={() => navigateToBatches()}>
              Manage All Batches &rarr;
            </button>
          </div>

          {loading ? (
            <div className="corp-loading-state">
              <div className="spinner" />
              <span>Loading employee batches...</span>
            </div>
          ) : recentBatches.length === 0 ? (
            <div className="corp-empty-state">
              <p>No employee batches found for the selected filter.</p>
              <button
                type="button"
                className="btn-action-primary"
                style={{ marginTop: 12 }}
                onClick={() => navigate('/corporate/create-batch')}
              >
                Create First Batch
              </button>
            </div>
          ) : (
            <div className="corp-table-container-exec">
              <table className="corp-exec-table">
                <thead>
                  <tr>
                    <th>Batch Code</th>
                    <th>Batch &amp; Destination</th>
                    <th>Employees &amp; Docs</th>
                    <th>Fee &amp; Promo</th>
                    <th>Settlement</th>
                    <th>Consular</th>
                    <th style={{ textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {recentBatches.map((b) => (
                    <tr
                      key={b.id}
                      className="table-row-hover"
                      onClick={() => navigateToBatches({ batchId: b.id })}
                    >
                      <td>
                        <div className="dossier-code-cell">
                          <span className="code-text">{b.code}</span>
                          <span className="code-date">
                            {new Date(b.createdAt).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: '2-digit',
                            })}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="destination-cell">
                          <span className="dest-name">{b.name}</span>
                          <span className="dest-category">
                            [{b.countryCode}] {b.destination} &bull; {b.packageTier.toUpperCase()}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="pax-docs-cell">
                          <strong>{b.employeesCount} emp</strong>
                          <span>
                            {b.docsVerified}/{b.docsTotal} verified
                            {b.docsActionRequired > 0 ? ` (${b.docsActionRequired} fix)` : ''}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="fee-promo-cell">
                          <span className="fee-cell">{formatCurrencyEur(b.totalAmountEur, 2)}</span>
                          {b.discountAmountEur > 0 ? (
                            <span className="promo-tag-mini">
                              {b.appliedPromoCode || 'PROMO'} (-{formatCurrencyEur(b.discountAmountEur, 2)})
                            </span>
                          ) : (
                            <span className="code-date">
                              {b.hasPendingInvoice ? 'Proforma open' : 'Settled'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <span className={`pay-status-pill ${getPaymentBadgeClass(b.paymentStatus)}`}>
                          {b.paymentStatus}
                        </span>
                      </td>
                      <td>
                        <span className={`corp-status-badge-exec ${getDossierBadgeClass(b.dossierStatus)}`}>
                          {String(b.dossierStatus).replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn-examine"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigateToBatches({ batchId: b.id });
                          }}
                        >
                          Open &rarr;
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Live Corporate HR Activity Feed */}
        <div className="corp-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Live HR Activity</h3>
              <p>Latest batch submissions, invoices &amp; wallet transactions.</p>
            </div>
          </div>

          {loading ? (
            <div className="corp-loading-state compact">
              <div className="spinner" />
              <span>Loading HR activity stream...</span>
            </div>
          ) : recentActivities.length === 0 ? (
            <div className="corp-empty-state compact">
              <p>No recent corporate activity recorded yet.</p>
            </div>
          ) : (
            <div className="activity-stream-list">
              {recentActivities.map((act) => (
                <div key={act.id} className="activity-stream-item">
                  <div className={`activity-stream-dot ${act.isPositive ? 'positive' : ''}`} />
                  <div className="activity-stream-body">
                    <div className="activity-stream-top">
                      <strong>{act.title}</strong>
                      <span>
                        {new Date(act.timestamp).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </span>
                    </div>
                    <p>{act.description}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

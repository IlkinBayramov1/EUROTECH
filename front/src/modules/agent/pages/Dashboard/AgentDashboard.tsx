import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { agentService } from '@/shared/api/services/agent.service';
import type { DashboardRange, DossierStatusType, TimeSeriesPoint } from '@/shared/types/admin.types';
import type { AgentDashboardAnalytics, AgentGroupStageFilter } from '@/shared/types/agent.types';
import {
  TrendAreaChart,
  DonutChart,
  HorizontalBarChart,
  PipelineFunnelChart,
  SlotCapacityChart,
  type DonutSegment,
  type DestinationMetricMode,
} from '@/shared/components/AnalyticsCharts';
import './AgentDashboard.css';

const RANGE_OPTIONS: Array<{ value: DashboardRange; label: string }> = [
  { value: '7D', label: '7 Days' },
  { value: '30D', label: '30 Days' },
  { value: '90D', label: '90 Days' },
  { value: '12M', label: '12 Months' },
  { value: 'ALL', label: 'All Time' },
];

const GROUP_STAGE_OPTIONS: Array<{ value: AgentGroupStageFilter; label: string }> = [
  { value: 'ALL', label: 'All Groups' },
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

const TIER_BADGE_STYLES: Record<string, { bg: string; color: string; border: string }> = {
  BRONZE: { bg: '#FFF7ED', color: '#C2410C', border: '#FED7AA' },
  SILVER: { bg: '#F1F5F9', color: '#334155', border: '#CBD5E1' },
  GOLD: { bg: '#FEFCE8', color: '#A16207', border: '#FDE047' },
  PLATINUM: { bg: '#EEF2FF', color: '#4338CA', border: '#C7D2FE' },
};

type AgentTrendMode = 'spend' | 'commissions' | 'travelers' | 'dual';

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

export default function AgentDashboard() {
  const navigate = useNavigate();

  const [range, setRange] = useState<DashboardRange>('30D');
  const [groupStatus, setGroupStatus] = useState<AgentGroupStageFilter>('ALL');
  const [trendMode, setTrendMode] = useState<AgentTrendMode>('dual');
  const [pkgMetric, setPkgMetric] = useState<'travelers' | 'spend'>('travelers');
  const [destMetric, setDestMetric] = useState<DestinationMetricMode>('dossiers');

  const [analytics, setAnalytics] = useState<AgentDashboardAnalytics | null>(null);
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
        const res = await agentService.getAnalytics({ range, groupStatus });
        const payload = res.data?.analytics || (res as any).analytics || null;
        if (payload) {
          setAnalytics(payload);
        } else {
          setErrorMsg('Unable to parse tour operator analytics payload.');
        }
      } catch (err: any) {
        console.error('Tour operator analytics load error:', err);
        setErrorMsg(err?.message || 'Failed to load agency analytics data.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [range, groupStatus]
  );

  useEffect(() => {
    loadAnalytics(false);
  }, [loadAnalytics]);

  const navigateToGroups = (params?: Record<string, string>) => {
    const sp = new URLSearchParams(params || {});
    const qs = sp.toString();
    navigate(`/agent/groups${qs ? `?${qs}` : ''}`);
  };

  // Map agency time-series into shared TrendAreaChart contract
  const trendChartData: TimeSeriesPoint[] = useMemo(() => {
    if (!analytics?.timeSeries) return [];
    return analytics.timeSeries.map((pt) => {
      const isComm = trendMode === 'commissions';
      return {
        key: pt.key,
        label: pt.label,
        applications: pt.travelers,
        applicants: pt.travelers,
        approved: pt.approved,
        revenueEur: isComm ? pt.commissionsEur : pt.spendEur,
        revenueAzn: isComm ? pt.commissionsAzn : pt.spendAzn,
      };
    });
  }, [analytics?.timeSeries, trendMode]);

  const packageDonutSegments: DonutSegment[] = useMemo(() => {
    if (!analytics?.packageBreakdown) return [];
    const fallbackPalette = ['#2563EB', '#7C3AED', '#059669', '#D97706', '#0EA5E9'];
    return analytics.packageBreakdown.map((row, idx) => ({
      id: row.packageId,
      label: row.label,
      value: pkgMetric === 'spend' ? row.spendEur : row.travelers,
      secondaryText:
        pkgMetric === 'spend'
          ? `${row.groups} grp • ${row.travelers} pax`
          : `${row.groups} grp • ${formatCurrencyEur(row.spendEur, 0)}`,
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

    pushRow(['EuroTech Tour Operator Executive Analytics Report']);
    pushRow(['Agency', analytics.meta.agencyName]);
    pushRow(['Partner Tier', `${analytics.meta.agentTier} (EUR ${analytics.meta.ratePerPaxEur}/pax)`]);
    pushRow(['Timeframe', analytics.meta.range, 'Group Stage', analytics.meta.groupStatus]);
    pushRow(['FX Rate', `1 EUR = ${analytics.meta.eurToAznRate} AZN`, 'Generated At', analytics.meta.generatedAt]);
    pushRow([]);

    pushRow(['EXECUTIVE KPI SUMMARY']);
    pushRow(['Metric', 'Value', 'Comparison / Detail']);
    pushRow(['Tour Groups (In Range)', analytics.kpis.totalGroups, `Delta: ${analytics.kpis.totalGroupsDeltaPct}% | Active: ${analytics.kpis.activeGroupsCount}`]);
    pushRow(['Travelers / Pax (In Range)', analytics.kpis.totalTravelersInRange, `Delta: ${analytics.kpis.totalTravelersDeltaPct}% | Lifetime: ${analytics.kpis.lifetimeTravelersCount}`]);
    pushRow(['Visa Approval Rate (%)', `${analytics.kpis.approvalRatePct}%`, `Approved: ${analytics.kpis.approvedCount} | Rejected: ${analytics.kpis.rejectedCount} | Avg: ${analytics.kpis.avgTurnaroundDays}d`]);
    pushRow(['Net Visa Spend (EUR)', analytics.kpis.netSpendEur.toFixed(2), `${analytics.kpis.netSpendAzn.toFixed(2)} AZN | Delta: ${analytics.kpis.netSpendDeltaPct}%`]);
    pushRow(['Earned Commissions (EUR)', analytics.kpis.earnedCommissionsEur.toFixed(2), `Pending Clearing: EUR ${analytics.kpis.pendingCommissionsEur.toFixed(2)} | Lifetime: EUR ${analytics.kpis.lifetimeEarnedCommissionsEur.toFixed(2)}`]);
    pushRow(['Agency Wallet Balance (EUR)', analytics.kpis.walletBalanceEur.toFixed(2), `${analytics.kpis.walletBalanceAzn.toFixed(2)} AZN`]);
    pushRow(['Promo Savings (EUR)', analytics.kpis.promoDiscountsEur.toFixed(2), `${analytics.promoImpact.redemptionsCount} redemptions`]);
    pushRow([]);

    pushRow(['TIME SERIES BREAKDOWN']);
    pushRow(['Bucket', 'Label', 'Groups', 'Travelers (Pax)', 'Approved', 'Spend (EUR)', 'Spend (AZN)', 'Commissions (EUR)']);
    for (const pt of analytics.timeSeries) {
      pushRow([
        pt.key,
        pt.label,
        pt.groups,
        pt.travelers,
        pt.approved,
        pt.spendEur.toFixed(2),
        pt.spendAzn.toFixed(2),
        pt.commissionsEur.toFixed(2),
      ]);
    }
    pushRow([]);

    pushRow(['TOP DESTINATIONS']);
    pushRow(['Code', 'Country', 'Groups', 'Travelers (Pax)', 'Spend (EUR)', 'Approval Rate (%)']);
    for (const d of analytics.topDestinations) {
      pushRow([d.code, d.name, d.dossiers, d.applicants, d.revenueEur.toFixed(2), `${d.approvalRatePct}%`]);
    }
    pushRow([]);

    pushRow(['CONSULAR PIPELINE']);
    pushRow(['Status', 'Period Count', 'Share (%)', 'Live Total']);
    for (const st of analytics.statusPipeline) {
      pushRow([st.label, st.count, `${st.sharePct}%`, st.liveTotal]);
    }

    const csvBlob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(csvBlob);
    const a = document.createElement('a');
    a.href = url;
    const safeAgency = analytics.meta.agencyName.replace(/[^a-zA-Z0-9_-]/g, '_');
    a.download = `EuroTech_Agency_Analytics_${safeAgency}_${analytics.meta.range}.csv`;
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
  const tierProgress = analytics?.tierProgress;
  const promoImpact = analytics?.promoImpact;
  const recentGroups = analytics?.recentGroups || [];
  const recentActivities = analytics?.recentActivities || [];

  const tierStyle = TIER_BADGE_STYLES[analytics?.meta.agentTier || 'BRONZE'] || TIER_BADGE_STYLES.BRONZE;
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
    trendMode === 'travelers' ? 'applications' : trendMode === 'dual' ? 'dual' : 'revenue';

  return (
    <div className="agent-exec-dashboard">
      {/* --- 1. TOP EXECUTIVE HEADER & CONTROLS --- */}
      <div className="agent-dash-header">
        <div>
          <div className="agent-title-row">
            <h1 className="agent-dash-title">
              {analytics?.meta.agencyName ? `${analytics.meta.agencyName} — Analytics` : 'Tour Operator Executive Analytics'}
            </h1>
            {analytics?.meta.agentTier && (
              <span
                className="agent-tier-chip"
                style={{ background: tierStyle.bg, color: tierStyle.color, borderColor: tierStyle.border }}
              >
                {analytics.meta.agentTier} Partner &bull; €{analytics.meta.ratePerPaxEur}/pax
              </span>
            )}
          </div>
          <p className="agent-dash-subtitle">
            Company-scoped visa throughput, consular approval metrics, net spend, and B2B commission earnings.
            <span className="dash-sync-meta">Updated {lastUpdatedStr}</span>
          </p>
        </div>

        <div className="agent-header-actions">
          <button
            type="button"
            className="btn-refresh"
            onClick={() => loadAnalytics(true)}
            disabled={refreshing}
            title="Refresh live agency analytics"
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
            title="Download agency executive analytics CSV report"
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
            onClick={() => navigate('/agent/create-group')}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            New Group Application
          </button>
        </div>
      </div>

      {/* --- FILTER TOOLBAR (TIME RANGE + GROUP STAGE) --- */}
      <div className="agent-filter-toolbar">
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
          <span className="toolbar-label">Group Stage</span>
          <div className="segmented-control" role="tablist" aria-label="Group Stage Filter">
            {GROUP_STAGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="tab"
                aria-selected={groupStatus === opt.value}
                className={`seg-btn ${groupStatus === opt.value ? 'active' : ''}`}
                onClick={() => setGroupStatus(opt.value)}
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
      <div className="agent-kpi-grid">
        {/* KPI 1: Tour Groups & Travelers */}
        <div className="agent-stat-card" onClick={() => navigateToGroups()}>
          <div className="stat-card-header">
            <span className="stat-title">Travelers / Pax ({range})</span>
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
            <span className="stat-value">{loading ? '—' : kpis?.totalTravelersInRange ?? 0}</span>
            {!loading && kpis && renderDeltaPill(kpis.totalTravelersDeltaPct)}
          </div>
          <div className="stat-meta text-slate">
            <strong>{kpis?.totalGroups ?? 0}</strong> groups in period &bull;{' '}
            <strong>{kpis?.activeGroupsCount ?? 0}</strong> active &bull;{' '}
            <strong>{kpis?.lifetimeTravelersCount ?? 0}</strong> lifetime pax
          </div>
        </div>

        {/* KPI 2: In-Progress & Action Needed */}
        <div
          className={`agent-stat-card ${(kpis?.actionRequiredDocsCount || 0) > 0 || (kpis?.needsCorrectionCount || 0) > 0 ? 'card-urgent' : ''}`}
          onClick={() => navigateToGroups()}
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

        {/* KPI 3: Visa Approval Rate */}
        <div className="agent-stat-card" onClick={() => navigateToGroups()}>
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
            {kpis?.approvedThisMonth ?? 0} this mo.
          </div>
        </div>

        {/* KPI 4: Net Visa Spend (EUR) */}
        <div className="agent-stat-card" onClick={() => navigate('/agent/finance')}>
          <div className="stat-card-header">
            <span className="stat-title">Net Visa Spend ({range})</span>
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
            <strong>{(kpis?.netSpendAzn ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} AZN</strong>{' '}
            &bull; Avg Order {formatCurrencyEur(kpis?.avgGroupValueEur ?? 0, 2)}
          </div>
        </div>

        {/* KPI 5: Earned B2B Commissions */}
        <div className="agent-stat-card" onClick={() => navigate('/agent/finance')}>
          <div className="stat-card-header">
            <span className="stat-title">Earned Commissions ({range})</span>
            <div className="stat-icon icon-emerald">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="1" x2="12" y2="23" />
                <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
              </svg>
            </div>
          </div>
          <div className="stat-value-row">
            <span className="stat-value">
              {loading ? '—' : formatCurrencyEur(kpis?.earnedCommissionsEur ?? 0, 2)}
            </span>
            {!loading && kpis && renderDeltaPill(kpis.earnedCommissionsDeltaPct)}
          </div>
          <div className="stat-meta text-emerald">
            Pending clearing: <strong>{formatCurrencyEur(kpis?.pendingCommissionsEur ?? 0, 2)}</strong> &bull; Lifetime{' '}
            <strong>{formatCurrencyEur(kpis?.lifetimeEarnedCommissionsEur ?? 0, 0)}</strong>
          </div>
        </div>

        {/* KPI 6: Agency Wallet & Scheduled Appointments */}
        <div className="agent-stat-card" onClick={() => navigate('/agent/finance')}>
          <div className="stat-card-header">
            <span className="stat-title">Agency Wallet &amp; Schedule</span>
            <div className="stat-icon icon-purple">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
            </div>
          </div>
          <div className="stat-value-row">
            <span className="stat-value">
              {loading ? '—' : formatCurrencyEur(kpis?.walletBalanceEur ?? 0, 2)}
            </span>
            {!loading && kpis && (
              <span className="kpi-sub-pill pill-purple">
                {kpis.upcomingAppointmentsCount} upcoming
              </span>
            )}
          </div>
          <div className="stat-meta text-slate">
            Promo savings <strong>{formatCurrencyEur(kpis?.promoDiscountsEur ?? 0, 2)}</strong> &bull; Next:{' '}
            <strong>{kpis?.nextAppointmentDate || 'No upcoming'}</strong>
          </div>
        </div>
      </div>

      {/* --- 3. LIVE OPERATIONAL TRIAGE BAR --- */}
      <div className="agent-triage-bar">
        <div className="triage-item" onClick={() => navigateToGroups({ status: 'draft' })}>
          <div className="triage-dot dot-blue" />
          <div className="triage-text">
            <span>Unpaid / Draft Groups</span>
            <small>{formatCurrencyEur(triage?.draftUnpaidEur ?? 0, 2)} pending settlement</small>
          </div>
          <span className="triage-count-badge">{triage?.draftUnpaidGroupsCount ?? 0}</span>
          <span className="triage-arrow">&rarr;</span>
        </div>

        <div className="triage-item" onClick={() => navigateToGroups()}>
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

        <div className="triage-item" onClick={() => navigate('/agent/finance')}>
          <div className="triage-dot dot-purple" />
          <div className="triage-text">
            <span>Pending Bank Slips</span>
            <small>{formatCurrencyEur(triage?.pendingBankSlipsEur ?? 0, 2)} under verification</small>
          </div>
          <span className={`triage-count-badge ${(triage?.pendingBankSlipsCount || 0) > 0 ? 'badge-warn' : ''}`}>
            {triage?.pendingBankSlipsCount ?? 0}
          </span>
          <span className="triage-arrow">&rarr;</span>
        </div>

        <div className="triage-item" onClick={() => navigate('/agent/finance')}>
          <div className="triage-dot dot-slate" />
          <div className="triage-text">
            <span>Payouts &amp; At Embassy</span>
            <small>
              {triage?.pendingPayoutsCount ?? 0} payouts ({formatCurrencyEur(triage?.pendingPayoutsEur ?? 0, 0)}) &bull;{' '}
              {triage?.submittedToConsulateCount ?? 0} at embassy
            </small>
          </div>
          <span className="triage-count-badge">{triage?.pendingPayoutsCount ?? 0}</span>
          <span className="triage-arrow">&rarr;</span>
        </div>
      </div>

      {/* --- 4. ROW 3: PRIMARY ANALYTICS (8FR TIME SERIES + 4FR PACKAGE MIX DONUT) --- */}
      <div className="dash-row-8-4">
        <div className="agent-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Visa Spend, Commissions &amp; Travelers Trend</h3>
              <p>
                {granularityLabel} &bull; Excludes wallet top-ups &amp; deducts refunds for exact net company figures.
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
                className={`mini-toggle-btn ${trendMode === 'commissions' ? 'active' : ''}`}
                onClick={() => setTrendMode('commissions')}
              >
                Commissions (€)
              </button>
              <button
                type="button"
                className={`mini-toggle-btn ${trendMode === 'travelers' ? 'active' : ''}`}
                onClick={() => setTrendMode('travelers')}
              >
                Travelers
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
            <div className="agent-loading-state compact">
              <div className="spinner" />
              <span>Calculating agency time-series...</span>
            </div>
          ) : (
            <TrendAreaChart
              data={trendChartData}
              mode={trendChartMappedMode}
              eurToAznRate={analytics?.meta.eurToAznRate || 1.85}
              currencyLabel={trendMode === 'commissions' ? 'Earned Commission' : 'Net Visa Spend'}
              currencyLegend={
                trendMode === 'commissions'
                  ? 'Settled Commissions (EUR)'
                  : 'Net Visa Spend (EUR)'
              }
              countLabel="Travelers"
              countUnit="pax"
              countLegend="Registered Travelers (Pax)"
              primaryColor={trendMode === 'commissions' ? '#059669' : '#2563EB'}
            />
          )}
        </div>

        <div className="agent-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Service Package Tier Mix</h3>
              <p>Breakdown of your agency groups by package tier.</p>
            </div>
            <div className="mini-toggle-group">
              <button
                type="button"
                className={`mini-toggle-btn ${pkgMetric === 'travelers' ? 'active' : ''}`}
                onClick={() => setPkgMetric('travelers')}
              >
                Pax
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
            <div className="agent-loading-state compact">
              <div className="spinner" />
              <span>Aggregating package tiers...</span>
            </div>
          ) : (
            <DonutChart
              segments={packageDonutSegments}
              centerLabel={pkgMetric === 'spend' ? 'Net Spend' : 'Total Pax'}
              centerValue={
                pkgMetric === 'spend'
                  ? formatCurrencyEur(kpis?.netSpendEur ?? 0, 0)
                  : String(kpis?.totalTravelersInRange ?? 0)
              }
              formatValue={(v) =>
                pkgMetric === 'spend' ? formatCurrencyEur(v, 2) : `${v} pax`
              }
              emptyMessage="No tour groups created in this timeframe."
            />
          )}
        </div>
      </div>

      {/* --- 5. ROW 4: PIPELINE FUNNEL + TOP DESTINATION COUNTRIES (6FR / 6FR) --- */}
      <div className="dash-row-6-6">
        <div className="agent-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Consular Status Pipeline &amp; Document Health</h3>
              <p>Stage volume for your agency dossiers &amp; live traveler document verification ratio.</p>
            </div>
            <button type="button" className="panel-link-btn" onClick={() => navigateToGroups()}>
              Group Rosters &rarr;
            </button>
          </div>

          {loading || !analytics ? (
            <div className="agent-loading-state compact">
              <div className="spinner" />
              <span>Building consular pipeline...</span>
            </div>
          ) : (
            <PipelineFunnelChart
              stages={analytics.statusPipeline}
              documentHealth={analytics.documentHealth}
              avgTurnaroundDays={analytics.kpis.avgTurnaroundDays}
              onStageClick={(_status: DossierStatusType) => navigateToGroups()}
            />
          )}
        </div>

        <div className="agent-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Top Destination Countries</h3>
              <p>Your agency destinations ranked by groups, spend, or consular approval % (Top 8).</p>
            </div>
            <div className="mini-toggle-group">
              <button
                type="button"
                className={`mini-toggle-btn ${destMetric === 'dossiers' ? 'active' : ''}`}
                onClick={() => setDestMetric('dossiers')}
              >
                Groups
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
            <div className="agent-loading-state compact">
              <div className="spinner" />
              <span>Ranking agency destinations...</span>
            </div>
          ) : (
            <HorizontalBarChart
              rows={analytics?.topDestinations || []}
              metric={destMetric}
              countUnitLabel="groups"
              onRowClick={(row) => navigateToGroups({ destination: row.name })}
            />
          )}
        </div>
      </div>

      {/* --- 6. ROW 5: 3-COLUMN TREASURY, APPOINTMENTS & PARTNER TIER / PROMOS --- */}
      <div className="dash-row-4-4-4">
        {/* Col 1: Settlement Methods & Agency Treasury */}
        <div className="agent-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Settlement Channels &amp; Wallet</h3>
              <p>Payment mix and live commission ledger summary.</p>
            </div>
            <button type="button" className="panel-link-btn" onClick={() => navigate('/agent/finance')}>
              Wallet &rarr;
            </button>
          </div>

          {loading || !treasury ? (
            <div className="agent-loading-state compact">
              <div className="spinner" />
              <span>Reconciling agency wallet...</span>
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
                  <span>Available Agency Balance</span>
                  <strong>{formatCurrencyEur(treasury.walletBalanceEur, 2)}</strong>
                </div>
                <div className="treasury-mini-grid">
                  <div>
                    <span>Pending Comm.</span>
                    <strong>{formatCurrencyEur(treasury.pendingCommissionsEur, 0)}</strong>
                  </div>
                  <div>
                    <span>Lifetime Comm.</span>
                    <strong>{formatCurrencyEur(treasury.lifetimeEarnedCommissionsEur, 0)}</strong>
                  </div>
                  <div>
                    <span>Withdrawn</span>
                    <strong>{formatCurrencyEur(treasury.totalWithdrawnEur, 0)}</strong>
                  </div>
                </div>
                <div className="treasury-pending-strip">
                  <span>
                    Bank Slips: <strong>{treasury.pendingBankSlipsCount}</strong> (
                    {formatCurrencyEur(treasury.pendingBankSlipsEur, 0)})
                  </span>
                  <span>
                    Payouts: <strong>{treasury.pendingPayoutsCount}</strong> (
                    {formatCurrencyEur(treasury.pendingPayoutsEur, 0)})
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Col 2: Group Biometric Schedule (Next 14 Days) */}
        <div className="agent-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Group Biometric Schedule</h3>
              <p>Your agency&apos;s scheduled traveler seats (next 14 days).</p>
            </div>
            <button type="button" className="panel-link-btn" onClick={() => navigate('/agent/appointments')}>
              Schedule &rarr;
            </button>
          </div>

          {loading || !appointments ? (
            <div className="agent-loading-state compact">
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
                      onClick={() => navigate('/agent/appointments')}
                    >
                      <div>
                        <strong>{ap.groupName}</strong>
                        <span>
                          {ap.destination} &bull; {ap.groupSize} pax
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

        {/* Col 3: Partner Commission Tier Progress & Promo Savings */}
        <div className="agent-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Partner Tier &amp; Promo Savings</h3>
              <p>Commission rate progression and applied B2B discounts.</p>
            </div>
            <button type="button" className="panel-link-btn" onClick={() => navigate('/agent/finance')}>
              Rates &rarr;
            </button>
          </div>

          {loading || !tierProgress || !promoImpact ? (
            <div className="agent-loading-state compact">
              <div className="spinner" />
              <span>Loading tier &amp; promo stats...</span>
            </div>
          ) : (
            <div className="tier-promo-stack">
              {/* Partner Tier Ladder Block */}
              <div className="sub-analytics-block tier-block">
                <div className="tier-header-row">
                  <div>
                    <span className="tier-small-label">Current Partner Tier</span>
                    <div className="tier-big-line">
                      <strong>{tierProgress.currentTier}</strong>
                      <span className="tier-rate-pill">
                        €{tierProgress.currentRatePerPaxEur.toFixed(2)} / pax
                      </span>
                    </div>
                  </div>
                  <div className="tier-pax-right">
                    <span>Paid Pax</span>
                    <strong>{tierProgress.lifetimePaidPax}</strong>
                  </div>
                </div>

                <div className="tier-progress-track">
                  <div
                    className="tier-progress-fill"
                    style={{ width: `${Math.max(4, tierProgress.progressPct)}%` }}
                  />
                </div>

                <div className="tier-progress-caption">
                  {tierProgress.nextTier ? (
                    <>
                      <strong>{tierProgress.paxRemaining}</strong> more paid travelers to unlock{' '}
                      <strong>{tierProgress.nextTier}</strong> (€{tierProgress.nextTierRatePerPaxEur.toFixed(2)}/pax)
                    </>
                  ) : (
                    <>Maximum PLATINUM partner commission tier unlocked.</>
                  )}
                </div>
              </div>

              {/* Promo Code Savings Block */}
              <div className="sub-analytics-block">
                <div className="sub-block-kpis">
                  <div className="mini-stat-box">
                    <span>Promos Used ({range})</span>
                    <strong>{promoImpact.redemptionsCount}</strong>
                  </div>
                  <div className="mini-stat-box">
                    <span>Avg Discount</span>
                    <strong>{promoImpact.avgDiscountPct.toFixed(1)}%</strong>
                  </div>
                  <div className="mini-stat-box">
                    <span>Total Saved</span>
                    <strong className="text-emerald">
                      {formatCurrencyEur(promoImpact.totalDiscountEur, 2)}
                    </strong>
                  </div>
                </div>

                {promoImpact.topCodes.length === 0 ? (
                  <div className="mini-empty-note">No promo code discounts applied in this period.</div>
                ) : (
                  <div className="promo-leaderboard">
                    {promoImpact.topCodes.map((pc) => (
                      <div key={pc.id} className="promo-leader-row">
                        <span className="promo-code-chip">{pc.code}</span>
                        <span className="promo-uses">{pc.redemptions} uses</span>
                        <strong className="promo-disc">-{formatCurrencyEur(pc.discountEur, 2)}</strong>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* --- 7. ROW 6: RECENT TOUR GROUPS TABLE (8FR) + LIVE AGENCY ACTIVITY FEED (4FR) --- */}
      <div className="dash-row-8-4">
        <div className="agent-panel">
          <div className="panel-header">
            <div className="panel-title-area">
              <h3>Recent Tour Groups</h3>
              <p>
                Latest delegations owned by your agency
                {groupStatus !== 'ALL' ? ` (stage: ${groupStatus})` : ''}.
              </p>
            </div>
            <button type="button" className="panel-link-btn" onClick={() => navigateToGroups()}>
              Manage All Groups &rarr;
            </button>
          </div>

          {loading ? (
            <div className="agent-loading-state">
              <div className="spinner" />
              <span>Loading agency tour groups...</span>
            </div>
          ) : recentGroups.length === 0 ? (
            <div className="agent-empty-state">
              <p>No tour groups found for the selected filter.</p>
              <button
                type="button"
                className="btn-action-primary"
                style={{ marginTop: 12 }}
                onClick={() => navigate('/agent/create-group')}
              >
                Create First Group
              </button>
            </div>
          ) : (
            <div className="agent-table-container">
              <table className="agent-exec-table">
                <thead>
                  <tr>
                    <th>Group Code</th>
                    <th>Group &amp; Destination</th>
                    <th>Travelers &amp; Docs</th>
                    <th>Fee &amp; Commission</th>
                    <th>Payment</th>
                    <th>Consular</th>
                    <th style={{ textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {recentGroups.map((g) => (
                    <tr
                      key={g.id}
                      className="table-row-hover"
                      onClick={() => navigateToGroups({ search: g.code })}
                    >
                      <td>
                        <div className="dossier-code-cell">
                          <span className="code-text">{g.code}</span>
                          <span className="code-date">
                            {new Date(g.createdAt).toLocaleDateString('en-US', {
                              month: 'short',
                              day: 'numeric',
                              year: '2-digit',
                            })}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="destination-cell">
                          <span className="dest-name">{g.name}</span>
                          <span className="dest-category">
                            [{g.countryCode}] {g.destination} &bull; {g.packageTier.toUpperCase()}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="pax-docs-cell">
                          <strong>{g.paxCount} pax</strong>
                          <span>
                            {g.docsVerified}/{g.docsTotal} verified
                            {g.docsActionRequired > 0 ? ` (${g.docsActionRequired} fix)` : ''}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="fee-promo-cell">
                          <span className="fee-cell">{formatCurrencyEur(g.totalAmountEur, 2)}</span>
                          <span className="comm-tag">
                            +{formatCurrencyEur(g.estimatedCommissionEur, 2)} comm.
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className={`pay-status-pill ${getPaymentBadgeClass(g.paymentStatus)}`}>
                          {g.paymentStatus}
                        </span>
                      </td>
                      <td>
                        <span className={`agent-status-badge ${getDossierBadgeClass(g.dossierStatus)}`}>
                          {String(g.dossierStatus).replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn-examine"
                          onClick={(e) => {
                            e.stopPropagation();
                            navigateToGroups({ search: g.code });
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

        {/* Live Agency Activity Feed */}
        <div className="agent-panel">
          <div className="panel-header compact">
            <div className="panel-title-area">
              <h3>Live Agency Activity</h3>
              <p>Latest bookings, submissions &amp; commission ledger events.</p>
            </div>
          </div>

          {loading ? (
            <div className="agent-loading-state compact">
              <div className="spinner" />
              <span>Loading activity stream...</span>
            </div>
          ) : recentActivities.length === 0 ? (
            <div className="agent-empty-state compact">
              <p>No recent activity recorded yet.</p>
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

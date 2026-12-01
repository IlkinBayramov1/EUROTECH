import type {
  DashboardRange,
  PipelineStageRow,
  DestinationStatRow,
  PaymentMethodRow,
  DailySlotCapacityRow,
  DossierStatusType,
} from './admin.types';

export type AgentGroupStageFilter = 'ALL' | 'DRAFT' | 'PROCESSING' | 'COMPLETED';

export interface AgentTimeSeriesPoint {
  key: string;
  label: string;
  groups: number;
  travelers: number;
  approved: number;
  spendEur: number;
  spendAzn: number;
  commissionsEur: number;
  commissionsAzn: number;
}

export interface AgentPackageBreakdownRow {
  packageId: string;
  label: string;
  groups: number;
  travelers: number;
  spendEur: number;
  sharePct: number;
  spendSharePct: number;
}

export interface AgentUpcomingAppointmentRow {
  id: string;
  bookingCode: string | null;
  date: string;
  startTime: string;
  location: string;
  groupSize: number;
  status: string;
  groupCode: string | null;
  groupName: string;
  destination: string;
}

export interface AgentRecentGroupRow {
  id: string;
  code: string;
  name: string;
  destination: string;
  countryCode: string;
  travelDate: string | null;
  packageTier: string;
  paxCount: number;
  docsTotal: number;
  docsVerified: number;
  docsActionRequired: number;
  totalAmountEur: number;
  discountAmountEur: number;
  appliedPromoCode: string | null;
  estimatedCommissionEur: number;
  paymentStatus: 'PENDING' | 'PAID' | 'REFUNDED' | string;
  dossierStatus: DossierStatusType | string;
  groupStatus: 'DRAFT' | 'PROCESSING' | 'COMPLETED' | string;
  createdAt: string;
}

export interface AgentActivityRow {
  id: string;
  type: string;
  title: string;
  description: string;
  timestamp: string;
  isPositive: boolean;
}

export interface AgentDashboardAnalytics {
  meta: {
    range: DashboardRange;
    groupStatus: AgentGroupStageFilter;
    granularity: 'DAY' | 'WEEK' | 'MONTH';
    eurToAznRate: number;
    generatedAt: string;
    agencyName: string;
    agentTier: string;
    ratePerPaxEur: number;
  };
  kpis: {
    totalGroups: number;
    totalGroupsDeltaPct: number;
    activeGroupsCount: number;
    totalTravelersInRange: number;
    totalTravelersDeltaPct: number;
    lifetimeTravelersCount: number;
    inProgressDossiersCount: number;
    underReviewCount: number;
    needsCorrectionCount: number;
    pendingDocumentsCount: number;
    actionRequiredDocsCount: number;
    approvalRatePct: number;
    approvedCount: number;
    rejectedCount: number;
    approvedThisMonth: number;
    avgTurnaroundDays: number;
    netSpendEur: number;
    netSpendAzn: number;
    netSpendDeltaPct: number;
    avgGroupValueEur: number;
    allTimeNetSpendEur: number;
    earnedCommissionsEur: number;
    earnedCommissionsAzn: number;
    earnedCommissionsDeltaPct: number;
    pendingCommissionsEur: number;
    lifetimeEarnedCommissionsEur: number;
    walletBalanceEur: number;
    walletBalanceAzn: number;
    upcomingAppointmentsCount: number;
    nextAppointmentDate: string | null;
    nextAppointmentDestination: string | null;
    promoDiscountsEur: number;
  };
  triage: {
    draftUnpaidGroupsCount: number;
    draftUnpaidEur: number;
    docsNeedingActionCount: number;
    pendingBankSlipsCount: number;
    pendingBankSlipsEur: number;
    pendingPayoutsCount: number;
    pendingPayoutsEur: number;
    submittedToConsulateCount: number;
  };
  timeSeries: AgentTimeSeriesPoint[];
  packageBreakdown: AgentPackageBreakdownRow[];
  statusPipeline: PipelineStageRow[];
  documentHealth: {
    total: number;
    verified: number;
    pending: number;
    needsCorrection: number;
    rejected: number;
    verificationRatePct: number;
  };
  topDestinations: DestinationStatRow[];
  paymentMethods: PaymentMethodRow[];
  treasury: {
    walletBalanceEur: number;
    walletBalanceAzn: number;
    pendingCommissionsEur: number;
    lifetimeEarnedCommissionsEur: number;
    totalWithdrawnEur: number;
    pendingBankSlipsCount: number;
    pendingBankSlipsEur: number;
    pendingPayoutsCount: number;
    pendingPayoutsEur: number;
  };
  appointments: {
    upcomingConfirmedCount: number;
    totalBookedNext14d: number;
    totalCapacityNext14d: number;
    occupancyPct: number;
    byStatus: {
      CONFIRMED: number;
      COMPLETED: number;
      PENDING_PAYMENT: number;
      RESCHEDULED: number;
      CANCELLED: number;
      NO_SHOW: number;
    };
    dailyCapacity: Array<DailySlotCapacityRow & { groupsCount?: number }>;
    upcomingList: AgentUpcomingAppointmentRow[];
  };
  tierProgress: {
    currentTier: string;
    currentRatePerPaxEur: number;
    lifetimePaidPax: number;
    nextTier: string | null;
    nextTierMinPax: number | null;
    nextTierRatePerPaxEur: number;
    paxRemaining: number;
    progressPct: number;
  };
  promoImpact: {
    redemptionsCount: number;
    totalDiscountEur: number;
    avgDiscountPct: number;
    topCodes: Array<{
      id: string;
      code: string;
      redemptions: number;
      discountEur: number;
    }>;
  };
  recentGroups: AgentRecentGroupRow[];
  recentActivities: AgentActivityRow[];
}

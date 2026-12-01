import type {
  DashboardRange,
  PipelineStageRow,
  DestinationStatRow,
  PaymentMethodRow,
  DailySlotCapacityRow,
  DossierStatusType,
} from './admin.types';

export type CorporateBatchStageFilter = 'ALL' | 'DRAFT' | 'PROCESSING' | 'COMPLETED';

export interface CorporateTimeSeriesPoint {
  key: string;
  label: string;
  batches: number;
  employees: number;
  approved: number;
  spendEur: number;
  spendAzn: number;
}

export interface CorporatePackageBreakdownRow {
  packageId: string;
  label: string;
  batches: number;
  employees: number;
  spendEur: number;
  sharePct: number;
  spendSharePct: number;
}

export interface CorporateUpcomingAppointmentRow {
  id: string;
  bookingCode: string | null;
  date: string;
  startTime: string;
  location: string;
  groupSize: number;
  status: string;
  batchCode: string | null;
  batchName: string;
  destination: string;
}

export interface CorporateDepartmentStatRow {
  id: string;
  name: string;
  annualBudget: number;
  spentBudget: number;
  remainingBudget: number;
  percentUsed: number;
  employeeCount: number;
}

export interface CorporatePassportAlertRow {
  id: string;
  name: string;
  department: string;
  passportNumber: string;
  daysRemaining: number;
  status: 'EXPIRED' | 'CRITICAL' | 'WARNING';
}

export interface CorporateRecentBatchRow {
  id: string;
  code: string;
  name: string;
  destination: string;
  countryCode: string;
  travelDate: string | null;
  packageTier: string;
  employeesCount: number;
  docsTotal: number;
  docsVerified: number;
  docsActionRequired: number;
  totalAmountEur: number;
  discountAmountEur: number;
  appliedPromoCode: string | null;
  hasPendingInvoice: boolean;
  paymentStatus: 'PENDING' | 'PAID' | 'REFUNDED' | string;
  dossierStatus: DossierStatusType | string;
  batchStatus: 'DRAFT' | 'PROCESSING' | 'COMPLETED' | string;
  createdAt: string;
}

export interface CorporateActivityRow {
  id: string;
  type: string;
  title: string;
  description: string;
  timestamp: string;
  isPositive: boolean;
}

export interface CorporateDashboardAnalytics {
  meta: {
    range: DashboardRange;
    batchStatus: CorporateBatchStageFilter;
    granularity: 'DAY' | 'WEEK' | 'MONTH';
    eurToAznRate: number;
    generatedAt: string;
    companyName: string;
    totalDirectoryEmployees: number;
    activeVisasCount: number;
  };
  kpis: {
    totalBatches: number;
    totalBatchesDeltaPct: number;
    activeBatchesCount: number;
    totalEmployeesInBatches: number;
    totalEmployeesDeltaPct: number;
    totalDirectoryEmployees: number;
    inProgressDossiersCount: number;
    underReviewCount: number;
    needsCorrectionCount: number;
    pendingDocumentsCount: number;
    actionRequiredDocsCount: number;
    approvalRatePct: number;
    approvedCount: number;
    rejectedCount: number;
    approvedThisMonth: number;
    activeVisasCount: number;
    avgTurnaroundDays: number;
    netSpendEur: number;
    netSpendAzn: number;
    netSpendDeltaPct: number;
    avgBatchValueEur: number;
    allTimeNetSpendEur: number;
    walletBalanceEur: number;
    walletBalanceAzn: number;
    pendingInvoicesCount: number;
    pendingInvoicesEur: number;
    paidInvoicesCount: number;
    promoDiscountsEur: number;
    passportCompliancePct: number;
    passportCriticalCount: number;
    passportWarningCount: number;
    passportExpiredCount: number;
    upcomingAppointmentsCount: number;
    nextAppointmentDate: string | null;
    nextAppointmentDestination: string | null;
  };
  triage: {
    pendingInvoicesCount: number;
    pendingInvoicesEur: number;
    docsNeedingActionCount: number;
    passportAlertsCount: number;
    passportCriticalCount: number;
    passportExpiredCount: number;
    pendingBankSlipsCount: number;
    pendingBankSlipsEur: number;
    submittedToConsulateCount: number;
  };
  timeSeries: CorporateTimeSeriesPoint[];
  packageBreakdown: CorporatePackageBreakdownRow[];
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
    pendingInvoicesCount: number;
    pendingInvoicesEur: number;
    paidInvoicesCount: number;
    paidInvoicesEur: number;
    pendingBankSlipsCount: number;
    pendingBankSlipsEur: number;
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
    upcomingList: CorporateUpcomingAppointmentRow[];
  };
  passportRadar: {
    total: number;
    valid: number;
    warning: number;
    critical: number;
    expired: number;
    unknown: number;
    compliancePct: number;
    urgentAlerts: CorporatePassportAlertRow[];
  };
  departments: CorporateDepartmentStatRow[];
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
  recentBatches: CorporateRecentBatchRow[];
  recentActivities: CorporateActivityRow[];
}

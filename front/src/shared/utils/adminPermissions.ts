import type { AdminPermissionModuleKey, AdminPermissionSet, User } from '../types/auth.types';

export const STAFF_ROLES = ['ADMIN', 'MANAGER', 'OPERATOR'] as const;
export const PORTAL_USER_ROLES = ['INDIVIDUAL', 'AGENT_TUR_OPERATOR', 'CORPORATE_HR'] as const;

export interface AdminPermissionModuleDef {
  key: AdminPermissionModuleKey;
  label: string;
  description: string;
  supportsManage: boolean;
}

export const ADMIN_PERMISSION_MODULES: AdminPermissionModuleDef[] = [
  {
    key: 'dashboard',
    label: 'Dashboard & Analytics',
    description: 'View executive KPI dashboard, revenue trends, pipeline metrics, and operational analytics.',
    supportsManage: false,
  },
  {
    key: 'dossiers',
    label: 'All Dossiers & Consular Review',
    description: 'View dossiers & applicant forms; manage document verification, additional document requests, form edits, and consular decisions.',
    supportsManage: true,
  },
  {
    key: 'destinations',
    label: 'Destinations & VCMS Builder',
    description: 'View destinations, question/document pools & visa offices; create, edit, publish, or rollback country configurations.',
    supportsManage: true,
  },
  {
    key: 'appointments',
    label: 'Appointments & Schedules',
    description: 'View providers, schedules, calendar & bookings; create/publish schedules, generate slots, and reschedule bookings.',
    supportsManage: true,
  },
  {
    key: 'financials',
    label: 'Financials, Wallets & Crons',
    description: 'View payouts, bank receipts, wallets & cron diagnostics; approve/reject slips/payouts and adjust wallets.',
    supportsManage: true,
  },
  {
    key: 'promo_codes',
    label: 'Promo Codes & Reports',
    description: 'View promo codes, analytics, audit history & export reports; create, edit, toggle, or archive promo codes.',
    supportsManage: true,
  },
  {
    key: 'users',
    label: 'Users & Admin Roles',
    description: 'View admin staff & portal users; configure admin roles/permissions and ban/unban portal user accounts.',
    supportsManage: true,
  },
  {
    key: 'audit_logs',
    label: 'Audit & Security Logs',
    description: 'View chronological security, compliance, and administrative audit trail logs.',
    supportsManage: false,
  },
  {
    key: 'settings',
    label: 'System Settings & Pricing',
    description: 'View global system settings & pricing catalog; edit pricing, FX rates, and master configuration data.',
    supportsManage: true,
  },
];

export function isStaffRole(role?: string | null): boolean {
  return STAFF_ROLES.includes(String(role || '').toUpperCase() as any);
}

export function isPortalUserRole(role?: string | null): boolean {
  return PORTAL_USER_ROLES.includes(String(role || '').toUpperCase() as any);
}

export function getDefaultPermissionsForRole(role?: string | null): AdminPermissionSet {
  const norm = String(role || '').toUpperCase();
  if (norm === 'ADMIN') {
    return {
      dashboard: { view: true, manage: false },
      dossiers: { view: true, manage: true },
      destinations: { view: true, manage: true },
      appointments: { view: true, manage: true },
      financials: { view: true, manage: true },
      promo_codes: { view: true, manage: true },
      users: { view: true, manage: true },
      audit_logs: { view: true, manage: false },
      settings: { view: true, manage: true },
    };
  }
  if (norm === 'MANAGER') {
    return {
      dashboard: { view: true, manage: false },
      dossiers: { view: true, manage: true },
      destinations: { view: true, manage: true },
      appointments: { view: true, manage: true },
      financials: { view: true, manage: true },
      promo_codes: { view: true, manage: true },
      users: { view: true, manage: false },
      audit_logs: { view: true, manage: false },
      settings: { view: true, manage: false },
    };
  }
  return {
    dashboard: { view: true, manage: false },
    dossiers: { view: true, manage: true },
    destinations: { view: true, manage: false },
    appointments: { view: true, manage: true },
    financials: { view: false, manage: false },
    promo_codes: { view: false, manage: false },
    users: { view: false, manage: false },
    audit_logs: { view: false, manage: false },
    settings: { view: false, manage: false },
  };
}

export function resolveEffectiveAdminPermissions(
  role?: string | null,
  rawPermissions?: Partial<AdminPermissionSet> | null
): AdminPermissionSet | null {
  if (!isStaffRole(role)) return null;
  if (!rawPermissions || typeof rawPermissions !== 'object') {
    return getDefaultPermissionsForRole(role);
  }
  const result = {} as AdminPermissionSet;
  for (const mod of ADMIN_PERMISSION_MODULES) {
    const entry = rawPermissions[mod.key];
    const manage = mod.supportsManage && Boolean(entry?.manage);
    const view = manage ? true : Boolean(entry?.view);
    result[mod.key] = { view, manage };
  }
  return result;
}

export function hasAdminPermission(
  user: Pick<User, 'role' | 'adminPermissions'> | null | undefined,
  moduleKey: AdminPermissionModuleKey,
  action: 'view' | 'manage' = 'view'
): boolean {
  if (!user || !isStaffRole(user.role)) return false;
  const perms = resolveEffectiveAdminPermissions(user.role, user.adminPermissions || null);
  if (!perms || !perms[moduleKey]) return false;

  const modDef = ADMIN_PERMISSION_MODULES.find((m) => m.key === moduleKey);
  if (action === 'manage') {
    if (!modDef?.supportsManage) return Boolean(perms[moduleKey].view);
    return Boolean(perms[moduleKey].manage);
  }
  return Boolean(perms[moduleKey].view || perms[moduleKey].manage);
}

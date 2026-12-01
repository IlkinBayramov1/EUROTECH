const STAFF_ROLES = ['ADMIN', 'MANAGER', 'OPERATOR'];
const PORTAL_USER_ROLES = ['INDIVIDUAL', 'AGENT_TUR_OPERATOR', 'CORPORATE_HR'];

const ADMIN_PERMISSION_MODULES = [
  {
    key: 'dashboard',
    label: 'Dashboard & Analytics',
    description: 'View executive KPI dashboard, revenue trends, pipeline metrics, and operational analytics.',
    supportsManage: false,
  },
  {
    key: 'dossiers',
    label: 'All Dossiers & Consular Review',
    description: 'Inspect dossiers/applicants (View) and verify documents, request additional documents, edit forms, or issue decisions (Manage/Edit).',
    supportsManage: true,
  },
  {
    key: 'destinations',
    label: 'Destinations & VCMS Builder',
    description: 'View countries, visa types, question/document pools & visa offices (View) and create, edit, publish, or rollback configurations (Manage/Edit).',
    supportsManage: true,
  },
  {
    key: 'appointments',
    label: 'Appointments & Schedules',
    description: 'View appointment providers, schedules, calendar & bookings (View) and generate slots, publish schedules, or reschedule bookings (Manage/Edit).',
    supportsManage: true,
  },
  {
    key: 'financials',
    label: 'Financials, Wallets & Crons',
    description: 'View bank slips, payouts, wallets & cron diagnostics (View) and approve/reject slips/payouts or adjust wallet balances (Manage/Edit).',
    supportsManage: true,
  },
  {
    key: 'promo_codes',
    label: 'Promo Codes & Reports',
    description: 'View promo codes, analytics, audit logs & export reports (View) and create, edit, toggle, or archive promo codes (Manage/Edit).',
    supportsManage: true,
  },
  {
    key: 'users',
    label: 'Users & Admin Roles',
    description: 'View admin staff & portal users (View) and manage admin roles/permissions or ban/unban portal users (Manage/Edit).',
    supportsManage: true,
  },
  {
    key: 'audit_logs',
    label: 'Audit & Security Logs',
    description: 'Inspect chronological security, financial, and administrative audit logs.',
    supportsManage: false,
  },
  {
    key: 'settings',
    label: 'System Settings & Pricing',
    description: 'View global system settings & pricing catalog (View) and modify pricing, FX rates, or master data (Manage/Edit).',
    supportsManage: true,
  },
];

const MODULE_META_MAP = new Map(ADMIN_PERMISSION_MODULES.map((m) => [m.key, m]));

function isStaffRole(role) {
  return STAFF_ROLES.includes(String(role || '').toUpperCase());
}

function isPortalUserRole(role) {
  return PORTAL_USER_ROLES.includes(String(role || '').toUpperCase());
}

function getDefaultPermissionsForRole(role) {
  const normalizedRole = String(role || '').toUpperCase();
  if (!isStaffRole(normalizedRole)) return null;

  if (normalizedRole === 'ADMIN') {
    const all = {};
    for (const mod of ADMIN_PERMISSION_MODULES) {
      all[mod.key] = {
        view: true,
        manage: Boolean(mod.supportsManage),
      };
    }
    return all;
  }

  if (normalizedRole === 'MANAGER') {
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

  // OPERATOR default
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

function normalizeAdminPermissions(rawPermissions, role) {
  if (!isStaffRole(role)) return null;
  if (!rawPermissions || typeof rawPermissions !== 'object' || Array.isArray(rawPermissions)) {
    return getDefaultPermissionsForRole(role);
  }

  const normalized = {};
  for (const mod of ADMIN_PERMISSION_MODULES) {
    const entry = rawPermissions[mod.key];
    const manageRaw = mod.supportsManage && Boolean(entry && typeof entry === 'object' && (entry.manage || entry.edit));
    const viewRaw = Boolean(entry && typeof entry === 'object' && entry.view);
    const effectiveManage = mod.supportsManage ? manageRaw : false;
    const effectiveView = effectiveManage ? true : viewRaw;
    normalized[mod.key] = {
      view: effectiveView,
      manage: effectiveManage,
    };
  }
  return normalized;
}

function resolveEffectiveAdminPermissions(role, adminPermissionsJson) {
  if (!isStaffRole(role)) return null;
  if (adminPermissionsJson === null || adminPermissionsJson === undefined) {
    return getDefaultPermissionsForRole(role);
  }
  return normalizeAdminPermissions(adminPermissionsJson, role);
}

function hasAdminPermission(user, moduleKey, action = 'view') {
  if (!user || !isStaffRole(user.role)) return false;
  if (!MODULE_META_MAP.has(moduleKey)) return false;

  const perms =
    user.adminPermissions && typeof user.adminPermissions === 'object'
      ? user.adminPermissions
      : resolveEffectiveAdminPermissions(user.role, user.adminPermissionsJson);

  if (!perms || !perms[moduleKey]) return false;

  if (action === 'manage' || action === 'edit') {
    const modMeta = MODULE_META_MAP.get(moduleKey);
    if (!modMeta.supportsManage) return Boolean(perms[moduleKey].view);
    return Boolean(perms[moduleKey].manage);
  }

  return Boolean(perms[moduleKey].view || perms[moduleKey].manage);
}

module.exports = {
  STAFF_ROLES,
  PORTAL_USER_ROLES,
  ADMIN_PERMISSION_MODULES,
  isStaffRole,
  isPortalUserRole,
  getDefaultPermissionsForRole,
  normalizeAdminPermissions,
  resolveEffectiveAdminPermissions,
  hasAdminPermission,
};

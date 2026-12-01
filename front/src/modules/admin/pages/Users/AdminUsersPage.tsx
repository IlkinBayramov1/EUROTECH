import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { vcmsApi } from '../../api/vcmsApi';
import { useAuth } from '@/shared/context/AuthContext';
import type { AdminPermissionModuleKey, AdminPermissionSet } from '@/shared/types/auth.types';
import {
  ADMIN_PERMISSION_MODULES,
  getDefaultPermissionsForRole,
  hasAdminPermission,
  resolveEffectiveAdminPermissions,
} from '@/shared/utils/adminPermissions';
import '../../styles/vcms.css';
import './AdminUsersPage.css';

type ActiveTab = 'STAFF' | 'PORTAL_USERS';

interface AdminListUser {
  id: string;
  username?: string | null;
  email: string;
  role: string;
  accountCategory: 'STAFF' | 'PORTAL_USER';
  fullName: string;
  phone?: string | null;
  companyName?: string | null;
  accountStatus: string;
  agentTier?: string | null;
  isVerified?: boolean;
  createdAt?: string;
  adminPermissions: AdminPermissionSet | null;
  hasCustomPermissions: boolean;
  _count?: {
    dossiers?: number;
    appointments?: number;
    groupBatches?: number;
  };
}

interface StaffEditorState {
  mode: 'CREATE' | 'EDIT';
  userId?: string;
  fullName: string;
  email: string;
  phone: string;
  role: 'ADMIN' | 'MANAGER' | 'OPERATOR';
  accountStatus: 'ACTIVE' | 'SUSPENDED';
  password: string;
  permissions: AdminPermissionSet;
  useRoleDefault: boolean;
}

interface ModerationModalState {
  user: AdminListUser;
  action: 'BAN' | 'UNBAN';
  reason: string;
}

const ROLE_META: Record<string, { label: string; className: string }> = {
  ADMIN: { label: 'Executive Admin', className: 'admin' },
  MANAGER: { label: 'Consular Manager', className: 'manager' },
  OPERATOR: { label: 'Visa Officer', className: 'operator' },
  INDIVIDUAL: { label: 'Individual Applicant', className: 'individual' },
  AGENT_TUR_OPERATOR: { label: 'Travel Agent / Tour Op', className: 'agent' },
  CORPORATE_HR: { label: 'Corporate HR', className: 'corporate' },
};

const SHORT_MODULE_LABELS: Record<AdminPermissionModuleKey, string> = {
  dashboard: 'Dashboard',
  dossiers: 'Dossiers',
  destinations: 'Destinations',
  appointments: 'Appointments',
  financials: 'Financials',
  promo_codes: 'Promo Codes',
  users: 'Users & Roles',
  audit_logs: 'Audit Logs',
  settings: 'Settings',
};

function clonePermissions(perms: AdminPermissionSet): AdminPermissionSet {
  const copy = {} as AdminPermissionSet;
  for (const mod of ADMIN_PERMISSION_MODULES) {
    copy[mod.key] = {
      view: Boolean(perms[mod.key]?.view),
      manage: mod.supportsManage ? Boolean(perms[mod.key]?.manage) : false,
    };
  }
  return copy;
}

function buildPresetPermissions(preset: 'FULL' | 'CONSULAR' | 'FINANCE' | 'AUDITOR'): AdminPermissionSet {
  if (preset === 'FULL') {
    return getDefaultPermissionsForRole('ADMIN');
  }
  if (preset === 'CONSULAR') {
    return getDefaultPermissionsForRole('OPERATOR');
  }
  if (preset === 'FINANCE') {
    return {
      dashboard: { view: true, manage: false },
      dossiers: { view: false, manage: false },
      destinations: { view: false, manage: false },
      appointments: { view: false, manage: false },
      financials: { view: true, manage: true },
      promo_codes: { view: true, manage: true },
      users: { view: false, manage: false },
      audit_logs: { view: true, manage: false },
      settings: { view: false, manage: false },
    };
  }
  return {
    dashboard: { view: true, manage: false },
    dossiers: { view: true, manage: false },
    destinations: { view: true, manage: false },
    appointments: { view: true, manage: false },
    financials: { view: true, manage: false },
    promo_codes: { view: true, manage: false },
    users: { view: true, manage: false },
    audit_logs: { view: true, manage: false },
    settings: { view: true, manage: false },
  };
}

function summarizePermissions(perms: AdminPermissionSet | null) {
  if (!perms) return { viewCount: 0, manageCount: 0, totalManageable: 7 };
  let viewCount = 0;
  let manageCount = 0;
  let totalManageable = 0;
  for (const mod of ADMIN_PERMISSION_MODULES) {
    if (mod.supportsManage) totalManageable += 1;
    if (perms[mod.key]?.view) viewCount += 1;
    if (mod.supportsManage && perms[mod.key]?.manage) manageCount += 1;
  }
  return { viewCount, manageCount, totalManageable };
}

export default function AdminUsersPage() {
  const { user: currentUser, refreshUser } = useAuth();
  const canManageUsers = hasAdminPermission(currentUser, 'users', 'manage');
  const [searchParams] = useSearchParams();
  const urlTab = (searchParams.get('tab') || '').toUpperCase();
  const urlSearch = searchParams.get('search') || '';

  const [activeTab, setActiveTab] = useState<ActiveTab>(
    urlTab === 'PORTAL_USERS' ? 'PORTAL_USERS' : 'STAFF'
  );
  const [users, setUsers] = useState<AdminListUser[]>([]);
  const [counts, setCounts] = useState({
    staffCount: 0,
    portalUsersCount: 0,
    bannedPortalUsersCount: 0,
  });
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState(urlSearch);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (urlTab === 'STAFF' || urlTab === 'PORTAL_USERS') {
      setActiveTab(urlTab);
      setRoleFilter('ALL');
      setStatusFilter('ALL');
    }
    if (urlSearch) {
      setSearch(urlSearch);
    }
  }, [urlTab, urlSearch]);

  const [staffModal, setStaffModal] = useState<StaffEditorState | null>(null);
  const [savingStaff, setSavingStaff] = useState(false);

  const [moderationModal, setModerationModal] = useState<ModerationModalState | null>(null);
  const [savingModeration, setSavingModeration] = useState(false);

  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  const notify = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    setTimeout(() => setToast(null), 3800);
  }, []);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res: any = await vcmsApi.listUsers({
        category: activeTab,
        role: roleFilter,
        status: statusFilter,
        search: search.trim(),
      });
      setUsers(res.data?.users || []);
      if (res.data?.counts) {
        setCounts(res.data.counts);
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to load accounts', true);
    } finally {
      setLoading(false);
    }
  }, [activeTab, roleFilter, statusFilter, search, notify]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const handleTabChange = (nextTab: ActiveTab) => {
    if (nextTab === activeTab) return;
    setActiveTab(nextTab);
    setRoleFilter('ALL');
    setStatusFilter('ALL');
  };

  const openCreateStaffModal = () => {
    setStaffModal({
      mode: 'CREATE',
      fullName: '',
      email: '',
      phone: '',
      role: 'OPERATOR',
      accountStatus: 'ACTIVE',
      password: '',
      permissions: getDefaultPermissionsForRole('OPERATOR'),
      useRoleDefault: true,
    });
  };

  const openEditStaffModal = (target: AdminListUser) => {
    const resolved =
      resolveEffectiveAdminPermissions(target.role, target.adminPermissions) ||
      getDefaultPermissionsForRole(target.role);

    setStaffModal({
      mode: 'EDIT',
      userId: target.id,
      fullName: target.fullName || '',
      email: target.email,
      phone: target.phone || '',
      role: (target.role as 'ADMIN' | 'MANAGER' | 'OPERATOR') || 'OPERATOR',
      accountStatus: target.accountStatus === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE',
      password: '',
      permissions: clonePermissions(resolved),
      useRoleDefault: !target.hasCustomPermissions,
    });
  };

  const handleStaffRoleChange = (nextRole: 'ADMIN' | 'MANAGER' | 'OPERATOR') => {
    setStaffModal((prev) => {
      if (!prev) return prev;
      const shouldSyncDefaults = prev.mode === 'CREATE' && prev.useRoleDefault;
      const nextPerms = shouldSyncDefaults ? getDefaultPermissionsForRole(nextRole) : clonePermissions(prev.permissions);
      // Preserve self-protection when editing own account
      if (prev.mode === 'EDIT' && prev.userId === currentUser?.id) {
        nextPerms.users = { view: true, manage: true };
      }
      return {
        ...prev,
        role: nextRole,
        permissions: nextPerms,
      };
    });
  };

  const handleTogglePermission = (moduleKey: AdminPermissionModuleKey, field: 'view' | 'manage', checked: boolean) => {
    if (!canManageUsers) return;
    setStaffModal((prev) => {
      if (!prev) return prev;
      const isEditingSelf = prev.mode === 'EDIT' && prev.userId === currentUser?.id;
      if (isEditingSelf && moduleKey === 'users' && !checked) {
        return prev;
      }

      const modDef = ADMIN_PERMISSION_MODULES.find((m) => m.key === moduleKey);
      const nextPerms = clonePermissions(prev.permissions);
      if (field === 'manage') {
        const allowManage = Boolean(modDef?.supportsManage && checked);
        nextPerms[moduleKey] = {
          view: allowManage ? true : nextPerms[moduleKey].view,
          manage: allowManage,
        };
      } else {
        nextPerms[moduleKey] = {
          view: checked,
          manage: checked ? nextPerms[moduleKey].manage : false,
        };
      }

      return {
        ...prev,
        permissions: nextPerms,
        useRoleDefault: false,
      };
    });
  };

  const applyPermissionPreset = (preset: 'ROLE_DEFAULT' | 'FULL' | 'CONSULAR' | 'FINANCE' | 'AUDITOR') => {
    if (!canManageUsers) return;
    setStaffModal((prev) => {
      if (!prev) return prev;
      const nextPerms =
        preset === 'ROLE_DEFAULT'
          ? getDefaultPermissionsForRole(prev.role)
          : buildPresetPermissions(preset);

      if (prev.mode === 'EDIT' && prev.userId === currentUser?.id) {
        nextPerms.users = { view: true, manage: true };
      }

      return {
        ...prev,
        permissions: clonePermissions(nextPerms),
        useRoleDefault: preset === 'ROLE_DEFAULT',
      };
    });
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffModal || !canManageUsers) return;

    setSavingStaff(true);
    try {
      if (staffModal.mode === 'CREATE') {
        await vcmsApi.createUser({
          fullName: staffModal.fullName.trim(),
          email: staffModal.email.trim(),
          phone: staffModal.phone.trim() || undefined,
          role: staffModal.role,
          password: staffModal.password.trim() || undefined,
          adminPermissions: staffModal.useRoleDefault ? undefined : staffModal.permissions,
        });
        notify(`Admin / Staff account created for ${staffModal.fullName.trim()}`);
      } else if (staffModal.userId) {
        const payload: Record<string, any> = {
          fullName: staffModal.fullName.trim(),
          phone: staffModal.phone.trim(),
          role: staffModal.role,
          accountStatus: staffModal.accountStatus,
        };
        if (staffModal.password.trim()) {
          payload.newPassword = staffModal.password.trim();
        }
        if (staffModal.useRoleDefault) {
          payload.resetPermissionsToRoleDefault = true;
        } else {
          payload.adminPermissions = staffModal.permissions;
        }
        await vcmsApi.updateUser(staffModal.userId, payload);
        if (staffModal.userId === currentUser?.id) {
          await refreshUser();
        }
        notify(`Updated role & permissions for ${staffModal.fullName.trim()}`);
      }
      setStaffModal(null);
      await loadUsers();
    } catch (err: any) {
      notify(err?.message || 'Failed to save staff configuration', true);
    } finally {
      setSavingStaff(false);
    }
  };

  const handleQuickStaffStatus = async (target: AdminListUser) => {
    if (!canManageUsers || target.id === currentUser?.id) return;
    const nextStatus = target.accountStatus === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    try {
      await vcmsApi.updateUser(target.id, { accountStatus: nextStatus });
      await loadUsers();
      notify(
        nextStatus === 'SUSPENDED'
          ? `${target.fullName} suspended and active sessions revoked`
          : `${target.fullName} reactivated`
      );
    } catch (err: any) {
      notify(err?.message || 'Failed to update staff status', true);
    }
  };

  const handleConfirmModeration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moderationModal || !canManageUsers) return;
    setSavingModeration(true);
    try {
      await vcmsApi.moderateUser(moderationModal.user.id, {
        action: moderationModal.action,
        reason: moderationModal.reason.trim() || undefined,
      });
      notify(
        moderationModal.action === 'BAN'
          ? `Portal user ${moderationModal.user.fullName} has been banned and logged out.`
          : `Portal user ${moderationModal.user.fullName} has been unbanned.`
      );
      setModerationModal(null);
      await loadUsers();
    } catch (err: any) {
      notify(err?.message || 'Failed to update portal user status', true);
    } finally {
      setSavingModeration(false);
    }
  };

  const renderStatusPill = (status: string, isPortal: boolean) => {
    if (status === 'SUSPENDED') {
      return <span className="aur-status-pill suspended">{isPortal ? 'Banned' : 'Suspended'}</span>;
    }
    if (status === 'PENDING_PASSWORD') {
      return <span className="aur-status-pill pending">Pending Password</span>;
    }
    return <span className="aur-status-pill active">Active</span>;
  };

  const modalPermSummary = staffModal ? summarizePermissions(staffModal.permissions) : null;
  const isEditingSelf = Boolean(staffModal && staffModal.mode === 'EDIT' && staffModal.userId === currentUser?.id);

  return (
    <div className="vcms-page">
      {toast && <div className={`aur-toast ${toast.isError ? 'error' : ''}`}>{toast.text}</div>}

      {/* Header */}
      <div className="vcms-header">
        <div className="vcms-title-group">
          <h1>
            Users & Admin Roles
            <span className="vcms-badge info">
              {counts.staffCount} Staff / {counts.portalUsersCount} Portal Users
            </span>
          </h1>
          <p>
            Configure internal Admin &amp; Staff roles with granular view/edit permissions separately from read-only
            external Portal User accounts.
          </p>
        </div>

        {canManageUsers && activeTab === 'STAFF' && (
          <button type="button" className="vcms-btn accent" onClick={openCreateStaffModal}>
            + Add Admin / Staff
          </button>
        )}
      </div>

      {/* Summary KPIs */}
      <div className="aur-summary-grid">
        <div className="aur-kpi-card">
          <div>
            <div className="aur-kpi-label">Admin &amp; Staff Accounts</div>
            <div className="aur-kpi-value">{counts.staffCount}</div>
            <div className="aur-kpi-sub">Configurable roles &amp; module permissions</div>
          </div>
          <div className="aur-kpi-icon staff">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
          </div>
        </div>

        <div className="aur-kpi-card">
          <div>
            <div className="aur-kpi-label">Portal Users</div>
            <div className="aur-kpi-value">{counts.portalUsersCount}</div>
            <div className="aur-kpi-sub">Individual, Travel Agent &amp; Corporate HR (read-only)</div>
          </div>
          <div className="aur-kpi-icon portal">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
          </div>
        </div>

        <div className="aur-kpi-card">
          <div>
            <div className="aur-kpi-label">Banned Portal Users</div>
            <div className="aur-kpi-value">{counts.bannedPortalUsersCount}</div>
            <div className="aur-kpi-sub">Suspended accounts blocked from portal access</div>
          </div>
          <div className="aur-kpi-icon banned">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
            </svg>
          </div>
        </div>
      </div>

      {/* Primary Tab Bar: Admin/Staff vs Portal Users */}
      <div className="aur-tabs-bar">
        <div className="aur-tabs" role="tablist" aria-label="Account directory separation">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'STAFF'}
            className={`aur-tab-btn ${activeTab === 'STAFF' ? 'active' : ''}`}
            onClick={() => handleTabChange('STAFF')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            </svg>
            Admin &amp; Staff Roles
            <span className="aur-tab-count">{counts.staffCount}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'PORTAL_USERS'}
            className={`aur-tab-btn ${activeTab === 'PORTAL_USERS' ? 'active' : ''}`}
            onClick={() => handleTabChange('PORTAL_USERS')}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
            Portal Users
            <span className="aur-tab-count">{counts.portalUsersCount}</span>
          </button>
        </div>

        {!canManageUsers && (
          <span className="vcms-badge code">View-Only Access (Manage permission required for changes)</span>
        )}
      </div>

      {/* Context Banner */}
      {activeTab === 'STAFF' ? (
        <div className="aur-policy-banner">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#1d4ed8" strokeWidth="2">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
          <div>
            <strong>Admin &amp; Staff Access Control:</strong> Select exactly which admin sections each staff member can{' '}
            <strong>View</strong> and <strong>Manage / Edit</strong>. Permission changes are enforced live on the backend
            and immediately update navigation access.
          </div>
        </div>
      ) : (
        <div className="aur-policy-banner warning">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth="2">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
          <div>
            <strong>Read-Only Portal Users Policy:</strong> Customer, Travel Agent, and Corporate HR profiles and roles
            cannot be edited from the Admin panel. Only <strong>Ban / Unban</strong> moderation is allowed. Banning an
            account immediately revokes all active login sessions.
          </div>
        </div>
      )}

      {/* Filters Toolbar */}
      <div className="vcms-toolbar">
        <div className="vcms-filters">
          <input
            className="vcms-input"
            style={{ minWidth: 270 }}
            placeholder={
              activeTab === 'STAFF'
                ? 'Search staff name, email, or username...'
                : 'Search portal user name, email, username, or company...'
            }
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          {activeTab === 'STAFF' ? (
            <select className="vcms-select" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
              <option value="ALL">All Staff Roles</option>
              <option value="ADMIN">ADMIN (Executive Admin)</option>
              <option value="MANAGER">MANAGER (Consular Manager)</option>
              <option value="OPERATOR">OPERATOR (Visa Officer)</option>
            </select>
          ) : (
            <select className="vcms-select" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
              <option value="ALL">All Portal User Types</option>
              <option value="INDIVIDUAL">Individual Applicants</option>
              <option value="AGENT_TUR_OPERATOR">Travel Agents / Tour Operators</option>
              <option value="CORPORATE_HR">Corporate HR Accounts</option>
            </select>
          )}

          <select className="vcms-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">{activeTab === 'PORTAL_USERS' ? 'Banned' : 'Suspended'}</option>
            {activeTab === 'PORTAL_USERS' && <option value="PENDING_PASSWORD">Pending Password</option>}
          </select>
        </div>
      </div>

      {/* Main Table */}
      <div className="vcms-card" style={{ padding: 0, overflowX: 'auto' }}>
        {activeTab === 'STAFF' ? (
          <table className="vcms-table">
            <thead>
              <tr>
                <th>Staff Member</th>
                <th>Role</th>
                <th>Permissions Scope (View / Edit)</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="aur-empty-row">
                    Loading admin &amp; staff accounts...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="aur-empty-row">
                    No admin or staff accounts match the selected filters.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const roleMeta = ROLE_META[u.role] || { label: u.role, className: 'operator' };
                  const isSelf = u.id === currentUser?.id;
                  const summary = summarizePermissions(u.adminPermissions);
                  const initials = (u.fullName || u.email || 'A').trim().charAt(0).toUpperCase();

                  return (
                    <tr key={u.id}>
                      <td>
                        <div className="aur-user-cell">
                          <div className="aur-avatar staff">{initials}</div>
                          <div>
                            <div className="aur-user-name">
                              {u.fullName}
                              {isSelf && <span className="aur-you-badge">You</span>}
                            </div>
                            <div className="aur-user-sub">
                              {u.email}
                              {u.phone ? ` · ${u.phone}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td>
                        <div>
                          <span className={`aur-role-pill ${roleMeta.className}`}>{roleMeta.label}</span>
                        </div>
                        <span className={`aur-custom-tag ${u.hasCustomPermissions ? 'custom' : ''}`}>
                          {u.hasCustomPermissions ? 'Custom Permissions' : 'Role Default'}
                        </span>
                      </td>

                      <td>
                        <div className="aur-perm-summary-line">
                          {summary.viewCount}/{ADMIN_PERMISSION_MODULES.length} View &middot; {summary.manageCount}/
                          {summary.totalManageable} Manage
                        </div>
                        <div className="aur-perm-chips">
                          {summary.viewCount === 0 ? (
                            <span className="aur-perm-chip none">No Module Access</span>
                          ) : (
                            ADMIN_PERMISSION_MODULES.filter((m) => u.adminPermissions?.[m.key]?.view).map((m) => {
                              const canEdit = m.supportsManage && Boolean(u.adminPermissions?.[m.key]?.manage);
                              return (
                                <span
                                  key={m.key}
                                  className={`aur-perm-chip ${canEdit ? 'manage' : 'view'}`}
                                  title={
                                    canEdit
                                      ? `${m.label}: View & Manage/Edit`
                                      : `${m.label}: View Only`
                                  }
                                >
                                  {SHORT_MODULE_LABELS[m.key]}
                                  {canEdit ? ' (Edit)' : ' (View)'}
                                </span>
                              );
                            })
                          )}
                        </div>
                      </td>

                      <td>{renderStatusPill(u.accountStatus, false)}</td>

                      <td>
                        <div className="aur-actions-cell">
                          <button
                            type="button"
                            className="aur-btn-primary-outline"
                            onClick={() => openEditStaffModal(u)}
                          >
                            {canManageUsers ? 'Role & Permissions' : 'Inspect Access'}
                          </button>

                          {canManageUsers && !isSelf && (
                            <button
                              type="button"
                              className={
                                u.accountStatus === 'SUSPENDED'
                                  ? 'aur-btn-success-outline'
                                  : 'aur-btn-danger-outline'
                              }
                              onClick={() => handleQuickStaffStatus(u)}
                            >
                              {u.accountStatus === 'SUSPENDED' ? 'Activate' : 'Suspend'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        ) : (
          <table className="vcms-table">
            <thead>
              <tr>
                <th>Portal User &amp; Organization</th>
                <th>Contact (Read-Only)</th>
                <th>Account Type</th>
                <th>Status</th>
                <th>Activity</th>
                <th>Moderation</th>
              </tr>
            </thead>
            <tbody>
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="aur-empty-row">
                    Loading portal users...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="aur-empty-row">
                    No portal users match the selected filters.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const roleMeta = ROLE_META[u.role] || { label: u.role, className: 'individual' };
                  const initials = (u.fullName || u.email || 'U').trim().charAt(0).toUpperCase();
                  const isBanned = u.accountStatus === 'SUSPENDED';

                  return (
                    <tr key={u.id}>
                      <td>
                        <div className="aur-user-cell">
                          <div className="aur-avatar portal">{initials}</div>
                          <div>
                            <div className="aur-user-name">{u.fullName}</div>
                            <div className="aur-user-sub">
                              {u.companyName ? `${u.companyName} · ` : ''}
                              {u.username || u.id.slice(0, 8)}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td>
                        <div style={{ fontWeight: 500, color: '#0f172a' }}>{u.email}</div>
                        <div className="aur-user-sub">{u.phone || 'No phone on file'}</div>
                      </td>

                      <td>
                        <span className={`aur-role-pill ${roleMeta.className}`}>{roleMeta.label}</span>
                      </td>

                      <td>{renderStatusPill(u.accountStatus, true)}</td>

                      <td>
                        <span className="vcms-badge info">{u._count?.dossiers || 0} Dossiers</span>{' '}
                        <span className="vcms-badge code">{u._count?.appointments || 0} Bookings</span>
                        {(u._count?.groupBatches || 0) > 0 && (
                          <>
                            {' '}
                            <span className="vcms-badge code">{u._count?.groupBatches} Groups</span>
                          </>
                        )}
                      </td>

                      <td>
                        {canManageUsers ? (
                          isBanned ? (
                            <button
                              type="button"
                              className="aur-btn-success-outline"
                              onClick={() =>
                                setModerationModal({
                                  user: u,
                                  action: 'UNBAN',
                                  reason: '',
                                })
                              }
                            >
                              Unban User
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="aur-btn-danger-outline"
                              onClick={() =>
                                setModerationModal({
                                  user: u,
                                  action: 'BAN',
                                  reason: '',
                                })
                              }
                            >
                              Ban User
                            </button>
                          )
                        ) : (
                          <span className="aur-user-sub">Read-only</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        )}
      </div>

      {/* Modal 1: Create / Edit Admin Staff Role & Granular Permissions */}
      {staffModal && (
        <div className="vcms-modal-backdrop" onClick={() => !savingStaff && setStaffModal(null)}>
          <div className="vcms-modal aur-modal-wide" onClick={(e) => e.stopPropagation()}>
            <div className="aur-modal-header">
              <div>
                <h2>
                  {staffModal.mode === 'CREATE'
                    ? 'Create Admin / Staff Account'
                    : canManageUsers
                      ? `Configure Role & Permissions — ${staffModal.fullName}`
                      : `Inspect Admin Permissions — ${staffModal.fullName}`}
                </h2>
                <p>
                  Assign an internal staff role and explicitly choose which modules this admin can view or modify.
                </p>
              </div>
              <button
                type="button"
                className="vcms-btn sm secondary"
                onClick={() => setStaffModal(null)}
                disabled={savingStaff}
                aria-label="Close modal"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleSaveStaff} style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
              <div className="aur-modal-body">
                <div className="vcms-form-grid">
                  <div className="vcms-field">
                    <label>Full Name *</label>
                    <input
                      className="vcms-input"
                      required
                      disabled={!canManageUsers}
                      value={staffModal.fullName}
                      onChange={(e) => setStaffModal({ ...staffModal, fullName: e.target.value })}
                    />
                  </div>

                  <div className="vcms-field">
                    <label>Email *</label>
                    <input
                      type="email"
                      className="vcms-input"
                      required
                      disabled={staffModal.mode === 'EDIT' || !canManageUsers}
                      value={staffModal.email}
                      onChange={(e) => setStaffModal({ ...staffModal, email: e.target.value })}
                    />
                  </div>

                  <div className="vcms-field">
                    <label>Admin / Staff Role *</label>
                    <select
                      className="vcms-select"
                      disabled={!canManageUsers}
                      value={staffModal.role}
                      onChange={(e) => handleStaffRoleChange(e.target.value as 'ADMIN' | 'MANAGER' | 'OPERATOR')}
                    >
                      <option value="ADMIN">ADMIN (Executive Administrator)</option>
                      <option value="MANAGER">MANAGER (Consular Manager)</option>
                      <option value="OPERATOR">OPERATOR (Visa Processing Officer)</option>
                    </select>
                  </div>

                  <div className="vcms-field">
                    <label>Phone</label>
                    <input
                      className="vcms-input"
                      disabled={!canManageUsers}
                      placeholder="+994 50 000 00 00"
                      value={staffModal.phone}
                      onChange={(e) => setStaffModal({ ...staffModal, phone: e.target.value })}
                    />
                  </div>

                  <div className="vcms-field">
                    <label>{staffModal.mode === 'CREATE' ? 'Password (Optional)' : 'Reset Password (Optional)'}</label>
                    <input
                      type="password"
                      className="vcms-input"
                      disabled={!canManageUsers}
                      placeholder={
                        staffModal.mode === 'CREATE' ? 'Default: EuroTech2026!' : 'Leave blank to keep existing'
                      }
                      value={staffModal.password}
                      onChange={(e) => setStaffModal({ ...staffModal, password: e.target.value })}
                    />
                  </div>

                  {staffModal.mode === 'EDIT' && (
                    <div className="vcms-field">
                      <label>Account Status</label>
                      <select
                        className="vcms-select"
                        disabled={!canManageUsers || isEditingSelf}
                        value={staffModal.accountStatus}
                        onChange={(e) =>
                          setStaffModal({
                            ...staffModal,
                            accountStatus: e.target.value as 'ACTIVE' | 'SUSPENDED',
                          })
                        }
                      >
                        <option value="ACTIVE">ACTIVE</option>
                        <option value="SUSPENDED">SUSPENDED</option>
                      </select>
                    </div>
                  )}
                </div>

                {/* Granular Module Permissions Matrix */}
                <div className="aur-section-heading">
                  <h3>Module Access &amp; Edit Permissions</h3>
                  <div className="aur-presets-bar">
                    <button
                      type="button"
                      className="aur-preset-btn"
                      disabled={!canManageUsers}
                      onClick={() => applyPermissionPreset('ROLE_DEFAULT')}
                    >
                      Role Default
                    </button>
                    <button
                      type="button"
                      className="aur-preset-btn"
                      disabled={!canManageUsers}
                      onClick={() => applyPermissionPreset('FULL')}
                    >
                      Full Access
                    </button>
                    <button
                      type="button"
                      className="aur-preset-btn"
                      disabled={!canManageUsers}
                      onClick={() => applyPermissionPreset('CONSULAR')}
                    >
                      Consular Officer
                    </button>
                    <button
                      type="button"
                      className="aur-preset-btn"
                      disabled={!canManageUsers}
                      onClick={() => applyPermissionPreset('FINANCE')}
                    >
                      Finance &amp; Promos
                    </button>
                    <button
                      type="button"
                      className="aur-preset-btn"
                      disabled={!canManageUsers}
                      onClick={() => applyPermissionPreset('AUDITOR')}
                    >
                      Read-Only Auditor
                    </button>
                  </div>
                </div>

                <div className="aur-matrix-wrap">
                  <table className="aur-matrix-table">
                    <thead>
                      <tr>
                        <th>Admin Section</th>
                        <th className="center">View Access</th>
                        <th className="center">Manage / Edit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ADMIN_PERMISSION_MODULES.map((mod) => {
                        const entry = staffModal.permissions[mod.key] || { view: false, manage: false };
                        const lockSelfUsers = isEditingSelf && mod.key === 'users';

                        return (
                          <tr key={mod.key}>
                            <td>
                              <div className="aur-mod-title">
                                {mod.label}
                                {lockSelfUsers && <span className="aur-lock-pill">Self-Protected</span>}
                              </div>
                              <div className="aur-mod-desc">{mod.description}</div>
                            </td>

                            <td className="center">
                              <label
                                className={`aur-switch ${!canManageUsers || lockSelfUsers ? 'disabled' : ''}`}
                                aria-label={`Toggle view permission for ${mod.label}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={Boolean(entry.view)}
                                  disabled={!canManageUsers || lockSelfUsers}
                                  onChange={(e) => handleTogglePermission(mod.key, 'view', e.target.checked)}
                                />
                                <span className="aur-switch-track">
                                  <span className="aur-switch-thumb" />
                                </span>
                              </label>
                            </td>

                            <td className="center">
                              {mod.supportsManage ? (
                                <label
                                  className={`aur-switch manage ${!canManageUsers || lockSelfUsers ? 'disabled' : ''}`}
                                  aria-label={`Toggle manage permission for ${mod.label}`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={Boolean(entry.manage)}
                                    disabled={!canManageUsers || lockSelfUsers}
                                    onChange={(e) => handleTogglePermission(mod.key, 'manage', e.target.checked)}
                                  />
                                  <span className="aur-switch-track">
                                    <span className="aur-switch-thumb" />
                                  </span>
                                </label>
                              ) : (
                                <span className="aur-na-pill">View Only</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="aur-modal-footer">
                <div style={{ fontSize: '0.82rem', color: '#475569', fontWeight: 600 }}>
                  {modalPermSummary && (
                    <>
                      Selected: <strong>{modalPermSummary.viewCount}/9 View</strong> &middot;{' '}
                      <strong>
                        {modalPermSummary.manageCount}/{modalPermSummary.totalManageable} Manage / Edit
                      </strong>{' '}
                      ({staffModal.useRoleDefault ? 'Role Default' : 'Custom Matrix'})
                    </>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    className="vcms-btn secondary"
                    onClick={() => setStaffModal(null)}
                    disabled={savingStaff}
                  >
                    {canManageUsers ? 'Cancel' : 'Close'}
                  </button>
                  {canManageUsers && (
                    <button type="submit" className="vcms-btn accent" disabled={savingStaff}>
                      {savingStaff
                        ? 'Saving...'
                        : staffModal.mode === 'CREATE'
                          ? 'Create Staff Account'
                          : 'Save Role & Permissions'}
                    </button>
                  )}
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Portal User Ban / Unban Confirmation Modal */}
      {moderationModal && (
        <div className="vcms-modal-backdrop" onClick={() => !savingModeration && setModerationModal(null)}>
          <div className="vcms-modal aur-modal-narrow" onClick={(e) => e.stopPropagation()}>
            <div className="aur-modal-header">
              <div>
                <h2>
                  {moderationModal.action === 'BAN' ? 'Ban Portal User Account' : 'Unban Portal User Account'}
                </h2>
                <p>
                  {moderationModal.action === 'BAN'
                    ? 'The user will be blocked from signing in and all active sessions will be terminated immediately.'
                    : 'This will restore active portal sign-in access for the user.'}
                </p>
              </div>
              <button
                type="button"
                className="vcms-btn sm secondary"
                onClick={() => setModerationModal(null)}
                disabled={savingModeration}
                aria-label="Close modal"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleConfirmModeration}>
              <div className="aur-modal-body">
                <div className="aur-target-summary">
                  <div className="aur-target-summary-row">
                    <span>Full Name</span>
                    <span>{moderationModal.user.fullName}</span>
                  </div>
                  <div className="aur-target-summary-row">
                    <span>Email</span>
                    <span>{moderationModal.user.email}</span>
                  </div>
                  <div className="aur-target-summary-row">
                    <span>Account Type</span>
                    <span>{ROLE_META[moderationModal.user.role]?.label || moderationModal.user.role}</span>
                  </div>
                </div>

                <div className="vcms-field">
                  <label>
                    {moderationModal.action === 'BAN'
                      ? 'Ban Reason (Optional — recorded in Audit Logs)'
                      : 'Reactivation Note (Optional — recorded in Audit Logs)'}
                  </label>
                  <textarea
                    className="vcms-input"
                    rows={3}
                    placeholder={
                      moderationModal.action === 'BAN'
                        ? 'e.g. Fraudulent document upload or policy violation...'
                        : 'e.g. Identity re-verified by compliance desk...'
                    }
                    value={moderationModal.reason}
                    onChange={(e) =>
                      setModerationModal({
                        ...moderationModal,
                        reason: e.target.value,
                      })
                    }
                  />
                </div>
              </div>

              <div className="aur-modal-footer">
                <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Profile &amp; role remain read-only</span>
                <div style={{ display: 'flex', gap: 10 }}>
                  <button
                    type="button"
                    className="vcms-btn secondary"
                    onClick={() => setModerationModal(null)}
                    disabled={savingModeration}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={
                      moderationModal.action === 'BAN' ? 'aur-btn-danger-outline' : 'aur-btn-success-outline'
                    }
                    style={{ padding: '9px 16px' }}
                    disabled={savingModeration}
                  >
                    {savingModeration
                      ? 'Applying...'
                      : moderationModal.action === 'BAN'
                        ? 'Confirm Ban User'
                        : 'Confirm Unban User'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

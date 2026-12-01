import React from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '@/shared/context/AuthContext';
import type { AdminPermissionModuleKey, User } from '@/shared/types/auth.types';
import { ADMIN_PERMISSION_MODULES, hasAdminPermission } from '@/shared/utils/adminPermissions';

const MODULE_ROUTES: Record<AdminPermissionModuleKey, string> = {
  dashboard: '/admin',
  dossiers: '/admin/dossiers',
  destinations: '/admin/destinations',
  appointments: '/admin/appointments',
  financials: '/admin/financials',
  promo_codes: '/admin/promo-codes',
  users: '/admin/users',
  audit_logs: '/admin/audit-logs',
  settings: '/admin/settings',
};

export function getFirstAllowedAdminRoute(user: User | null | undefined): string | null {
  for (const mod of ADMIN_PERMISSION_MODULES) {
    if (hasAdminPermission(user, mod.key, 'view')) {
      return MODULE_ROUTES[mod.key];
    }
  }
  return null;
}

interface AdminPermissionGuardProps {
  module: AdminPermissionModuleKey;
  action?: 'view' | 'manage';
  redirectOnDeny?: boolean;
  children: React.ReactNode;
}

export const AdminPermissionGuard: React.FC<AdminPermissionGuardProps> = ({
  module,
  action = 'view',
  redirectOnDeny = false,
  children,
}) => {
  const { user } = useAuth();
  const navigate = useNavigate();

  if (hasAdminPermission(user, module, action)) {
    return <>{children}</>;
  }

  const fallbackRoute = getFirstAllowedAdminRoute(user);
  if (redirectOnDeny && fallbackRoute && fallbackRoute !== MODULE_ROUTES[module]) {
    return <Navigate to={fallbackRoute} replace />;
  }

  const modDef = ADMIN_PERMISSION_MODULES.find((m) => m.key === module);

  return (
    <div style={{ padding: '48px 24px', maxWidth: 640, margin: '40px auto' }}>
      <div
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: 16,
          padding: '32px 28px',
          textAlign: 'center',
          boxShadow: '0 8px 24px rgba(15, 23, 42, 0.06)',
        }}
      >
        <div
          style={{
            width: 52,
            height: 52,
            borderRadius: 14,
            background: '#fef2f2',
            color: '#dc2626',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 16,
          }}
        >
          <svg
            width="26"
            height="26"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </div>
        <h2 style={{ margin: '0 0 8px 0', fontSize: '1.25rem', fontWeight: 700, color: '#0f172a' }}>
          Access Restricted
        </h2>
        <p style={{ margin: '0 0 20px 0', fontSize: '0.92rem', color: '#475569', lineHeight: 1.55 }}>
          Your admin account does not have permission to access{' '}
          <strong>{modDef ? modDef.label : module}</strong>. Contact an Executive Administrator to update your
          role permissions.
        </p>
        {fallbackRoute && (
          <button
            type="button"
            onClick={() => navigate(fallbackRoute)}
            style={{
              background: '#0f172a',
              color: '#ffffff',
              border: 'none',
              borderRadius: 10,
              padding: '10px 18px',
              fontSize: '0.88rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Go to Allowed Workspace
          </button>
        )}
      </div>
    </div>
  );
};

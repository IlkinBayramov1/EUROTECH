import React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '@/shared/context/AuthContext';
import { EuroTechLogo } from '@/shared/components/icons/Icons';
import { hasAdminPermission } from '@/shared/utils/adminPermissions';
import { getFirstAllowedAdminRoute } from '@/modules/admin/components/AdminPermissionGuard';
import AdminGlobalSearch from './AdminGlobalSearch';
import './AdminLayout.css';

export default function AdminLayout() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  const canViewDashboard = hasAdminPermission(user, 'dashboard', 'view');
  const canViewDossiers = hasAdminPermission(user, 'dossiers', 'view');
  const canViewDestinations = hasAdminPermission(user, 'destinations', 'view');
  const canViewAppointments = hasAdminPermission(user, 'appointments', 'view');
  const canViewFinancials = hasAdminPermission(user, 'financials', 'view');
  const canViewPromoCodes = hasAdminPermission(user, 'promo_codes', 'view');
  const canViewUsers = hasAdminPermission(user, 'users', 'view');
  const canViewAuditLogs = hasAdminPermission(user, 'audit_logs', 'view');
  const canViewSettings = hasAdminPermission(user, 'settings', 'view');

  const canGlobalSearch =
    canViewDossiers || canViewAppointments || canViewUsers || canViewPromoCodes || canViewDestinations;

  const hasConsularGroup =
    canViewDashboard ||
    canViewDossiers ||
    canViewDestinations ||
    canViewAppointments ||
    canViewFinancials ||
    canViewPromoCodes;
  const hasSystemGroup = canViewUsers || canViewAuditLogs || canViewSettings;

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  const handleBrandClick = () => {
    const landing = getFirstAllowedAdminRoute(user);
    navigate(landing || '/admin');
  };

  const displayName = user?.fullName || 'Consular Officer';
  const roleLabel = user?.role === 'ADMIN' ? 'Executive Administrator' : user?.role === 'OPERATOR' ? 'Visa Processing Officer' : 'Consular Manager';
  const avatarLetter = (displayName.trim()[0] || 'A').toUpperCase();

  return (
    <div className="admin-layout">
      {/* --- ADMIN CONSULAR SIDEBAR --- */}
      <aside className="admin-sidebar">
        <div className="admin-brand" onClick={handleBrandClick}>
          <EuroTechLogo size={32} subtitle="Consular & Admin Desk" theme="light" />
        </div>

        <div className="admin-status-pill">
          <span className="status-dot"></span>
          <span className="status-text">Consular Desk Active</span>
        </div>

        <nav className="admin-nav">
          {hasConsularGroup && <p className="admin-nav-label">CONSULAR OPERATIONS</p>}

          {canViewDashboard && (
            <NavLink to="/admin" end className={({ isActive }) => `admin-nav-item ${isActive ? 'active' : ''}`}>
              <span className="admin-nav-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="7" height="9"/>
                  <rect x="14" y="3" width="7" height="5"/>
                  <rect x="14" y="12" width="7" height="9"/>
                  <rect x="3" y="16" width="7" height="5"/>
                </svg>
              </span>
              Dashboard
            </NavLink>
          )}

          {canViewDossiers && (
            <NavLink to="/admin/dossiers" className={({ isActive }) => `admin-nav-item ${isActive ? 'active' : ''}`}>
              <span className="admin-nav-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                  <line x1="12" y1="11" x2="12" y2="17"/>
                  <line x1="9" y1="14" x2="15" y2="14"/>
                </svg>
              </span>
              All Dossiers
            </NavLink>
          )}

          {canViewDestinations && (
            <NavLink to="/admin/destinations" className={({ isActive }) => `admin-nav-item ${isActive ? 'active' : ''}`}>
              <span className="admin-nav-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10"/>
                  <line x1="2" y1="12" x2="22" y2="12"/>
                  <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
                </svg>
              </span>
              Destinations
            </NavLink>
          )}

          {canViewAppointments && (
            <NavLink to="/admin/appointments" className={({ isActive }) => `admin-nav-item ${isActive ? 'active' : ''}`}>
              <span className="admin-nav-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                  <line x1="16" y1="2" x2="16" y2="6"/>
                  <line x1="8" y1="2" x2="8" y2="6"/>
                  <line x1="3" y1="10" x2="21" y2="10"/>
                </svg>
              </span>
              Appointments
            </NavLink>
          )}

          {canViewFinancials && (
            <NavLink to="/admin/financials" className={({ isActive }) => `admin-nav-item ${isActive ? 'active' : ''}`}>
              <span className="admin-nav-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="5" width="20" height="14" rx="2" ry="2"/>
                  <line x1="2" y1="10" x2="22" y2="10"/>
                </svg>
              </span>
              Financials & Crons
            </NavLink>
          )}

          {canViewPromoCodes && (
            <NavLink to="/admin/promo-codes" className={({ isActive }) => `admin-nav-item ${isActive ? 'active' : ''}`}>
              <span className="admin-nav-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/>
                  <line x1="7" y1="7" x2="7.01" y2="7"/>
                </svg>
              </span>
              Promo Codes
            </NavLink>
          )}

          {hasSystemGroup && (
            <p className="admin-nav-label" style={{ marginTop: hasConsularGroup ? '20px' : '0' }}>
              SYSTEM & SECURITY
            </p>
          )}

          {canViewUsers && (
            <NavLink to="/admin/users" className={({ isActive }) => `admin-nav-item ${isActive ? 'active' : ''}`}>
              <span className="admin-nav-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                  <circle cx="9" cy="7" r="4"/>
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                  <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                </svg>
              </span>
              Users & Roles
            </NavLink>
          )}

          {canViewAuditLogs && (
            <NavLink to="/admin/audit-logs" className={({ isActive }) => `admin-nav-item ${isActive ? 'active' : ''}`}>
              <span className="admin-nav-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                  <line x1="12" y1="8" x2="12" y2="12"/>
                  <line x1="12" y1="16" x2="12.01" y2="16"/>
                </svg>
              </span>
              Audit & Security Logs
            </NavLink>
          )}

          {canViewSettings && (
            <NavLink to="/admin/settings" className={({ isActive }) => `admin-nav-item ${isActive ? 'active' : ''}`}>
              <span className="admin-nav-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="3"/>
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                </svg>
              </span>
              System Settings
            </NavLink>
          )}
        </nav>

        <div className="admin-sidebar-footer">
          <div className="admin-profile">
            <div className="admin-avatar">
              {avatarLetter}
            </div>
            <div className="admin-info">
              <h4 title={displayName}>{displayName}</h4>
              <span>{roleLabel}</span>
            </div>
          </div>
          <button className="admin-logout-btn" onClick={handleLogout} title="Sign Out">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
              <polyline points="16 17 21 12 16 7"/>
              <line x1="21" y1="12" x2="9" y2="12"/>
            </svg>
          </button>
        </div>
      </aside>

      {/* --- ADMIN MAIN CONTENT --- */}
      <div className="admin-main">
        <header className="admin-topbar">
          {canGlobalSearch ? (
            <AdminGlobalSearch canViewDossiers={canViewDossiers} />
          ) : (
            <div />
          )}

          <div className="admin-topbar-actions">
            <div className="admin-center-badge">
              <span>Central Review Hub</span>
            </div>

            {canViewDossiers && (
              <button className="admin-btn-dossiers" onClick={() => navigate('/admin/dossiers')}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                  <polyline points="14 2 14 8 20 8"/>
                  <line x1="16" y1="13" x2="8" y2="13"/>
                  <line x1="16" y1="17" x2="8" y2="17"/>
                </svg>
                Review Desk
              </button>
            )}

            <div className="admin-action-item" onClick={() => navigate('/')} title="Switch Portal">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                <polyline points="15 3 21 3 21 9"/>
                <line x1="10" y1="14" x2="21" y2="3"/>
              </svg>
            </div>
          </div>
        </header>

        <main className="admin-content-area">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

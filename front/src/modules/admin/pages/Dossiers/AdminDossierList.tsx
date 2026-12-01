import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { adminService } from '@/shared/api/services/admin.service';
import type { AdminDossier } from '@/shared/types/admin.types';
import './AdminDossierList.css';

export default function AdminDossierList() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // URL Query Param state synchronization
  const urlStatus = searchParams.get('status') || 'ALL';
  const urlPortal = searchParams.get('portalType') || 'ALL';
  const urlSearch = searchParams.get('search') || '';
  const urlPage = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  const [statusFilter, setStatusFilter] = useState<string>(urlStatus);
  const [portalFilter, setPortalFilter] = useState<string>(urlPortal);
  const [searchQuery, setSearchQuery] = useState<string>(urlSearch);
  const [debouncedSearch, setDebouncedSearch] = useState<string>(urlSearch);
  const [currentPage, setCurrentPage] = useState<number>(urlPage);

  const [dossiers, setDossiers] = useState<AdminDossier[]>([]);
  const [expandedRosterIds, setExpandedRosterIds] = useState<Record<string, boolean>>({});
  const [totalCount, setTotalCount] = useState<number>(0);
  const [totalPages, setTotalPages] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(10);
  const [loading, setLoading] = useState<boolean>(true);

  // Sync local filters whenever URL query params change (e.g. Global Topbar Search while already on /admin/dossiers)
  useEffect(() => {
    setStatusFilter(urlStatus);
    setPortalFilter(urlPortal);
    setSearchQuery(urlSearch);
    setDebouncedSearch(urlSearch);
    setCurrentPage(urlPage);
  }, [urlStatus, urlPortal, urlSearch, urlPage]);

  // Debounce direct typing in the local search input and always reset to page 1
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = searchQuery.trim();
      setDebouncedSearch((prev) => {
        if (prev !== next) {
          setCurrentPage(1);
        }
        return next;
      });
    }, 240);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const fetchDossiers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminService.getAllDossiers({
        status: statusFilter,
        portalType: portalFilter,
        search: debouncedSearch || undefined,
        page: currentPage,
        limit: pageSize,
      });

      if (res.data) {
        const loadedDossiers = res.data.dossiers || [];
        setDossiers(loadedDossiers);
        setTotalCount(res.data.total || 0);
        setTotalPages(res.data.totalPages || 1);

        // Auto-expand group roster when search matched a specific applicant inside a group/multi-applicant dossier
        if (debouncedSearch) {
          const autoExpanded: Record<string, boolean> = {};
          for (const d of loadedDossiers) {
            const matchedIds = Array.isArray(d.matchedApplicantIds) ? d.matchedApplicantIds : [];
            const isMulti = (d.applicants?.length || 0) > 1 || d.portalType !== 'INDIVIDUAL';
            if (isMulti && matchedIds.length > 0) {
              autoExpanded[d.id] = true;
            }
          }
          setExpandedRosterIds((prev) => ({ ...prev, ...autoExpanded }));
        }
      }
    } catch (err) {
      console.warn('Failed to fetch dossiers for admin:', err);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, portalFilter, debouncedSearch, currentPage, pageSize]);

  useEffect(() => {
    fetchDossiers();
  }, [fetchDossiers]);

  // Update query params on filter change
  const handleFilterApply = (newStatus: string, newPortal: string, newSearch: string) => {
    const trimmedSearch = newSearch.trim();
    setStatusFilter(newStatus);
    setPortalFilter(newPortal);
    setSearchQuery(newSearch);
    setDebouncedSearch(trimmedSearch);
    setCurrentPage(1);

    const params: Record<string, string> = {};
    if (newStatus !== 'ALL') params.status = newStatus;
    if (newPortal !== 'ALL') params.portalType = newPortal;
    if (trimmedSearch) params.search = trimmedSearch;
    setSearchParams(params);
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'EUR' }).format(amount);
  };

  const getStatusBadgeClass = (status: string) => {
    switch (status) {
      case 'APPROVED': return 'badge-approved';
      case 'REJECTED': return 'badge-rejected';
      case 'UNDER_REVIEW': return 'badge-review';
      case 'NEEDS_CORRECTION': return 'badge-warning';
      case 'SUBMITTED_TO_CONSULATE': return 'badge-consulate';
      default: return 'badge-received';
    }
  };

  const getPortalBadge = (portalType: string) => {
    switch (portalType) {
      case 'GROUP_AGENT': return <span className="admin-tag tag-agent">Agency Group</span>;
      case 'CORPORATE': return <span className="admin-tag tag-corp">Corporate</span>;
      default: return <span className="admin-tag tag-client">Individual</span>;
    }
  };

  return (
    <div className="admin-dossier-list-view">
      {/* --- PAGE HEADER --- */}
      <div className="dossiers-header">
        <div>
          <h1 className="dossiers-title">Dossier Registry & Verification Hub</h1>
          <p className="dossiers-subtitle">
            Search, filter, and inspect visa applications across all consular jurisdictions.
          </p>
        </div>
        <div className="dossiers-header-meta">
          <span className="count-pill">
            <strong>{totalCount}</strong> Total Registered Dossiers
          </span>
        </div>
      </div>

      {/* --- FILTER CONTROLS BAR --- */}
      <div className="dossiers-filter-bar">
        {/* Search */}
        <div className="filter-search-box">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8"/>
            <line x1="21" y1="21" x2="16.65" y2="16.65"/>
          </svg>
          <input
            type="text"
            placeholder="Search dossier code, passport, applicant name..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                handleFilterApply(statusFilter, portalFilter, searchQuery);
              }
            }}
          />
          {searchQuery && (
            <button className="clear-search-btn" onClick={() => handleFilterApply(statusFilter, portalFilter, '')}>
              ×
            </button>
          )}
        </div>

        {/* Portal Filter */}
        <div className="filter-select-group">
          <label>Portal Channel:</label>
          <select 
            value={portalFilter} 
            onChange={(e) => handleFilterApply(statusFilter, e.target.value, searchQuery)}
          >
            <option value="ALL">All Channels</option>
            <option value="INDIVIDUAL">Individual (B2C)</option>
            <option value="GROUP_AGENT">Agency Groups (B2B)</option>
            <option value="CORPORATE">Corporate HR (B2B)</option>
          </select>
        </div>

        {/* Status Filter */}
        <div className="filter-select-group">
          <label>Consular Status:</label>
          <select 
            value={statusFilter} 
            onChange={(e) => handleFilterApply(e.target.value, portalFilter, searchQuery)}
          >
            <option value="ALL">All Statuses</option>
            <option value="RECEIVED">Received</option>
            <option value="UNDER_REVIEW">Under Review</option>
            <option value="NEEDS_CORRECTION">Needs Correction</option>
            <option value="SUBMITTED_TO_CONSULATE">Submitted to Consulate</option>
            <option value="APPROVED">Approved (Visa Issued)</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </div>

        {/* Reset */}
        {(statusFilter !== 'ALL' || portalFilter !== 'ALL' || searchQuery) && (
          <button 
            className="btn-reset-filters"
            onClick={() => handleFilterApply('ALL', 'ALL', '')}
          >
            Reset Filters
          </button>
        )}
      </div>

      {/* --- TABLE CONTENT --- */}
      <div className="dossiers-table-panel">
        {loading ? (
          <div className="dossiers-loading">
            <div className="spinner"></div>
            <span>Fetching consular records from database...</span>
          </div>
        ) : dossiers.length === 0 ? (
          <div className="dossiers-empty">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <line x1="8" y1="15" x2="16" y2="15"/>
              <line x1="9" y1="9" x2="9.01" y2="9"/>
              <line x1="15" y1="9" x2="15.01" y2="9"/>
            </svg>
            <h3>No matching dossiers found</h3>
            <p>Try adjusting your search query or filter criteria.</p>
            <button className="btn-action-primary" onClick={() => handleFilterApply('ALL', 'ALL', '')}>
              Clear All Filters
            </button>
          </div>
        ) : (
          <div className="admin-table-container">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Dossier Code</th>
                  <th>Applicants / Group Roster</th>
                  <th>Passports</th>
                  <th>Destination &amp; Category</th>
                  <th>Channel</th>
                  <th>Appointment</th>
                  <th>Fee</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {dossiers.map((d) => {
                  const allApplicants = Array.isArray(d.applicants) ? d.applicants : [];
                  const matchedIdSet = new Set(Array.isArray(d.matchedApplicantIds) ? d.matchedApplicantIds : []);
                  const primaryApplicant =
                    allApplicants.find((a) => a.familyRole === 'PRIMARY') || allApplicants[0];
                  const isGroupOrCorp =
                    d.portalType === 'GROUP_AGENT' || d.portalType === 'CORPORATE' || Boolean(d.groupBatch);
                  const isRosterExpanded = Boolean(expandedRosterIds[d.id]);
                  const inlineApplicants = allApplicants.slice(0, 5);
                  const hiddenApplicantsCount = Math.max(0, allApplicants.length - inlineApplicants.length);
                  const matchedPassportApplicant =
                    allApplicants.find((a) => matchedIdSet.has(a.id)) || primaryApplicant;
                  const passportNum = matchedPassportApplicant?.passportNumber || d.user?.phone || '-';
                  const extraPassportsCount = Math.max(0, allApplicants.length - 1);
                  const appointmentStr = d.appointmentDate
                    ? new Date(d.appointmentDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                    : d.appointments?.[0]?.timeSlot?.date
                      ? new Date(d.appointments[0].timeSlot.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
                      : 'Not Booked';

                  return (
                    <React.Fragment key={d.id}>
                      <tr
                        className="table-row-hover"
                        onClick={() => navigate(`/admin/dossiers/${d.id}`)}
                      >
                        <td>
                          <div className="dossier-code-cell">
                            <span className="code-text">{d.dossierNumber}</span>
                            {d.groupBatch?.code && (
                              <span className="group-batch-code-sub">{d.groupBatch.code}</span>
                            )}
                            <span className="code-date">
                              {new Date(d.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className="user-cell">
                            {isGroupOrCorp ? (
                              <>
                                <div className="dossier-group-title-row">
                                  <strong>
                                    {d.groupBatch?.name || d.user?.companyName || d.user?.fullName || 'Group Application'}
                                  </strong>
                                  <span className="dossier-member-count-pill">
                                    {allApplicants.length} {allApplicants.length === 1 ? 'Applicant' : 'Applicants'}
                                  </span>
                                </div>
                                <span className="dossier-partner-meta">
                                  {d.user?.companyName || d.user?.fullName || 'Partner'} &middot; {d.user?.email || '-'}
                                </span>
                              </>
                            ) : (
                              <>
                                <div className="dossier-group-title-row">
                                  <strong>
                                    {primaryApplicant
                                      ? `${primaryApplicant.firstName} ${primaryApplicant.lastName}`.trim()
                                      : d.user?.fullName || 'Applicant'}
                                  </strong>
                                  {allApplicants.length > 1 && (
                                    <span className="dossier-member-count-pill">
                                      +{allApplicants.length - 1} co-app
                                    </span>
                                  )}
                                </div>
                                <span>{d.user?.email || '-'}</span>
                              </>
                            )}

                            {(isGroupOrCorp || allApplicants.length > 1) && (
                              <div className="dossier-inline-roster" onClick={(e) => e.stopPropagation()}>
                                {allApplicants.length === 0 ? (
                                  <span className="dossier-empty-roster-note">No applicants added to this group yet</span>
                                ) : (
                                  <>
                                    {inlineApplicants.map((app, idx) => {
                                      const fullName =
                                        `${app.firstName || ''} ${app.lastName || ''}`.trim() || `Applicant #${idx + 1}`;
                                      const isMatch = matchedIdSet.has(app.id);
                                      return (
                                        <button
                                          key={app.id}
                                          type="button"
                                          className={`dossier-member-chip ${isMatch ? 'is-search-match' : ''}`}
                                          title={`Inspect ${fullName}${app.passportNumber ? ` (${app.passportNumber})` : ''}`}
                                          onClick={() => navigate(`/admin/dossiers/${d.id}?applicantId=${app.id}`)}
                                        >
                                          <span className="member-chip-num">#{idx + 1}</span>
                                          <span>{fullName}</span>
                                          {isMatch && <span className="member-match-tag">Match</span>}
                                        </button>
                                      );
                                    })}
                                    {(hiddenApplicantsCount > 0 || allApplicants.length > 1) && (
                                      <button
                                        type="button"
                                        className="dossier-roster-toggle-btn"
                                        onClick={() =>
                                          setExpandedRosterIds((prev) => ({
                                            ...prev,
                                            [d.id]: !prev[d.id],
                                          }))
                                        }
                                      >
                                        {isRosterExpanded
                                          ? 'Hide full roster'
                                          : hiddenApplicantsCount > 0
                                            ? `Show all ${allApplicants.length} applicants (+${hiddenApplicantsCount})`
                                            : `View all ${allApplicants.length} details`}
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="passports-stack-cell">
                            <span className="passport-text">{passportNum}</span>
                            {extraPassportsCount > 0 && (
                              <button
                                type="button"
                                className="passport-more-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedRosterIds((prev) => ({ ...prev, [d.id]: !prev[d.id] }));
                                }}
                              >
                                +{extraPassportsCount} more
                              </button>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="destination-cell">
                            <span className="dest-name">{d.country?.nameEn || d.country?.nameAz || 'Schengen'}</span>
                            <span className="dest-category">{d.visaCategory?.nameEn || d.visaCategory?.nameAz || 'Visa'}</span>
                          </div>
                        </td>
                        <td>{getPortalBadge(d.portalType)}</td>
                        <td>
                          <div className="appointment-cell">
                            <span className="appt-date">{appointmentStr}</span>
                            <span className="appt-loc">{d.appointmentLocation || d.appointments?.[0]?.timeSlot?.location || 'Center'}</span>
                          </div>
                        </td>
                        <td>
                          <span className="fee-cell">{formatCurrency(d.totalAmount || 0)}</span>
                        </td>
                        <td>
                          <span className={`admin-badge ${getStatusBadgeClass(d.status)}`}>
                            {d.status.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            className="btn-examine"
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate(`/admin/dossiers/${d.id}`);
                            }}
                          >
                            Review Desk &rarr;
                          </button>
                        </td>
                      </tr>

                      {isRosterExpanded && allApplicants.length > 0 && (
                        <tr className="dossier-roster-subrow">
                          <td colSpan={9}>
                            <div className="roster-subpanel">
                              <div className="roster-subpanel-head">
                                <strong>
                                  Complete Group Roster &mdash; {d.groupBatch?.name || d.dossierNumber} ({allApplicants.length}{' '}
                                  {allApplicants.length === 1 ? 'Applicant' : 'Applicants'})
                                </strong>
                                <button
                                  type="button"
                                  className="dossier-roster-toggle-btn"
                                  onClick={() =>
                                    setExpandedRosterIds((prev) => ({ ...prev, [d.id]: false }))
                                  }
                                >
                                  Collapse
                                </button>
                              </div>
                              <table className="roster-mini-table">
                                <thead>
                                  <tr>
                                    <th>#</th>
                                    <th>Applicant Full Name</th>
                                    <th>Role / Department</th>
                                    <th>Passport No.</th>
                                    <th>Nationality</th>
                                    <th>Docs</th>
                                    <th style={{ textAlign: 'right' }}>Open</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {allApplicants.map((app, idx) => {
                                    const fullName =
                                      `${app.firstName || ''} ${app.lastName || ''}`.trim() || `Applicant #${idx + 1}`;
                                    const deptOrRole =
                                      app.formDataJson?.department ||
                                      app.formDataJson?.jobTitle ||
                                      (app.familyRole === 'PRIMARY'
                                        ? isGroupOrCorp
                                          ? 'Group Lead'
                                          : 'Primary Applicant'
                                        : isGroupOrCorp
                                          ? 'Group Member'
                                          : app.familyRole || 'Co-Applicant');
                                    const docsCount = app._count?.documents ?? app.documents?.length ?? 0;
                                    const isRowMatch = matchedIdSet.has(app.id);

                                    return (
                                      <tr key={app.id} className={isRowMatch ? 'roster-row-match' : ''}>
                                        <td>#{idx + 1}</td>
                                        <td>
                                          <strong>{fullName}</strong>
                                          {isRowMatch && <span className="member-match-tag" style={{ marginLeft: 8 }}>Search Match</span>}
                                        </td>
                                        <td>{deptOrRole}</td>
                                        <td>
                                          <span className={`passport-text ${isRowMatch ? 'passport-match' : ''}`}>
                                            {app.passportNumber || '-'}
                                          </span>
                                        </td>
                                        <td>{app.nationality || 'AZ'}</td>
                                        <td>{docsCount}</td>
                                        <td style={{ textAlign: 'right' }}>
                                          <button
                                            type="button"
                                            className="btn-inspect-member"
                                            onClick={() => navigate(`/admin/dossiers/${d.id}?applicantId=${app.id}`)}
                                          >
                                            Inspect &rarr;
                                          </button>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* --- PAGINATION BAR --- */}
        {totalPages > 1 && (
          <div className="dossiers-pagination">
            <div className="pagination-info">
              Showing page <strong>{currentPage}</strong> of <strong>{totalPages}</strong> ({totalCount} items)
            </div>
            <div className="pagination-controls">
              <button 
                className="btn-page"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              >
                ← Previous
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1)
                .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 2)
                .map((p, idx, arr) => (
                  <React.Fragment key={p}>
                    {idx > 0 && arr[idx - 1] !== p - 1 && <span className="page-ellipsis">…</span>}
                    <button
                      className={`btn-page-number ${p === currentPage ? 'active' : ''}`}
                      onClick={() => setCurrentPage(p)}
                    >
                      {p}
                    </button>
                  </React.Fragment>
                ))}
              <button 
                className="btn-page"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              >
                Next →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import type {
  AdminApplicant,
  AdminApplicantDocument,
  DocumentStatusType,
} from '@/shared/types/admin.types';
import {
  formatRoleLabel,
  getApplicantDocStats,
  getApplicantFullName,
} from '../utils/applicantFormHelpers';

interface GroupedDocumentsSectionProps {
  applicants: AdminApplicant[];
  primaryApplicantId: string | null;
  allDocuments: AdminApplicantDocument[];
  unassignedDocuments: AdminApplicantDocument[];
  isGroupOrCorporate: boolean;
  expandedIds: Record<string, boolean>;
  applicantFilter: string;
  highlightedApplicantId?: string | null;
  onApplicantFilterChange: (applicantId: string) => void;
  onToggleExpand: (applicantId: string) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onRequestAdditionalDoc: (applicantId: string) => void;
  onInspectDocument: (doc: AdminApplicantDocument, applicantLabel: string) => void;
}

const STATUS_FILTERS: Array<{ value: 'ALL' | DocumentStatusType; label: string }> = [
  { value: 'ALL', label: 'All Statuses' },
  { value: 'PENDING', label: 'Pending Review' },
  { value: 'VERIFIED', label: 'Verified' },
  { value: 'NEEDS_CORRECTION', label: 'Action Required' },
  { value: 'REJECTED', label: 'Rejected' },
];

export default function GroupedDocumentsSection({
  applicants,
  primaryApplicantId,
  allDocuments,
  unassignedDocuments,
  isGroupOrCorporate,
  expandedIds,
  applicantFilter,
  highlightedApplicantId,
  onApplicantFilterChange,
  onToggleExpand,
  onExpandAll,
  onCollapseAll,
  onRequestAdditionalDoc,
  onInspectDocument,
}: GroupedDocumentsSectionProps) {
  const [statusFilter, setStatusFilter] = useState<'ALL' | DocumentStatusType>('ALL');

  const getDocStatusBadge = (status: string) => {
    switch (status) {
      case 'VERIFIED':
        return <span className="doc-pill pill-verified">Verified</span>;
      case 'NEEDS_CORRECTION':
        return <span className="doc-pill pill-correction">Action Required</span>;
      case 'REJECTED':
        return <span className="doc-pill pill-rejected">Rejected</span>;
      default:
        return <span className="doc-pill pill-pending">Pending Review</span>;
    }
  };

  const getDocsForApplicant = (app: AdminApplicant): AdminApplicantDocument[] => {
    if (Array.isArray(app.documents)) return app.documents;
    return allDocuments.filter((d) => d.applicantId === app.id);
  };

  const visibleApplicants = useMemo(() => {
    if (applicantFilter === 'ALL') return applicants;
    return applicants.filter((a) => a.id === applicantFilter);
  }, [applicants, applicantFilter]);

  const filteredUnassignedDocs = useMemo(() => {
    if (applicantFilter !== 'ALL') return [];
    if (statusFilter === 'ALL') return unassignedDocuments;
    return unassignedDocuments.filter((d) => d.status === statusFilter);
  }, [unassignedDocuments, applicantFilter, statusFilter]);

  const renderDocCard = (doc: AdminApplicantDocument, ownerLabel: string) => (
    <div
      key={doc.id}
      className="admin-doc-card"
      onClick={() => onInspectDocument(doc, ownerLabel)}
    >
      <div className="doc-card-top">
        <div className="doc-icon-box">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>
        </div>
        {getDocStatusBadge(doc.status)}
      </div>

      <div className="doc-card-title">
        <h4>
          {doc.globalDocumentCode && (
            <code className="doc-vcms-code">{doc.globalDocumentCode}</code>
          )}
          {doc.additionalDocumentRequest?.title || doc.requiredDocumentType.replace(/_/g, ' ')}
        </h4>
        <p title={doc.fileName}>{doc.fileName}</p>
        {(doc.isSharedWithFamily || doc.additionalDocumentRequest) && (
          <div className="doc-shared-badge-row" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {doc.additionalDocumentRequest && (
              <span className="doc-custom-req-tag">Officer Additional Request</span>
            )}
            {doc.isSharedWithFamily && (
              <span className="doc-shared-tag">Shared with Family</span>
            )}
          </div>
        )}
      </div>

      {doc.operatorNotes && (
        <div className="doc-notes-preview">
          <strong>Note:</strong> {doc.operatorNotes}
        </div>
      )}

      <div className="doc-card-footer">
        <span className="doc-size">{Math.max(1, Math.round((doc.fileSize || 0) / 1024))} KB</span>
        <button type="button" className="btn-examine-doc">
          Examine & Verify
        </button>
      </div>
    </div>
  );

  return (
    <div className="tab-pane-documents">
      <div className="docs-section-header grouped-pane-header">
        <div>
          <h3>Documents Grouped by Applicant</h3>
          <p>
            Every applicant's uploaded documents and mandatory checklist coverage are organized individually. Click any document card to inspect and verify.
          </p>
        </div>
        {applicants.length > 1 && (
          <div className="group-expand-controls">
            <button type="button" className="btn-group-control" onClick={onExpandAll}>
              Expand All
            </button>
            <button type="button" className="btn-group-control" onClick={onCollapseAll}>
              Collapse All
            </button>
          </div>
        )}
      </div>

      {/* Filter Toolbar */}
      <div className="grouped-toolbar">
        {applicants.length > 1 && (
          <div className="applicant-selector-bar compact-bar">
            <span className="applicant-selector-label">Applicant:</span>
            <div className="applicant-pills-list">
              <button
                type="button"
                className={`app-pill-btn ${applicantFilter === 'ALL' ? 'active' : ''}`}
                onClick={() => onApplicantFilterChange('ALL')}
              >
                <span className="pill-name">All Grouped ({allDocuments.length})</span>
              </button>
              {applicants.map((app, idx) => {
                const isPrim = Boolean(primaryApplicantId && app.id === primaryApplicantId);
                const appDocs = getDocsForApplicant(app);
                return (
                  <button
                    key={app.id}
                    type="button"
                    className={`app-pill-btn ${applicantFilter === app.id ? 'active' : ''}`}
                    onClick={() => onApplicantFilterChange(app.id)}
                  >
                    <span className="pill-index">{idx + 1}.</span>
                    <span className="pill-name">{getApplicantFullName(app)}</span>
                    <span className="pill-pass">({appDocs.length})</span>
                    {isPrim && <span className="pill-primary-tag">Primary</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="status-filter-pills">
          {STATUS_FILTERS.map((sf) => (
            <button
              key={sf.value}
              type="button"
              className={`status-filter-btn ${statusFilter === sf.value ? 'active' : ''}`}
              onClick={() => setStatusFilter(sf.value)}
            >
              {sf.label}
            </button>
          ))}
        </div>
      </div>

      {/* Per-Applicant Document Groups */}
      <div className="applicant-groups-stack">
        {visibleApplicants.map((app) => {
          const originalIdx = applicants.findIndex((a) => a.id === app.id);
          const isPrimary = Boolean(primaryApplicantId && app.id === primaryApplicantId);
          const roleLabel = formatRoleLabel(app.familyRole, isPrimary, isGroupOrCorporate);
          const fullName = getApplicantFullName(app);
          const ownerLabel = `${fullName} (${roleLabel})`;
          const appDocs = getDocsForApplicant(app);
          const visibleDocs =
            statusFilter === 'ALL'
              ? appDocs
              : appDocs.filter((d) => d.status === statusFilter);
          const stats = getApplicantDocStats(app, allDocuments);
          const isExpanded = expandedIds[app.id] !== false;

          const missingMandatoryDocs = Array.isArray(app.requiredDocuments)
            ? app.requiredDocuments.filter((rd) => rd.isRequired && !rd.isSatisfied)
            : [];
          const sharedCoveredDocs = Array.isArray(app.requiredDocuments)
            ? app.requiredDocuments.filter((rd) => rd.coveredBySharedDocument)
            : [];
          const pendingCustomReqs = Array.isArray(app.additionalDocumentRequests)
            ? app.additionalDocumentRequests.filter(
                (r) => r.status === 'REQUESTED' || r.status === 'NEEDS_CORRECTION'
              )
            : [];

          return (
            <section
              key={app.id}
              id={`doc-group-${app.id}`}
              className={`applicant-group-card ${isPrimary ? 'group-primary' : ''} ${
                highlightedApplicantId === app.id ? 'group-highlighted' : ''
              }`}
            >
              <div
                className="applicant-group-header"
                onClick={() => onToggleExpand(app.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onToggleExpand(app.id);
                  }
                }}
              >
                <div className="group-header-left">
                  <span className={`group-index-badge ${isPrimary ? 'is-primary' : ''}`}>
                    #{originalIdx + 1}
                  </span>
                  <div className="group-title-meta">
                    <div className="group-name-line">
                      <h4>{fullName}</h4>
                      <span className={`roster-role-badge ${isPrimary ? 'role-primary' : 'role-member'}`}>
                        {roleLabel}
                      </span>
                    </div>
                    <span className="group-sub-meta font-mono">
                      Passport: {app.passportNumber || '—'}
                    </span>
                  </div>
                </div>

                <div className="group-header-right">
                  <div className="group-stat-badges">
                    <span className="roster-stat-pill stat-neutral">
                      {stats.total} {stats.total === 1 ? 'File' : 'Files'}
                    </span>
                    {stats.verified > 0 && (
                      <span className="roster-stat-pill stat-verified">
                        {stats.verified} Verified
                      </span>
                    )}
                    {stats.pending > 0 && (
                      <span className="roster-stat-pill stat-pending">
                        {stats.pending} Pending
                      </span>
                    )}
                    {stats.needsCorrection > 0 && (
                      <span className="roster-stat-pill stat-correction">
                        {stats.needsCorrection} Action Needed
                      </span>
                    )}
                    {stats.rejected > 0 && (
                      <span className="roster-stat-pill stat-rejected">
                        {stats.rejected} Rejected
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn-card-action btn-request-doc-inline"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRequestAdditionalDoc(app.id);
                    }}
                    title={`Request an additional custom document from ${fullName}`}
                  >
                    + Request Additional Doc
                  </button>
                  <span className={`group-chevron ${isExpanded ? 'open' : ''}`} aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </span>
                </div>
              </div>

              {isExpanded && (
                <div className="applicant-group-body">
                  {pendingCustomReqs.length > 0 && (
                    <div className="custom-reqs-pending-strip">
                      <span className="custom-reqs-pending-label">
                        Awaiting Custom Additional Documents ({pendingCustomReqs.length}):
                      </span>
                      <div className="missing-docs-chips">
                        {pendingCustomReqs.map((cr) => (
                          <span key={cr.id} className="custom-req-pending-chip" title={cr.description}>
                            {cr.title} ({cr.status === 'NEEDS_CORRECTION' ? 'Needs Replacement' : 'Awaiting Upload'})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {missingMandatoryDocs.length > 0 && (
                    <div className="missing-docs-strip">
                      <span className="missing-docs-label">
                        Missing Mandatory Documents ({missingMandatoryDocs.length}):
                      </span>
                      <div className="missing-docs-chips">
                        {missingMandatoryDocs.map((md) => (
                          <span key={md.configId || md.documentCode || md.nameEn} className="missing-doc-chip">
                            {md.documentCode ? `${md.documentCode} · ` : ''}
                            {md.nameEn}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {sharedCoveredDocs.length > 0 && (
                    <div className="shared-covered-strip">
                      <span className="shared-covered-label">Covered by Shared Family Document:</span>
                      <div className="shared-covered-chips">
                        {sharedCoveredDocs.map((sd) => (
                          <span key={sd.configId || sd.nameEn} className="shared-covered-chip">
                            {sd.documentCode ? `${sd.documentCode} · ` : ''}
                            {sd.nameEn}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {visibleDocs.length === 0 ? (
                    <div className="empty-docs-box compact-empty">
                      <p>
                        {appDocs.length === 0
                          ? `No documents uploaded for ${fullName} yet.`
                          : `No documents match the "${STATUS_FILTERS.find((s) => s.value === statusFilter)?.label || statusFilter}" filter for ${fullName}.`}
                      </p>
                    </div>
                  ) : (
                    <div className="docs-grid">
                      {visibleDocs.map((doc) => renderDocCard(doc, ownerLabel))}
                    </div>
                  )}
                </div>
              )}
            </section>
          );
        })}

        {/* Shared / Dossier-Level Unassigned Documents Fallback Group */}
        {unassignedDocuments.length > 0 && applicantFilter === 'ALL' && (
          <section className="applicant-group-card group-unassigned">
            <div className="applicant-group-header static-header">
              <div className="group-header-left">
                <span className="group-index-badge">DS</span>
                <div className="group-title-meta">
                  <div className="group-name-line">
                    <h4>Shared / Dossier-Level Documents</h4>
                    <span className="roster-role-badge role-member">Dossier Scope</span>
                  </div>
                  <span className="group-sub-meta">
                    Documents attached at dossier level without a specific applicant assignment
                  </span>
                </div>
              </div>
              <div className="group-header-right">
                <span className="roster-stat-pill stat-neutral">
                  {filteredUnassignedDocs.length} {filteredUnassignedDocs.length === 1 ? 'File' : 'Files'}
                </span>
              </div>
            </div>

            <div className="applicant-group-body">
              {filteredUnassignedDocs.length === 0 ? (
                <div className="empty-docs-box compact-empty">
                  <p>No dossier-level documents match the selected status filter.</p>
                </div>
              ) : (
                <div className="docs-grid">
                  {filteredUnassignedDocs.map((doc) =>
                    renderDocCard(doc, 'Shared / Dossier-Level Document')
                  )}
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

import React from 'react';
import type { AdminApplicant, AdminApplicantDocument, AdminDossier } from '@/shared/types/admin.types';
import {
  computeLegacy37PointFillStats,
  formatRoleLabel,
  getApplicantDocStats,
  getApplicantFullName,
  getApplicantInitials,
} from '../utils/applicantFormHelpers';

interface DossierApplicantsRosterProps {
  dossier: AdminDossier;
  applicants: AdminApplicant[];
  primaryApplicantId: string | null;
  allDocuments: AdminApplicantDocument[];
  isGroupOrCorporate: boolean;
  isExporting: boolean;
  highlightedApplicantId?: string | null;
  onFocusDocuments: (applicantId: string) => void;
  onFocusForm: (applicantId: string) => void;
  onRequestAdditionalDoc: (applicantId: string) => void;
  onExportSchengenPdf: (applicant: AdminApplicant) => void;
}

export default function DossierApplicantsRoster({
  dossier,
  applicants,
  primaryApplicantId,
  allDocuments,
  isGroupOrCorporate,
  isExporting,
  highlightedApplicantId,
  onFocusDocuments,
  onFocusForm,
  onRequestAdditionalDoc,
  onExportSchengenPdf,
}: DossierApplicantsRosterProps) {
  if (!applicants || applicants.length === 0) {
    return null;
  }

  return (
    <section className="applicants-roster-section" aria-label="Registered Applicants">
      <div className="roster-section-header">
        <div>
          <h3>
            Registered Applicants
            <span className="roster-count-pill">{applicants.length}</span>
          </h3>
          <p>
            All applicants linked to this dossier in consular order. Select any applicant to inspect their grouped documents, filled application form, or export PDF.
          </p>
        </div>
      </div>

      <div className="roster-cards-grid">
        {applicants.map((app, index) => {
          const isPrimary = Boolean(primaryApplicantId && app.id === primaryApplicantId);
          const roleLabel = formatRoleLabel(app.familyRole, isPrimary, isGroupOrCorporate);
          const fullName = getApplicantFullName(app);
          const initials = getApplicantInitials(app);
          const docStats = getApplicantDocStats(app, allDocuments);

          const missingMandatoryCount = Array.isArray(app.requiredDocuments)
            ? app.requiredDocuments.filter((rd) => rd.isRequired && !rd.isSatisfied).length
            : 0;
          const pendingAdditionalReqCount = Array.isArray(app.additionalDocumentRequests)
            ? app.additionalDocumentRequests.filter(
                (r) => r.status === 'REQUESTED' || r.status === 'NEEDS_CORRECTION'
              ).length
            : 0;

          const hasVcmsProgress =
            app.vcmsProgress !== null &&
            app.vcmsProgress !== undefined &&
            app.vcmsProgress.totalVisibleQuestions > 0;

          const fallbackStats = hasVcmsProgress
            ? null
            : computeLegacy37PointFillStats(app, dossier, isPrimary);

          const formFilled = hasVcmsProgress
            ? app.vcmsProgress!.answeredVisibleQuestions
            : fallbackStats!.filled;
          const formTotal = hasVcmsProgress
            ? app.vcmsProgress!.totalVisibleQuestions
            : fallbackStats!.total;
          const formPct = hasVcmsProgress
            ? app.vcmsProgress!.progressPct
            : fallbackStats!.pct;

          const dobStr = app.birthDate
            ? String(app.birthDate).split('T')[0]
            : app.formDataJson?.dateOfBirth || app.formDataJson?.birthDate || '';
          const nationalityStr =
            app.nationality || app.formDataJson?.currentNationality || app.formDataJson?.nationality || '';

          return (
            <div
              key={app.id}
              className={`roster-applicant-card ${isPrimary ? 'is-primary' : ''} ${
                highlightedApplicantId === app.id ? 'is-highlighted' : ''
              }`}
            >
              <div className="roster-card-head">
                <div className="roster-identity">
                  <div className={`roster-avatar ${isPrimary ? 'avatar-primary' : ''}`}>
                    {initials}
                  </div>
                  <div className="roster-name-block">
                    <div className="roster-name-row">
                      <span className="roster-order-num">#{index + 1}</span>
                      <strong className="roster-full-name">{fullName}</strong>
                      <span className={`roster-role-badge ${isPrimary ? 'role-primary' : 'role-member'}`}>
                        {roleLabel}
                      </span>
                    </div>
                    <div className="roster-meta-line">
                      <span className="font-mono">
                        Passport: <strong>{app.passportNumber || '—'}</strong>
                      </span>
                      {dobStr && (
                        <>
                          <span className="roster-dot">·</span>
                          <span>DOB: {dobStr}</span>
                        </>
                      )}
                      {nationalityStr && (
                        <>
                          <span className="roster-dot">·</span>
                          <span>{nationalityStr}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="roster-card-actions">
                  <button
                    type="button"
                    className="roster-action-btn"
                    onClick={() => onFocusDocuments(app.id)}
                    title={`View grouped documents for ${fullName}`}
                  >
                    Documents ({docStats.total})
                  </button>
                  <button
                    type="button"
                    className="roster-action-btn"
                    onClick={() => onFocusForm(app.id)}
                    title={`View filled application form for ${fullName}`}
                  >
                    Application Form
                  </button>
                  <button
                    type="button"
                    className="roster-action-btn btn-request-doc-shortcut"
                    onClick={() => onRequestAdditionalDoc(app.id)}
                    title={`Request an additional custom document from ${fullName}`}
                  >
                    + Request Doc
                  </button>
                  <button
                    type="button"
                    className="roster-action-btn"
                    onClick={() => onExportSchengenPdf(app)}
                    disabled={isExporting}
                    title={`Download Harmonized Schengen PDF for ${fullName}`}
                  >
                    Schengen PDF
                  </button>
                </div>
              </div>

              <div className="roster-card-metrics">
                <div className="roster-progress-box">
                  <div className="roster-progress-labels">
                    <span>{hasVcmsProgress ? 'Application Form (VCMS)' : 'Application Form'}</span>
                    <strong>
                      {formFilled} / {formTotal} ({formPct}%)
                    </strong>
                  </div>
                  <div className="roster-progress-track">
                    <div
                      className={`roster-progress-fill ${formPct >= 100 ? 'fill-complete' : ''}`}
                      style={{ width: `${Math.min(100, Math.max(0, formPct))}%` }}
                    />
                  </div>
                </div>

                <div className="roster-doc-pills">
                  <span className="roster-stat-pill stat-neutral">
                    {docStats.total} {docStats.total === 1 ? 'Doc' : 'Docs'}
                  </span>
                  {docStats.verified > 0 && (
                    <span className="roster-stat-pill stat-verified">
                      {docStats.verified} Verified
                    </span>
                  )}
                  {docStats.pending > 0 && (
                    <span className="roster-stat-pill stat-pending">
                      {docStats.pending} Pending
                    </span>
                  )}
                  {docStats.needsCorrection > 0 && (
                    <span className="roster-stat-pill stat-correction">
                      {docStats.needsCorrection} Action Needed
                    </span>
                  )}
                  {docStats.rejected > 0 && (
                    <span className="roster-stat-pill stat-rejected">
                      {docStats.rejected} Rejected
                    </span>
                  )}
                  {missingMandatoryCount > 0 && (
                    <span className="roster-stat-pill stat-missing">
                      {missingMandatoryCount} Missing Mandatory
                    </span>
                  )}
                  {pendingAdditionalReqCount > 0 && (
                    <span className="roster-stat-pill stat-correction">
                      {pendingAdditionalReqCount} Extra Req Pending
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

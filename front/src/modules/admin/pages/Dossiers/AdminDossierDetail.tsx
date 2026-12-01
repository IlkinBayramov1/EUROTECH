import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { adminService } from '@/shared/api/services/admin.service';
import { useToast } from '@/shared/context/ToastContext';
import { downloadFileFromApi } from '@/shared/utils/download.util';
import DocumentReviewModal from '@/modules/admin/components/DocumentReviewModal';
import ConsularDecisionModal from '@/modules/admin/components/ConsularDecisionModal';
import type {
  AdminApplicant,
  AdminDossier,
  AdminApplicantDocument,
  DossierStatusType,
} from '@/shared/types/admin.types';
import { getApplicantFullName, sortApplicantsForAdmin } from './utils/applicantFormHelpers';
import DossierApplicantsRoster from './components/DossierApplicantsRoster';
import GroupedDocumentsSection from './components/GroupedDocumentsSection';
import GroupedApplicationFormsSection from './components/GroupedApplicationFormsSection';
import AdditionalDocumentRequestsSection from './components/AdditionalDocumentRequestsSection';
import './AdminDossierDetail.css';

export default function AdminDossierDetail() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const initialFocusApplicantId = searchParams.get('applicantId');
  const initialFocusAppliedRef = useRef(false);
  const navigate = useNavigate();
  const { showSuccess, showError } = useToast();

  const [dossier, setDossier] = useState<AdminDossier | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'documents' | 'additional_requests' | 'applicant' | 'history'>('documents');
  const [preselectedRequestApplicantId, setPreselectedRequestApplicantId] = useState<string | null>(null);

  // Per-tab filter & expand state
  const [docApplicantFilter, setDocApplicantFilter] = useState<string>('ALL');
  const [formApplicantFilter, setFormApplicantFilter] = useState<string>('ALL');
  const [docExpandedIds, setDocExpandedIds] = useState<Record<string, boolean>>({});
  const [formExpandedIds, setFormExpandedIds] = useState<Record<string, boolean>>({});
  const [highlightedApplicantId, setHighlightedApplicantId] = useState<string | null>(null);

  // Modals & exports state
  const [selectedDocForReview, setSelectedDocForReview] = useState<{
    doc: AdminApplicantDocument;
    applicantLabel: string;
  } | null>(null);
  const [isDecisionModalOpen, setIsDecisionModalOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const sortedApplicants = useMemo(
    () => sortApplicantsForAdmin(dossier?.applicants || []),
    [dossier?.applicants]
  );

  const primaryApplicant = sortedApplicants[0] || null;

  const fetchDossierData = useCallback(
    async (silent = false) => {
      if (!id) return;
      if (!silent) setLoading(true);
      try {
        const res = await adminService.getDossierById(id);
        if (res.data?.dossier) {
          const loaded = res.data.dossier;
          const ordered = sortApplicantsForAdmin(loaded.applicants || []);
          setDossier({ ...loaded, applicants: ordered });

          setDocExpandedIds((prev) => {
            const next: Record<string, boolean> = {};
            const defaultExpandLimit = ordered.length <= 15 ? ordered.length : 5;
            ordered.forEach((app, idx) => {
              next[app.id] =
                prev[app.id] !== undefined
                  ? prev[app.id]
                  : idx < defaultExpandLimit || app.id === initialFocusApplicantId;
            });
            return next;
          });

          setFormExpandedIds((prev) => {
            const next: Record<string, boolean> = {};
            const defaultExpandLimit = ordered.length <= 15 ? ordered.length : 5;
            ordered.forEach((app, idx) => {
              next[app.id] =
                prev[app.id] !== undefined
                  ? prev[app.id]
                  : idx < defaultExpandLimit || app.id === initialFocusApplicantId;
            });
            return next;
          });
        }
      } catch (err: any) {
        console.error('Failed to load dossier details:', err);
        showError(err?.message || 'Could not load dossier details.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [id, showError]
  );

  useEffect(() => {
    fetchDossierData(false);
  }, [fetchDossierData]);

  const pulseHighlightAndScroll = useCallback((applicantId: string, elementId: string) => {
    setHighlightedApplicantId(applicantId);
    window.setTimeout(() => {
      const target = document.getElementById(elementId);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
    window.setTimeout(() => {
      setHighlightedApplicantId((cur) => (cur === applicantId ? null : cur));
    }, 2200);
  }, []);

  const handleFocusApplicantDocuments = useCallback(
    (applicantId: string) => {
      setActiveTab('documents');
      setDocApplicantFilter((prev) => (prev !== 'ALL' && prev !== applicantId ? 'ALL' : prev));
      setDocExpandedIds((prev) => ({ ...prev, [applicantId]: true }));
      pulseHighlightAndScroll(applicantId, `doc-group-${applicantId}`);
    },
    [pulseHighlightAndScroll]
  );

  const handleFocusApplicantForm = useCallback(
    (applicantId: string) => {
      setActiveTab('applicant');
      setFormApplicantFilter((prev) => (prev !== 'ALL' && prev !== applicantId ? 'ALL' : prev));
      setFormExpandedIds((prev) => ({ ...prev, [applicantId]: true }));
      pulseHighlightAndScroll(applicantId, `form-group-${applicantId}`);
    },
    [pulseHighlightAndScroll]
  );

  const runDossierExport = async (
    endpoint: string,
    fallbackFileName: string,
    successMsg: string,
    errorMsg: string
  ) => {
    setIsExporting(true);
    try {
      await downloadFileFromApi(endpoint, fallbackFileName);
      showSuccess(successMsg);
    } catch (err: any) {
      showError(err?.message || errorMsg);
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportChecklist = () => {
    if (!id) return;
    const memberCount = sortedApplicants.length;
    const msg =
      memberCount > 1
        ? `Consular document checklist PDF downloaded (${memberCount} applicants, separate pages).`
        : 'Consular document checklist downloaded.';
    return runDossierExport(
      `/documents/dossier/${id}/export-checklist`,
      `Checklist_${dossier?.dossierNumber || id}.pdf`,
      msg,
      'Failed to export checklist PDF.'
    );
  };

  const handleExportSummary = () => {
    if (!id) return;
    return runDossierExport(
      `/dossiers/${id}/summary-pdf?download=true`,
      `Dossier_Summary_${dossier?.dossierNumber || id}.pdf`,
      'Dossier summary PDF downloaded successfully.',
      'Failed to generate summary PDF.'
    );
  };

  const handleExportSchengenPdfForApplicant = (targetApplicant?: AdminApplicant | null) => {
    if (!id) return;
    const app = targetApplicant || primaryApplicant;
    if (!app) {
      showError('No applicant available for Schengen PDF generation.');
      return;
    }
    const safeFirst = String(app.firstName || 'Applicant').replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeLast = String(app.lastName || 'Form').replace(/[^a-zA-Z0-9_-]/g, '_');
    const targetDossierId = app.dossierId || id;
    return runDossierExport(
      `/dossiers/${targetDossierId}/applicants/${app.id}/application-pdf?download=true`,
      `Harmonized_Schengen_Form_${safeFirst}_${safeLast}.pdf`,
      `Harmonized Schengen PDF generated for ${getApplicantFullName(app)}.`,
      'Failed to generate Schengen form PDF.'
    );
  };

  const handleExportArchiveZip = () => {
    if (!id) return;
    return runDossierExport(
      `/dossiers/${id}/archive-zip?download=true`,
      `Dossier_Archive_${dossier?.dossierNumber || id}.zip`,
      'Dossier Archive ZIP package generated and downloaded.',
      'Failed to generate Archive ZIP.'
    );
  };

  const handleJumpToRequestAdditionalDoc = useCallback((applicantId: string) => {
    setPreselectedRequestApplicantId(applicantId);
    setActiveTab('additional_requests');
    window.setTimeout(() => {
      const target = document.getElementById('additional-requests-tab-pane');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }, 60);
  }, []);

  useEffect(() => {
    initialFocusAppliedRef.current = false;
  }, [id, initialFocusApplicantId]);

  useEffect(() => {
    if (!loading && initialFocusApplicantId && !initialFocusAppliedRef.current && sortedApplicants.length > 0) {
      const exists = sortedApplicants.some((a) => a.id === initialFocusApplicantId);
      if (exists) {
        initialFocusAppliedRef.current = true;
        handleFocusApplicantDocuments(initialFocusApplicantId);
      }
    }
  }, [loading, initialFocusApplicantId, sortedApplicants, handleFocusApplicantDocuments]);

  if (loading) {
    return (
      <div className="dossier-detail-loading">
        <div className="spinner"></div>
        <p>Loading dossier examination workspace...</p>
      </div>
    );
  }

  if (!dossier) {
    return (
      <div className="dossier-detail-error">
        <h2>Dossier not found</h2>
        <p>The requested visa application record does not exist or has been removed.</p>
        <button className="btn-action-primary" onClick={() => navigate('/admin/dossiers')}>
          Return to All Dossiers
        </button>
      </div>
    );
  }

  const allDocuments = dossier.documents || [];
  const allAdditionalRequests = dossier.additionalDocumentRequests || [];
  const activeAdditionalRequestsCount = allAdditionalRequests.filter((r) => r.status !== 'CANCELLED').length;
  const applicantIdSet = new Set(sortedApplicants.map((a) => a.id));
  const unassignedDocuments = Array.isArray(dossier.unassignedDocuments)
    ? dossier.unassignedDocuments
    : allDocuments.filter((d) => !d.applicantId || !applicantIdSet.has(d.applicantId));

  const verifiedCount = allDocuments.filter((d) => d.status === 'VERIFIED').length;
  const correctionCount = allDocuments.filter((d) => d.status === 'NEEDS_CORRECTION').length;
  const isGroupOrCorporate =
    dossier.portalType === 'GROUP_AGENT' ||
    dossier.portalType === 'CORPORATE' ||
    Boolean(dossier.groupBatch);

  const resolvedVisaTypeName =
    dossier.visaType?.nameEn ||
    dossier.vcmsSchema?.visaType?.nameEn ||
    dossier.visaCategory?.nameEn ||
    'Visa';
  const resolvedVisaPurposeName =
    dossier.visaPurpose?.nameEn ||
    dossier.vcmsSchema?.visaPurpose?.nameEn ||
    dossier.vcmsSchema?.purpose?.nameEn ||
    '';
  const resolvedConfigVersion =
    dossier.configurationVersion?.versionNumber ||
    dossier.vcmsSchema?.configurationVersion?.versionNumber ||
    null;

  const getStatusBadgeClass = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return 'badge-approved';
      case 'REJECTED':
        return 'badge-rejected';
      case 'UNDER_REVIEW':
        return 'badge-review';
      case 'NEEDS_CORRECTION':
        return 'badge-warning';
      case 'SUBMITTED_TO_CONSULATE':
        return 'badge-consulate';
      default:
        return 'badge-received';
    }
  };

  return (
    <div className="admin-dossier-detail-view">
      {/* --- TOP BREADCRUMB & ACTIONS --- */}
      <div className="detail-top-nav">
        <button className="btn-back" onClick={() => navigate('/admin/dossiers')}>
          Back to Dossier Registry
        </button>
        <div className="top-nav-actions">
          <button
            className="btn-secondary"
            onClick={() => handleExportSchengenPdfForApplicant(primaryApplicant)}
            disabled={isExporting}
            title={
              primaryApplicant
                ? `Generate Harmonized 37-point Schengen PDF for ${getApplicantFullName(primaryApplicant)}`
                : 'Generate Harmonized 37-point Schengen PDF'
            }
          >
            Harmonized Schengen PDF
          </button>
          <button
            className="btn-secondary"
            onClick={handleExportArchiveZip}
            disabled={isExporting}
            title="Package dossier files, summary & checklist into a ZIP archive"
          >
            Archive ZIP
          </button>
          <button
            className="btn-secondary"
            onClick={handleExportSummary}
            disabled={isExporting}
            title="Download official dossier summary PDF"
          >
            Summary PDF
          </button>
          <button
            className="btn-secondary"
            onClick={handleExportChecklist}
            disabled={isExporting}
            title={
              sortedApplicants.length > 1
                ? 'Export unified checklist PDF (separate page per applicant)'
                : 'Export document checklist PDF'
            }
          >
            Export Checklist
          </button>
          <button className="btn-consular-decision" onClick={() => setIsDecisionModalOpen(true)}>
            Consular Decision
          </button>
        </div>
      </div>

      {/* --- DOSSIER HERO CARD --- */}
      <div className="dossier-hero-card">
        <div className="hero-left">
          <div className="dossier-header-title">
            <span className="hero-jurisdiction">{dossier.country?.nameEn} Consular Review</span>
            <h1>{dossier.dossierNumber}</h1>
          </div>
          <div className="hero-meta-strip">
            <span className={`admin-badge ${getStatusBadgeClass(dossier.status)}`}>
              {dossier.status.replace(/_/g, ' ')}
            </span>
            <span className="hero-sep">·</span>
            <span className="hero-channel">
              Channel: <strong>{dossier.portalType}</strong>
            </span>
            <span className="hero-sep">·</span>
            <span className="hero-date">
              Registered:{' '}
              {new Date(dossier.createdAt).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              })}
            </span>
          </div>
        </div>

        <div className="hero-right">
          <div className="hero-stat-box">
            <span className="box-label">Applicants</span>
            <span className="box-val">{sortedApplicants.length}</span>
            <span className="box-sub">
              {sortedApplicants.length === 1
                ? 'Individual Applicant'
                : `1 Primary + ${sortedApplicants.length - 1} ${isGroupOrCorporate ? 'Members' : 'Co-Applicants'}`}
            </span>
          </div>
          <div className="hero-stat-box">
            <span className="box-label">Verified Documents</span>
            <span className="box-val text-emerald">
              {verifiedCount} / {allDocuments.length}
            </span>
            {correctionCount > 0 && (
              <span className="box-sub text-amber">{correctionCount} Needs Correction</span>
            )}
          </div>
          <div className="hero-stat-box">
            <span className="box-label">Total Consular Fees</span>
            <span className="box-val">€{dossier.totalAmount}</span>
            <span className="box-sub">Status: {dossier.paymentStatus}</span>
          </div>
        </div>
      </div>

      {/* --- GROUP DELEGATION BANNER (FOR CORPORATE & AGENT GROUPS) --- */}
      {isGroupOrCorporate && (
        <div className="group-delegation-card">
          <div className="delegation-header">
            <div className="delegation-titles">
              <span className="delegation-type-badge">
                {dossier.portalType === 'CORPORATE'
                  ? 'Corporate Mobility Delegation'
                  : 'Travel Agency Group'}
              </span>
              <h3>
                {dossier.groupBatch?.name ||
                  (dossier.portalType === 'CORPORATE'
                    ? 'Corporate Employee Delegation'
                    : 'Group Tour Delegation')}
              </h3>
            </div>
            <div className="delegation-meta-tags">
              <span className="meta-tag">
                Code: <strong>{dossier.groupBatch?.code || '—'}</strong>
              </span>
              <span className="meta-tag">
                Company:{' '}
                <strong>{dossier.user?.companyName || dossier.user?.fullName || '—'}</strong>
              </span>
              <span className="meta-tag">
                Destination:{' '}
                <strong>{dossier.groupBatch?.destination || dossier.country?.nameEn}</strong>
              </span>
              {dossier.groupBatch?.travelDate && (
                <span className="meta-tag">
                  Travel Date: <strong>{dossier.groupBatch.travelDate}</strong>
                </span>
              )}
              <span className="meta-tag pax-badge">
                Delegation Size: <strong>{sortedApplicants.length} applicants</strong>
              </span>
            </div>
          </div>

          {sortedApplicants.length > 0 && (
            <div className="delegation-members-strip">
              <span className="delegation-members-label">All Group Applicants ({sortedApplicants.length}):</span>
              <div className="delegation-members-chips">
                {sortedApplicants.map((app, idx) => {
                  const fullName = getApplicantFullName(app);
                  return (
                    <button
                      key={app.id}
                      type="button"
                      className={`delegation-member-chip ${highlightedApplicantId === app.id ? 'active' : ''}`}
                      onClick={() => handleFocusApplicantDocuments(app.id)}
                      title={`Jump to ${fullName} (${app.passportNumber || 'No passport'})`}
                    >
                      <span className="delegation-chip-idx">#{idx + 1}</span>
                      <span>{fullName}</span>
                      {app.passportNumber && <code className="delegation-chip-pass">{app.passportNumber}</code>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* --- QUICK DETAILS BAR --- */}
      <div className="dossier-summary-bar">
        <div className="summary-col">
          <span className="col-label">
            {isGroupOrCorporate ? `GROUP APPLICANTS (${sortedApplicants.length})` : 'PRIMARY APPLICANT'}
          </span>
          <strong>
            {primaryApplicant ? getApplicantFullName(primaryApplicant) : dossier.user?.fullName}
          </strong>
          <span>
            {isGroupOrCorporate && sortedApplicants.length > 1
              ? `Lead Passport: ${primaryApplicant?.passportNumber || '-'} · +${sortedApplicants.length - 1} other members below`
              : `Passport: ${primaryApplicant?.passportNumber || '-'}`}
          </span>
        </div>
        <div className="summary-col">
          <span className="col-label">DESTINATION / VCMS PURPOSE</span>
          <strong>{dossier.country?.nameEn || 'Schengen Area'}</strong>
          <span>
            {resolvedVisaTypeName}
            {resolvedVisaPurposeName ? ` / ${resolvedVisaPurposeName}` : ''}
            {resolvedConfigVersion ? ` (v${resolvedConfigVersion})` : ''}
          </span>
        </div>
        <div className="summary-col">
          <span className="col-label">BIOMETRIC APPOINTMENT</span>
          <strong>
            {dossier.appointmentDate
              ? new Date(dossier.appointmentDate).toLocaleDateString('en-US', {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                })
              : 'Not Scheduled'}
            {(dossier as any).appointments?.[0]?.bookingCode
              ? ` · ${(dossier as any).appointments[0].bookingCode}`
              : ''}
          </strong>
          <span>{dossier.appointmentLocation || 'EuroTech Main Biometrics Center'}</span>
        </div>
        <div className="summary-col">
          <span className="col-label">REGISTERED USER / CONTACT</span>
          <strong>{dossier.user?.email || '—'}</strong>
          <span>{dossier.user?.phone || 'No phone recorded'}</span>
          {(dossier.appliedPromoCode || Number(dossier.discountAmount || 0) > 0) && (
            <span className="promo-discount-line">
              Promo {dossier.appliedPromoCode || 'DISCOUNT'}: -€
              {Number(dossier.discountAmount || 0).toFixed(2)}
            </span>
          )}
        </div>
      </div>

      {/* --- ALWAYS-VISIBLE REGISTERED APPLICANTS ROSTER --- */}
      <DossierApplicantsRoster
        dossier={dossier}
        applicants={sortedApplicants}
        primaryApplicantId={primaryApplicant?.id || null}
        allDocuments={allDocuments}
        isGroupOrCorporate={isGroupOrCorporate}
        isExporting={isExporting}
        highlightedApplicantId={highlightedApplicantId}
        onFocusDocuments={handleFocusApplicantDocuments}
        onFocusForm={handleFocusApplicantForm}
        onRequestAdditionalDoc={handleJumpToRequestAdditionalDoc}
        onExportSchengenPdf={(app) => handleExportSchengenPdfForApplicant(app)}
      />

      {/* --- TABS NAVIGATION --- */}
      <div className="detail-tabs-header">
        <button
          className={`detail-tab-btn ${activeTab === 'documents' ? 'active' : ''}`}
          onClick={() => setActiveTab('documents')}
        >
          Documents by Applicant ({allDocuments.length})
        </button>
        <button
          className={`detail-tab-btn ${activeTab === 'additional_requests' ? 'active' : ''}`}
          onClick={() => setActiveTab('additional_requests')}
        >
          Request Additional Documents ({activeAdditionalRequestsCount})
        </button>
        <button
          className={`detail-tab-btn ${activeTab === 'applicant' ? 'active' : ''}`}
          onClick={() => setActiveTab('applicant')}
        >
          Application Forms by Applicant ({sortedApplicants.length})
        </button>
        <button
          className={`detail-tab-btn ${activeTab === 'history' ? 'active' : ''}`}
          onClick={() => setActiveTab('history')}
        >
          Audit Trail & Status History ({dossier.statusHistory?.length || 0})
        </button>
      </div>

      {/* --- TAB CONTENT AREA --- */}
      <div className="detail-tab-content">
        {/* TAB 1: DOCUMENTS GROUPED BY APPLICANT */}
        {activeTab === 'documents' && (
          <GroupedDocumentsSection
            applicants={sortedApplicants}
            primaryApplicantId={primaryApplicant?.id || null}
            allDocuments={allDocuments}
            unassignedDocuments={unassignedDocuments}
            isGroupOrCorporate={isGroupOrCorporate}
            expandedIds={docExpandedIds}
            applicantFilter={docApplicantFilter}
            highlightedApplicantId={highlightedApplicantId}
            onApplicantFilterChange={setDocApplicantFilter}
            onToggleExpand={(appId) =>
              setDocExpandedIds((prev) => ({ ...prev, [appId]: prev[appId] === false }))
            }
            onExpandAll={() => {
              const allOpen: Record<string, boolean> = {};
              sortedApplicants.forEach((a) => {
                allOpen[a.id] = true;
              });
              setDocExpandedIds(allOpen);
            }}
            onCollapseAll={() => {
              const allClosed: Record<string, boolean> = {};
              sortedApplicants.forEach((a) => {
                allClosed[a.id] = false;
              });
              setDocExpandedIds(allClosed);
            }}
            onRequestAdditionalDoc={handleJumpToRequestAdditionalDoc}
            onInspectDocument={(doc, applicantLabel) =>
              setSelectedDocForReview({ doc, applicantLabel })
            }
          />
        )}

        {/* TAB 2: REQUEST ADDITIONAL DOCUMENTS */}
        {activeTab === 'additional_requests' && (
          <div id="additional-requests-tab-pane">
            <AdditionalDocumentRequestsSection
              dossier={dossier}
              applicants={sortedApplicants}
              primaryApplicantId={primaryApplicant?.id || null}
              requests={allAdditionalRequests}
              isGroupOrCorporate={isGroupOrCorporate}
              preselectedApplicantId={preselectedRequestApplicantId}
              onClearPreselect={() => setPreselectedRequestApplicantId(null)}
              onInspectDocument={(doc, applicantLabel) =>
                setSelectedDocForReview({ doc, applicantLabel })
              }
              onDossierRefresh={() => fetchDossierData(true)}
            />
          </div>
        )}

        {/* TAB 3: FILLED APPLICATION FORMS GROUPED BY APPLICANT */}
        {activeTab === 'applicant' && (
          <GroupedApplicationFormsSection
            dossier={dossier}
            applicants={sortedApplicants}
            primaryApplicantId={primaryApplicant?.id || null}
            isGroupOrCorporate={isGroupOrCorporate}
            isExporting={isExporting}
            expandedIds={formExpandedIds}
            applicantFilter={formApplicantFilter}
            highlightedApplicantId={highlightedApplicantId}
            onApplicantFilterChange={setFormApplicantFilter}
            onToggleExpand={(appId) =>
              setFormExpandedIds((prev) => ({ ...prev, [appId]: prev[appId] === false }))
            }
            onExpandAll={() => {
              const allOpen: Record<string, boolean> = {};
              sortedApplicants.forEach((a) => {
                allOpen[a.id] = true;
              });
              setFormExpandedIds(allOpen);
            }}
            onCollapseAll={() => {
              const allClosed: Record<string, boolean> = {};
              sortedApplicants.forEach((a) => {
                allClosed[a.id] = false;
              });
              setFormExpandedIds(allClosed);
            }}
            onExportSchengenPdf={(app) => handleExportSchengenPdfForApplicant(app)}
            onDossierRefresh={() => fetchDossierData(true)}
          />
        )}

        {/* TAB 3: AUDIT HISTORY */}
        {activeTab === 'history' && (
          <div className="tab-pane-history">
            <div className="history-header">
              <h3>Consular Audit & Status Log</h3>
              <p>Chronological record of status transitions, officer reviews, and notifications.</p>
            </div>

            {!dossier.statusHistory || dossier.statusHistory.length === 0 ? (
              <div className="empty-history-box">
                <p>No status transitions recorded yet for this dossier.</p>
              </div>
            ) : (
              <div className="history-timeline">
                {dossier.statusHistory.map((h) => (
                  <div key={h.id} className="timeline-node">
                    <div className="timeline-dot"></div>
                    <div className="timeline-content">
                      <div className="timeline-title-row">
                        <strong>
                          {h.fromStatus} to <span className="status-highlight">{h.toStatus}</span>
                        </strong>
                        <span className="timeline-time">
                          {new Date(h.createdAt).toLocaleString('en-US')}
                        </span>
                      </div>
                      {h.notes && <p className="timeline-notes">"{h.notes}"</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* --- DOCUMENT REVIEW MODAL --- */}
      {selectedDocForReview && (
        <DocumentReviewModal
          document={selectedDocForReview.doc}
          applicantLabel={selectedDocForReview.applicantLabel}
          dossierId={dossier.id}
          isOpen={true}
          onClose={() => setSelectedDocForReview(null)}
          onSuccess={() => fetchDossierData(true)}
        />
      )}

      {/* --- CONSULAR DECISION MODAL --- */}
      {isDecisionModalOpen && (
        <ConsularDecisionModal
          dossierId={dossier.id}
          dossierNumber={dossier.dossierNumber}
          currentStatus={dossier.status}
          isOpen={true}
          onClose={() => setIsDecisionModalOpen(false)}
          onSuccess={(newStatus: DossierStatusType) => {
            setDossier((prev) => (prev ? { ...prev, status: newStatus } : null));
            fetchDossierData(true);
          }}
        />
      )}
    </div>
  );
}

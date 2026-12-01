import React, { useEffect, useMemo, useState } from 'react';
import { adminService } from '@/shared/api/services/admin.service';
import { useToast } from '@/shared/context/ToastContext';
import type {
  AdditionalDocumentRequestStatusType,
  AdminAdditionalDocumentRequest,
  AdminApplicant,
  AdminApplicantDocument,
  AdminDossier,
} from '@/shared/types/admin.types';
import { formatRoleLabel, getApplicantFullName } from '../utils/applicantFormHelpers';

interface AdditionalDocumentRequestsSectionProps {
  dossier: AdminDossier;
  applicants: AdminApplicant[];
  primaryApplicantId: string | null;
  requests: AdminAdditionalDocumentRequest[];
  isGroupOrCorporate: boolean;
  preselectedApplicantId?: string | null;
  onClearPreselect?: () => void;
  onInspectDocument: (doc: AdminApplicantDocument, applicantLabel: string) => void;
  onDossierRefresh: () => Promise<void>;
}

const REQUEST_STATUS_FILTERS: Array<{ value: 'ALL' | AdditionalDocumentRequestStatusType; label: string }> = [
  { value: 'ALL', label: 'All Requests' },
  { value: 'REQUESTED', label: 'Awaiting Upload' },
  { value: 'UPLOADED', label: 'Uploaded (Review)' },
  { value: 'VERIFIED', label: 'Verified' },
  { value: 'NEEDS_CORRECTION', label: 'Needs Correction' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

export default function AdditionalDocumentRequestsSection({
  dossier,
  applicants,
  primaryApplicantId,
  requests,
  isGroupOrCorporate,
  preselectedApplicantId,
  onClearPreselect,
  onInspectDocument,
  onDossierRefresh,
}: AdditionalDocumentRequestsSectionProps) {
  const { showSuccess, showError } = useToast();

  // Request composer state
  const [selectedApplicantIds, setSelectedApplicantIds] = useState<string[]>(() =>
    applicants[0]?.id ? [applicants[0].id] : []
  );
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [isMandatory, setIsMandatory] = useState(true);
  const [dueDate, setDueDate] = useState('');
  const [sendNotification, setSendNotification] = useState(true);
  const [markDossierNeedsCorrection, setMarkDossierNeedsCorrection] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // List filter & action state
  const [listApplicantFilter, setListApplicantFilter] = useState<string>('ALL');
  const [listStatusFilter, setListStatusFilter] = useState<'ALL' | AdditionalDocumentRequestStatusType>('ALL');
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);

  // Inline editing state
  const [editingRequestId, setEditingRequestId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editMandatory, setEditMandatory] = useState(true);
  const [editDueDate, setEditDueDate] = useState('');

  // Sync preselected applicant when user clicks shortcut from Roster or Documents tab
  useEffect(() => {
    if (preselectedApplicantId && applicants.some((a) => a.id === preselectedApplicantId)) {
      setSelectedApplicantIds([preselectedApplicantId]);
      if (onClearPreselect) onClearPreselect();
    } else if (selectedApplicantIds.length === 0 && applicants[0]?.id) {
      setSelectedApplicantIds([applicants[0].id]);
    }
  }, [preselectedApplicantId, applicants, onClearPreselect, selectedApplicantIds.length]);

  const toggleTargetApplicant = (appId: string) => {
    setSelectedApplicantIds((prev) => {
      if (prev.includes(appId)) {
        return prev.length > 1 ? prev.filter((id) => id !== appId) : prev;
      }
      return [...prev, appId];
    });
  };

  const selectAllApplicants = () => {
    setSelectedApplicantIds(applicants.map((a) => a.id));
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedApplicantIds.length === 0) {
      showError('Please select at least one applicant.');
      return;
    }
    if (!title.trim()) {
      showError('Please enter a custom document name / title.');
      return;
    }
    if (!description.trim()) {
      showError('Please enter instructions / description explaining what the applicant should upload.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res: any = await adminService.createAdditionalDocumentRequests(dossier.id, {
        applicantIds: selectedApplicantIds,
        title: title.trim(),
        description: description.trim(),
        isMandatory,
        dueDate: dueDate || null,
        sendNotification,
        markDossierNeedsCorrection,
      });

      const createdCount = res?.data?.count || selectedApplicantIds.length;
      showSuccess(
        createdCount > 1
          ? `Additional document request "${title.trim()}" sent to ${createdCount} applicants.`
          : `Additional document request "${title.trim()}" sent successfully.`
      );
      setTitle('');
      setDescription('');
      setDueDate('');
      setMarkDossierNeedsCorrection(false);
      await onDossierRefresh();
    } catch (err: any) {
      showError(err?.message || 'Failed to create additional document request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const startInlineEdit = (req: AdminAdditionalDocumentRequest) => {
    setEditingRequestId(req.id);
    setEditTitle(req.title);
    setEditDescription(req.description);
    setEditMandatory(req.isMandatory);
    setEditDueDate(req.dueDate ? String(req.dueDate).split('T')[0] : '');
  };

  const handleSaveInlineEdit = async (requestId: string) => {
    if (!editTitle.trim() || !editDescription.trim()) {
      showError('Title and description cannot be empty.');
      return;
    }
    setBusyRequestId(requestId);
    try {
      await adminService.updateAdditionalDocumentRequest(requestId, {
        title: editTitle.trim(),
        description: editDescription.trim(),
        isMandatory: editMandatory,
        dueDate: editDueDate || null,
      });
      showSuccess('Additional document request updated.');
      setEditingRequestId(null);
      await onDossierRefresh();
    } catch (err: any) {
      showError(err?.message || 'Failed to update request.');
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleResendReminder = async (req: AdminAdditionalDocumentRequest) => {
    setBusyRequestId(req.id);
    try {
      await adminService.resendAdditionalDocumentNotification(req.id);
      showSuccess(`Reminder notification sent for "${req.title}".`);
      await onDossierRefresh();
    } catch (err: any) {
      showError(err?.message || 'Failed to resend notification.');
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleCancelRequest = async (req: AdminAdditionalDocumentRequest) => {
    const confirmed = window.confirm(`Cancel additional document request "${req.title}"?`);
    if (!confirmed) return;

    setBusyRequestId(req.id);
    try {
      await adminService.updateAdditionalDocumentRequest(req.id, { status: 'CANCELLED' });
      showSuccess(`Request "${req.title}" marked as cancelled.`);
      await onDossierRefresh();
    } catch (err: any) {
      showError(err?.message || 'Failed to cancel request.');
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleDeleteRequest = async (req: AdminAdditionalDocumentRequest) => {
    const confirmed = window.confirm(
      `Permanently delete additional document request "${req.title}"?`
    );
    if (!confirmed) return;

    setBusyRequestId(req.id);
    try {
      await adminService.deleteAdditionalDocumentRequest(req.id);
      showSuccess(`Request "${req.title}" deleted.`);
      await onDossierRefresh();
    } catch (err: any) {
      showError(err?.message || 'Failed to delete request.');
    } finally {
      setBusyRequestId(null);
    }
  };

  const getRequestStatusBadge = (status: AdditionalDocumentRequestStatusType) => {
    switch (status) {
      case 'VERIFIED':
        return <span className="doc-pill pill-verified">Verified</span>;
      case 'UPLOADED':
        return <span className="doc-pill pill-uploaded-review">Uploaded — Review</span>;
      case 'NEEDS_CORRECTION':
        return <span className="doc-pill pill-correction">Needs Correction</span>;
      case 'REJECTED':
        return <span className="doc-pill pill-rejected">Rejected</span>;
      case 'CANCELLED':
        return <span className="doc-pill pill-cancelled">Cancelled</span>;
      default:
        return <span className="doc-pill pill-awaiting">Awaiting Upload</span>;
    }
  };

  const filteredRequests = useMemo(() => {
    return (requests || []).filter((r) => {
      if (listApplicantFilter !== 'ALL' && r.applicantId !== listApplicantFilter) return false;
      if (listStatusFilter !== 'ALL' && r.status !== listStatusFilter) return false;
      return true;
    });
  }, [requests, listApplicantFilter, listStatusFilter]);

  const groupedRequestsByApplicant = useMemo(() => {
    const groups: Array<{
      applicant: AdminApplicant;
      index: number;
      isPrimary: boolean;
      items: AdminAdditionalDocumentRequest[];
    }> = [];

    applicants.forEach((app, idx) => {
      if (listApplicantFilter !== 'ALL' && app.id !== listApplicantFilter) return;
      const items = filteredRequests.filter((r) => r.applicantId === app.id);
      if (items.length > 0) {
        groups.push({
          applicant: app,
          index: idx,
          isPrimary: Boolean(primaryApplicantId && app.id === primaryApplicantId),
          items,
        });
      }
    });

    return groups;
  }, [applicants, filteredRequests, listApplicantFilter, primaryApplicantId]);

  const openCount = (requests || []).filter(
    (r) => r.status === 'REQUESTED' || r.status === 'NEEDS_CORRECTION'
  ).length;
  const reviewNeededCount = (requests || []).filter((r) => r.status === 'UPLOADED').length;

  return (
    <div className="tab-pane-additional-requests">
      <div className="docs-section-header grouped-pane-header">
        <div>
          <h3>Request Additional Documents (Exceptional / Custom Requirements)</h3>
          <p>
            Request extra, case-specific documents outside the standard country checklist for any applicant in this dossier. The applicant receives an instant notification and upload slot with your custom title and instructions.
          </p>
        </div>
        <div className="group-stat-badges">
          <span className="roster-stat-pill stat-neutral">{requests.length} Total</span>
          {openCount > 0 && (
            <span className="roster-stat-pill stat-correction">{openCount} Awaiting Upload</span>
          )}
          {reviewNeededCount > 0 && (
            <span className="roster-stat-pill stat-pending">{reviewNeededCount} Ready for Review</span>
          )}
        </div>
      </div>

      {/* --- REQUEST COMPOSER FORM --- */}
      <form className="additional-req-composer" onSubmit={handleSubmitRequest}>
        <div className="composer-title-row">
          <h4>Create Custom Document Request</h4>
          {applicants.length > 1 && (
            <button
              type="button"
              className="btn-group-control"
              onClick={selectAllApplicants}
              disabled={selectedApplicantIds.length === applicants.length}
            >
              Select All ({applicants.length})
            </button>
          )}
        </div>

        <div className="composer-field-group">
          <label className="composer-label">
            Target Applicant(s) <span className="req-star">*</span>
          </label>
          <div className="composer-applicant-chips">
            {applicants.map((app, idx) => {
              const isPrim = Boolean(primaryApplicantId && app.id === primaryApplicantId);
              const isSelected = selectedApplicantIds.includes(app.id);
              const roleLabel = formatRoleLabel(app.familyRole, isPrim, isGroupOrCorporate);
              return (
                <button
                  key={app.id}
                  type="button"
                  className={`composer-app-chip ${isSelected ? 'selected' : ''}`}
                  onClick={() => toggleTargetApplicant(app.id)}
                >
                  <span className="chip-check" aria-hidden="true">
                    {isSelected ? (
                      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    ) : null}
                  </span>
                  <span className="chip-idx">#{idx + 1}</span>
                  <span className="chip-name">{getApplicantFullName(app)}</span>
                  <span className="chip-role">{roleLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="composer-two-col">
          <div className="composer-field-group">
            <label htmlFor="add-req-title" className="composer-label">
              Custom Document Name / Title <span className="req-star">*</span>
            </label>
            <input
              id="add-req-title"
              type="text"
              className="composer-input"
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="E.g. Notarized Parental Travel Consent, Previous Schengen Visa Copies, Sponsor Letter"
              required
            />
          </div>

          <div className="composer-sub-row">
            <div className="composer-field-group">
              <label htmlFor="add-req-priority" className="composer-label">
                Requirement Type
              </label>
              <select
                id="add-req-priority"
                className="composer-input"
                value={isMandatory ? 'MANDATORY' : 'OPTIONAL'}
                onChange={(e) => setIsMandatory(e.target.value === 'MANDATORY')}
              >
                <option value="MANDATORY">Mandatory</option>
                <option value="OPTIONAL">Optional</option>
              </select>
            </div>

            <div className="composer-field-group">
              <label htmlFor="add-req-due" className="composer-label">
                Due Date (Optional)
              </label>
              <input
                id="add-req-due"
                type="date"
                className="composer-input"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
          </div>
        </div>

        <div className="composer-field-group">
          <label htmlFor="add-req-desc" className="composer-label">
            Instructions / Description for Applicant <span className="req-star">*</span>
          </label>
          <textarea
            id="add-req-desc"
            className="composer-textarea"
            rows={3}
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Explain clearly why this additional document is requested and specify required stamps, notarization, dates, or translation details..."
            required
          />
        </div>

        <div className="composer-footer-row">
          <div className="composer-checkboxes">
            <label className="composer-checkbox-label">
              <input
                type="checkbox"
                checked={sendNotification}
                onChange={(e) => setSendNotification(e.target.checked)}
              />
              <span>Notify applicant immediately (In-App + Email)</span>
            </label>
            <label className="composer-checkbox-label">
              <input
                type="checkbox"
                checked={markDossierNeedsCorrection}
                onChange={(e) => setMarkDossierNeedsCorrection(e.target.checked)}
              />
              <span>Also set dossier status to Needs Correction</span>
            </label>
          </div>

          <button
            type="submit"
            className="btn-send-doc-request"
            disabled={isSubmitting || selectedApplicantIds.length === 0}
          >
            {isSubmitting
              ? 'Sending Request...'
              : selectedApplicantIds.length > 1
                ? `Send Request to ${selectedApplicantIds.length} Applicants`
                : 'Send Document Request'}
          </button>
        </div>
      </form>

      {/* --- REQUESTED ADDITIONAL DOCUMENTS LIST --- */}
      <div className="additional-req-history-header">
        <h4>Sent Additional Document Requests ({filteredRequests.length})</h4>
        <div className="grouped-toolbar" style={{ marginBottom: 0 }}>
          {applicants.length > 1 && (
            <div className="applicant-selector-bar compact-bar">
              <span className="applicant-selector-label">Applicant:</span>
              <div className="applicant-pills-list">
                <button
                  type="button"
                  className={`app-pill-btn ${listApplicantFilter === 'ALL' ? 'active' : ''}`}
                  onClick={() => setListApplicantFilter('ALL')}
                >
                  <span className="pill-name">All ({requests.length})</span>
                </button>
                {applicants.map((app, idx) => {
                  const count = requests.filter((r) => r.applicantId === app.id).length;
                  return (
                    <button
                      key={app.id}
                      type="button"
                      className={`app-pill-btn ${listApplicantFilter === app.id ? 'active' : ''}`}
                      onClick={() => setListApplicantFilter(app.id)}
                    >
                      <span className="pill-index">{idx + 1}.</span>
                      <span className="pill-name">{getApplicantFullName(app)}</span>
                      <span className="pill-pass">({count})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="status-filter-pills">
            {REQUEST_STATUS_FILTERS.map((sf) => (
              <button
                key={sf.value}
                type="button"
                className={`status-filter-btn ${listStatusFilter === sf.value ? 'active' : ''}`}
                onClick={() => setListStatusFilter(sf.value)}
              >
                {sf.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {groupedRequestsByApplicant.length === 0 ? (
        <div className="empty-docs-box compact-empty">
          <p>
            {requests.length === 0
              ? 'No custom additional document requests have been sent for this dossier yet.'
              : 'No additional document requests match the selected filters.'}
          </p>
        </div>
      ) : (
        <div className="applicant-groups-stack">
          {groupedRequestsByApplicant.map(({ applicant, index, isPrimary, items }) => {
            const fullName = getApplicantFullName(applicant);
            const roleLabel = formatRoleLabel(applicant.familyRole, isPrimary, isGroupOrCorporate);
            const ownerLabel = `${fullName} (${roleLabel})`;

            return (
              <section
                key={applicant.id}
                className={`applicant-group-card ${isPrimary ? 'group-primary' : ''}`}
              >
                <div className="applicant-group-header static-header">
                  <div className="group-header-left">
                    <span className={`group-index-badge ${isPrimary ? 'is-primary' : ''}`}>
                      #{index + 1}
                    </span>
                    <div className="group-title-meta">
                      <div className="group-name-line">
                        <h4>{fullName}</h4>
                        <span className={`roster-role-badge ${isPrimary ? 'role-primary' : 'role-member'}`}>
                          {roleLabel}
                        </span>
                      </div>
                      <span className="group-sub-meta font-mono">
                        Passport: {applicant.passportNumber || '—'}
                      </span>
                    </div>
                  </div>
                  <div className="group-header-right">
                    <span className="roster-stat-pill stat-neutral">
                      {items.length} {items.length === 1 ? 'Request' : 'Requests'}
                    </span>
                  </div>
                </div>

                <div className="applicant-group-body">
                  <div className="additional-req-cards-list">
                    {items.map((req) => {
                      const isEditing = editingRequestId === req.id;
                      const isBusy = busyRequestId === req.id;
                      const uploadedDoc = req.uploadedDocument
                        ? {
                            ...req.uploadedDocument,
                            additionalDocumentRequest: {
                              id: req.id,
                              documentCode: req.documentCode,
                              title: req.title,
                              description: req.description,
                              isMandatory: req.isMandatory,
                              dueDate: req.dueDate,
                              status: req.status,
                            },
                          }
                        : null;

                      return (
                        <div
                          key={req.id}
                          className={`additional-req-item-card status-${req.status.toLowerCase()}`}
                        >
                          {isEditing ? (
                            <div className="req-inline-editor">
                              <div className="composer-two-col">
                                <div className="composer-field-group">
                                  <label className="composer-label">Document Title</label>
                                  <input
                                    type="text"
                                    className="composer-input"
                                    value={editTitle}
                                    onChange={(e) => setEditTitle(e.target.value)}
                                  />
                                </div>
                                <div className="composer-sub-row">
                                  <div className="composer-field-group">
                                    <label className="composer-label">Requirement</label>
                                    <select
                                      className="composer-input"
                                      value={editMandatory ? 'MANDATORY' : 'OPTIONAL'}
                                      onChange={(e) => setEditMandatory(e.target.value === 'MANDATORY')}
                                    >
                                      <option value="MANDATORY">Mandatory</option>
                                      <option value="OPTIONAL">Optional</option>
                                    </select>
                                  </div>
                                  <div className="composer-field-group">
                                    <label className="composer-label">Due Date</label>
                                    <input
                                      type="date"
                                      className="composer-input"
                                      value={editDueDate}
                                      onChange={(e) => setEditDueDate(e.target.value)}
                                    />
                                  </div>
                                </div>
                              </div>
                              <div className="composer-field-group">
                                <label className="composer-label">Description / Instructions</label>
                                <textarea
                                  className="composer-textarea"
                                  rows={2}
                                  value={editDescription}
                                  onChange={(e) => setEditDescription(e.target.value)}
                                />
                              </div>
                              <div className="req-item-actions">
                                <button
                                  type="button"
                                  className="btn-cancel-edit btn-sm"
                                  onClick={() => setEditingRequestId(null)}
                                  disabled={isBusy}
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  className="btn-save-inputs btn-sm"
                                  onClick={() => handleSaveInlineEdit(req.id)}
                                  disabled={isBusy}
                                >
                                  {isBusy ? 'Saving...' : 'Save Changes'}
                                </button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="req-item-top">
                                <div className="req-item-title-block">
                                  <div className="req-item-badges">
                                    <code className="doc-vcms-code">{req.documentCode}</code>
                                    <span
                                      className={`req-priority-tag ${
                                        req.isMandatory ? 'tag-mandatory' : 'tag-optional'
                                      }`}
                                    >
                                      {req.isMandatory ? 'Mandatory' : 'Optional'}
                                    </span>
                                    {req.dueDate && (
                                      <span className="req-due-tag">
                                        Due: {String(req.dueDate).split('T')[0]}
                                      </span>
                                    )}
                                  </div>
                                  <h5>{req.title}</h5>
                                </div>
                                {getRequestStatusBadge(req.status)}
                              </div>

                              <p className="req-item-description">{req.description}</p>

                              {req.adminNotes && (
                                <div className="doc-notes-preview" style={{ marginTop: 8 }}>
                                  <strong>Review Note:</strong> {req.adminNotes}
                                </div>
                              )}

                              {uploadedDoc && (
                                <div className="req-uploaded-file-bar">
                                  <div className="req-file-info">
                                    <strong>Uploaded File:</strong>{' '}
                                    <span>{uploadedDoc.fileName}</span>{' '}
                                    <span className="doc-size">
                                      ({Math.max(1, Math.round((uploadedDoc.fileSize || 0) / 1024))} KB)
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    className="btn-examine-uploaded"
                                    onClick={() => onInspectDocument(uploadedDoc, ownerLabel)}
                                  >
                                    Examine & Verify File
                                  </button>
                                </div>
                              )}

                              <div className="req-item-footer">
                                <div className="req-audit-meta">
                                  <span>
                                    Requested by:{' '}
                                    <strong>{req.requestedBy?.fullName || 'Consular Officer'}</strong>
                                  </span>
                                  <span>·</span>
                                  <span>
                                    Created: {new Date(req.createdAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                  </span>
                                  {req.notifiedAt && (
                                    <>
                                      <span>·</span>
                                      <span>
                                        Notified: {new Date(req.notifiedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                      </span>
                                    </>
                                  )}
                                </div>

                                <div className="req-item-actions">
                                  {(req.status === 'REQUESTED' ||
                                    req.status === 'NEEDS_CORRECTION' ||
                                    req.status === 'REJECTED') && (
                                    <button
                                      type="button"
                                      className="btn-card-action"
                                      onClick={() => handleResendReminder(req)}
                                      disabled={isBusy}
                                    >
                                      Resend Reminder
                                    </button>
                                  )}
                                  {req.status !== 'VERIFIED' && req.status !== 'CANCELLED' && (
                                    <>
                                      <button
                                        type="button"
                                        className="btn-card-action"
                                        onClick={() => startInlineEdit(req)}
                                        disabled={isBusy}
                                      >
                                        Edit
                                      </button>
                                      <button
                                        type="button"
                                        className="btn-card-action btn-danger-subtle"
                                        onClick={() => handleCancelRequest(req)}
                                        disabled={isBusy}
                                      >
                                        Cancel
                                      </button>
                                    </>
                                  )}
                                  {!req.uploadedDocumentId && (
                                    <button
                                      type="button"
                                      className="btn-card-action btn-danger-subtle"
                                      onClick={() => handleDeleteRequest(req)}
                                      disabled={isBusy}
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

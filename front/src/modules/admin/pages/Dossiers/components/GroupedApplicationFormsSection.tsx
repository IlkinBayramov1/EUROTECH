import React, { useMemo, useState } from 'react';
import { vcmsApi, evaluateFrontendConditionSet } from '@/modules/admin/api/vcmsApi';
import { dossierService } from '@/shared/api/services/dossier.service';
import { useToast } from '@/shared/context/ToastContext';
import DynamicVcmsFormRenderer, {
  formatVcmsAnswerPayload,
  isVcmsValueFilled,
  type VcmsQuestionItem,
} from '@/modules/applicant/components/VcmsDynamicForm/DynamicVcmsFormRenderer';
import type { AdminApplicant, AdminDossier } from '@/shared/types/admin.types';
import {
  applyAliasedFieldChange,
  buildFormDataForApplicant,
  computeLegacy37PointFillStats,
  formatRoleLabel,
  formatVcmsDisplayValue,
  getApplicantFullName,
  hydrateApplicantVcmsAnswers,
} from '../utils/applicantFormHelpers';
import Harmonized37PointFields from './Harmonized37PointFields';

interface GroupedApplicationFormsSectionProps {
  dossier: AdminDossier;
  applicants: AdminApplicant[];
  primaryApplicantId: string | null;
  isGroupOrCorporate: boolean;
  isExporting: boolean;
  expandedIds: Record<string, boolean>;
  applicantFilter: string;
  highlightedApplicantId?: string | null;
  onApplicantFilterChange: (applicantId: string) => void;
  onToggleExpand: (applicantId: string) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onExportSchengenPdf: (applicant: AdminApplicant) => void;
  onDossierRefresh: () => Promise<void>;
}

export default function GroupedApplicationFormsSection({
  dossier,
  applicants,
  primaryApplicantId,
  isGroupOrCorporate,
  isExporting,
  expandedIds,
  applicantFilter,
  highlightedApplicantId,
  onApplicantFilterChange,
  onToggleExpand,
  onExpandAll,
  onCollapseAll,
  onExportSchengenPdf,
  onDossierRefresh,
}: GroupedApplicationFormsSectionProps) {
  const { showSuccess, showError } = useToast();

  const [vcmsViewMode, setVcmsViewMode] = useState<'ALL' | 'FILLED_ONLY'>('ALL');
  const [expanded37PointIds, setExpanded37PointIds] = useState<Record<string, boolean>>({});

  // Strictly isolated edit state: at most ONE applicant is editable at a time
  const [editingApplicantId, setEditingApplicantId] = useState<string | null>(null);
  const [editingFormData, setEditingFormData] = useState<Record<string, any>>({});
  const [editingVcmsAnswers, setEditingVcmsAnswers] = useState<Record<string, any>>({});
  const [initialEditingVcmsAnswers, setInitialEditingVcmsAnswers] = useState<Record<string, any>>({});
  const [vcmsDirty, setVcmsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const vcmsQuestions: VcmsQuestionItem[] = useMemo(() => {
    const qs = dossier.vcmsSchema?.questions;
    return Array.isArray(qs) ? (qs as VcmsQuestionItem[]) : [];
  }, [dossier.vcmsSchema]);

  const hasVcmsSchema = vcmsQuestions.length > 0;
  const vcmsVisaTypeName =
    dossier.visaType?.nameEn || dossier.vcmsSchema?.visaType?.nameEn || undefined;
  const vcmsVisaPurposeName =
    dossier.visaPurpose?.nameEn ||
    dossier.vcmsSchema?.visaPurpose?.nameEn ||
    dossier.vcmsSchema?.purpose?.nameEn ||
    undefined;

  const visibleApplicants = useMemo(() => {
    if (applicantFilter === 'ALL') return applicants;
    return applicants.filter((a) => a.id === applicantFilter);
  }, [applicants, applicantFilter]);

  const handleStartEditing = (app: AdminApplicant, isPrimary: boolean) => {
    if (editingApplicantId && editingApplicantId !== app.id) {
      const confirmed = window.confirm(
        'You have an active edit session on another applicant. Switch editing to this applicant and discard unsaved edits?'
      );
      if (!confirmed) return;
    }

    const hydratedForm = buildFormDataForApplicant(app, dossier, isPrimary);
    const hydratedVcms = hydrateApplicantVcmsAnswers(app, vcmsQuestions);

    setEditingApplicantId(app.id);
    setEditingFormData(hydratedForm);
    setEditingVcmsAnswers(hydratedVcms);
    setInitialEditingVcmsAnswers(hydratedVcms);
    setVcmsDirty(false);

    if (expandedIds[app.id] === false) {
      onToggleExpand(app.id);
    }
  };

  const handleCancelEditing = () => {
    setEditingApplicantId(null);
    setEditingFormData({});
    setEditingVcmsAnswers({});
    setInitialEditingVcmsAnswers({});
    setVcmsDirty(false);
  };

  const handleEditFieldChange = (field: string, value: any) => {
    setEditingFormData((prev) => applyAliasedFieldChange(prev, field, value));
  };

  const handleEditVcmsChange = (q: VcmsQuestionItem, val: any) => {
    setEditingVcmsAnswers((prev) => ({ ...prev, [q.questionCode]: val }));
    setVcmsDirty(true);

    if (q.schengenPdfFieldKey) {
      const normalizedVal = Array.isArray(val) ? val.join(', ') : val;
      setEditingFormData((prev) => applyAliasedFieldChange(prev, q.schengenPdfFieldKey!, normalizedVal));
    }
  };

  const handleSaveApplicant = async (app: AdminApplicant) => {
    if (!dossier.id || !app.id || editingApplicantId !== app.id) return;

    const targetDossierId = app.dossierId || dossier.id;
    setIsSaving(true);
    try {
      // 1. Persist VCMS answers for THIS exact applicant ID if modified
      if (vcmsDirty && hasVcmsSchema) {
        const vcmsPayload = vcmsQuestions
          .filter(
            (q) =>
              isVcmsValueFilled(q, editingVcmsAnswers[q.questionCode]) ||
              isVcmsValueFilled(q, initialEditingVcmsAnswers[q.questionCode])
          )
          .map((q) => formatVcmsAnswerPayload(q, editingVcmsAnswers[q.questionCode]));

        if (vcmsPayload.length > 0) {
          await vcmsApi.saveApplicantAnswers(targetDossierId, app.id, vcmsPayload);
        }
      }

      // 2. Persist harmonized 37-point inputs for THIS exact applicant ID
      await dossierService.updateApplicantForm(targetDossierId, app.id, editingFormData);

      const savedName =
        `${editingFormData.firstName || app.firstName || ''} ${editingFormData.lastName || app.lastName || ''}`.trim() ||
        getApplicantFullName(app);

      showSuccess(`Application form saved successfully for ${savedName}`);
      handleCancelEditing();
      await onDossierRefresh();
    } catch (err: any) {
      console.error('Failed to save applicant application form:', err);
      showError(err?.message || 'Failed to save applicant application form.');
    } finally {
      setIsSaving(false);
    }
  };

  const toggle37PointForApplicant = (applicantId: string) => {
    setExpanded37PointIds((prev) => ({
      ...prev,
      [applicantId]: !prev[applicantId],
    }));
  };

  const renderReadOnlyVcmsSummary = (app: AdminApplicant, answersMap: Record<string, any>) => {
    const visibleQs = vcmsQuestions
      .filter((q) => evaluateFrontendConditionSet(q, answersMap).isVisible)
      .sort(
        (a, b) =>
          (a.officialFormOrder ?? a.displayOrder ?? 0) -
          (b.officialFormOrder ?? b.displayOrder ?? 0)
      );

    const displayedQs =
      vcmsViewMode === 'FILLED_ONLY'
        ? visibleQs.filter((q) => isVcmsValueFilled(q, answersMap[q.questionCode]))
        : visibleQs;

    if (displayedQs.length === 0) {
      return (
        <div className="empty-docs-box compact-empty">
          <p>
            {vcmsViewMode === 'FILLED_ONLY'
              ? `No country questionnaire answers have been filled for ${getApplicantFullName(app)} yet.`
              : 'No active country questionnaire items apply to this applicant.'}
          </p>
        </div>
      );
    }

    const groupedByCategory: Record<string, VcmsQuestionItem[]> = {};
    for (const q of displayedQs) {
      const catTitle = q.categoryNameEn || 'Consular Questions';
      if (!groupedByCategory[catTitle]) groupedByCategory[catTitle] = [];
      groupedByCategory[catTitle].push(q);
    }

    return (
      <div className="vcms-readonly-sheet">
        <div className="vcms-readonly-meta-bar">
          <div>
            <strong>{dossier.country?.nameEn || 'Country'} Consular Questionnaire</strong>
            {(vcmsVisaTypeName || vcmsVisaPurposeName) && (
              <span className="vcms-readonly-sub">
                {vcmsVisaTypeName}
                {vcmsVisaTypeName && vcmsVisaPurposeName ? ' / ' : ''}
                {vcmsVisaPurposeName || ''}
              </span>
            )}
          </div>
          <span className="vcms-readonly-count-pill">
            {displayedQs.length} {vcmsViewMode === 'FILLED_ONLY' ? 'Filled' : 'Visible'}{' '}
            {displayedQs.length === 1 ? 'Question' : 'Questions'}
          </span>
        </div>

        <div className="vcms-categories-grid">
          {Object.entries(groupedByCategory).map(([categoryTitle, catQuestions]) => (
            <div key={categoryTitle} className="vcms-cat-card">
              <h5>{categoryTitle}</h5>
              <div className="vcms-qa-list">
                {catQuestions.map((q) => {
                  const evalState = evaluateFrontendConditionSet(q, answersMap);
                  const rawVal = answersMap[q.questionCode];
                  const filled = isVcmsValueFilled(q, rawVal);
                  const displayVal = filled ? formatVcmsDisplayValue(q, rawVal) : '';

                  return (
                    <div
                      key={q.configId || q.questionCode}
                      className={`vcms-qa-item ${filled ? 'is-filled' : 'is-empty'}`}
                    >
                      <div className="vcms-qa-question">
                        <code className="vcms-q-code">{q.questionCode}</code>
                        <span className="vcms-q-title">
                          {q.titleEn}
                          {evalState.isRequired && <span className="req-star">*</span>}
                        </span>
                      </div>
                      <div className="vcms-qa-answer">
                        {filled ? (
                          <span className="vcms-answer-text">{displayVal}</span>
                        ) : (
                          <span className="vcms-answer-missing">Not provided</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="tab-pane-questionnaire">
      <div className="questionnaire-top-action-bar grouped-pane-header">
        <div className="questionnaire-header" style={{ marginBottom: 0, paddingBottom: 0, borderBottom: 'none' }}>
          <h3>Filled Application Forms Grouped by Applicant</h3>
          <p>
            Inspect and regulate each applicant's filled country-specific questionnaire and harmonized 37-point consular record individually.
          </p>
        </div>

        <div className="group-expand-controls">
          {hasVcmsSchema && (
            <div className="view-mode-toggle" role="group" aria-label="Question filter">
              <button
                type="button"
                className={`toggle-mode-btn ${vcmsViewMode === 'ALL' ? 'active' : ''}`}
                onClick={() => setVcmsViewMode('ALL')}
              >
                All Questions
              </button>
              <button
                type="button"
                className={`toggle-mode-btn ${vcmsViewMode === 'FILLED_ONLY' ? 'active' : ''}`}
                onClick={() => setVcmsViewMode('FILLED_ONLY')}
              >
                Filled Only
              </button>
            </div>
          )}
          {applicants.length > 1 && (
            <>
              <button type="button" className="btn-group-control" onClick={onExpandAll}>
                Expand All
              </button>
              <button type="button" className="btn-group-control" onClick={onCollapseAll}>
                Collapse All
              </button>
            </>
          )}
        </div>
      </div>

      {/* Applicant Filter Bar */}
      {applicants.length > 1 && (
        <div className="applicant-selector-bar compact-bar" style={{ marginTop: 16 }}>
          <span className="applicant-selector-label">
            {isGroupOrCorporate ? 'Delegation Member:' : 'Applicant:'}
          </span>
          <div className="applicant-pills-list">
            <button
              type="button"
              className={`app-pill-btn ${applicantFilter === 'ALL' ? 'active' : ''}`}
              onClick={() => onApplicantFilterChange('ALL')}
            >
              <span className="pill-name">All Grouped ({applicants.length})</span>
            </button>
            {applicants.map((app, idx) => {
              const isPrim = Boolean(primaryApplicantId && app.id === primaryApplicantId);
              const pct =
                app.vcmsProgress && app.vcmsProgress.totalVisibleQuestions > 0
                  ? app.vcmsProgress.progressPct
                  : computeLegacy37PointFillStats(app, dossier, isPrim).pct;

              return (
                <button
                  key={app.id}
                  type="button"
                  className={`app-pill-btn ${applicantFilter === app.id ? 'active' : ''}`}
                  onClick={() => onApplicantFilterChange(app.id)}
                >
                  <span className="pill-index">{idx + 1}.</span>
                  <span className="pill-name">{getApplicantFullName(app)}</span>
                  <span className="pill-pass">({pct}%)</span>
                  {isPrim && <span className="pill-primary-tag">Primary</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Per-Applicant Application Form Group Cards */}
      <div className="applicant-groups-stack" style={{ marginTop: 18 }}>
        {visibleApplicants.map((app) => {
          const originalIdx = applicants.findIndex((a) => a.id === app.id);
          const isPrimary = Boolean(primaryApplicantId && app.id === primaryApplicantId);
          const roleLabel = formatRoleLabel(app.familyRole, isPrimary, isGroupOrCorporate);
          const fullName = getApplicantFullName(app);
          const isEditingThis = editingApplicantId === app.id;
          const isExpanded = isEditingThis || expandedIds[app.id] !== false;

          const baseFormData = buildFormDataForApplicant(app, dossier, isPrimary);
          const activeFormData = isEditingThis ? editingFormData : baseFormData;

          const baseVcmsAnswers = hydrateApplicantVcmsAnswers(app, vcmsQuestions);
          const activeVcmsAnswers = isEditingThis ? editingVcmsAnswers : baseVcmsAnswers;

          const hasVcmsProgress =
            app.vcmsProgress !== null &&
            app.vcmsProgress !== undefined &&
            app.vcmsProgress.totalVisibleQuestions > 0;
          const legacyStats = hasVcmsProgress
            ? null
            : computeLegacy37PointFillStats(app, dossier, isPrimary);

          const answeredCount = hasVcmsProgress
            ? app.vcmsProgress!.answeredVisibleQuestions
            : legacyStats!.filled;
          const totalCount = hasVcmsProgress
            ? app.vcmsProgress!.totalVisibleQuestions
            : legacyStats!.total;
          const completionPct = hasVcmsProgress
            ? app.vcmsProgress!.progressPct
            : legacyStats!.pct;

          const show37PointExpanded = !hasVcmsSchema || isEditingThis || Boolean(expanded37PointIds[app.id]);

          return (
            <section
              key={app.id}
              id={`form-group-${app.id}`}
              className={`applicant-group-card ${isPrimary ? 'group-primary' : ''} ${
                isEditingThis ? 'group-editing' : ''
              } ${highlightedApplicantId === app.id ? 'group-highlighted' : ''}`}
            >
              <div className="applicant-group-header form-group-header">
                <div
                  className="group-header-left clickable-header-left"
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
                  <span className={`group-index-badge ${isPrimary ? 'is-primary' : ''}`}>
                    #{originalIdx + 1}
                  </span>
                  <div className="group-title-meta">
                    <div className="group-name-line">
                      <h4>{fullName}</h4>
                      <span className={`roster-role-badge ${isPrimary ? 'role-primary' : 'role-member'}`}>
                        {roleLabel}
                      </span>
                      <span
                        className={`roster-stat-pill ${
                          completionPct >= 100
                            ? 'stat-verified'
                            : completionPct > 0
                              ? 'stat-pending'
                              : 'stat-neutral'
                        }`}
                      >
                        {answeredCount} / {totalCount} Answered ({completionPct}%)
                      </span>
                    </div>
                    <span className="group-sub-meta font-mono">
                      Passport: {app.passportNumber || '—'}
                    </span>
                  </div>
                </div>

                <div className="group-header-actions">
                  <button
                    type="button"
                    className="btn-card-action"
                    onClick={() => onExportSchengenPdf(app)}
                    disabled={isExporting}
                    title={`Generate Harmonized Schengen PDF for ${fullName}`}
                  >
                    Schengen PDF
                  </button>

                  {!isEditingThis ? (
                    <button
                      type="button"
                      className="btn-edit-inputs btn-sm"
                      onClick={() => handleStartEditing(app, isPrimary)}
                    >
                      Tune / Edit Inputs
                    </button>
                  ) : (
                    <div className="edit-mode-btn-group">
                      <button
                        type="button"
                        className="btn-cancel-edit btn-sm"
                        onClick={handleCancelEditing}
                        disabled={isSaving}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn-save-inputs btn-sm"
                        onClick={() => handleSaveApplicant(app)}
                        disabled={isSaving}
                      >
                        {isSaving ? 'Saving...' : 'Save Changes'}
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    className="btn-chevron-toggle"
                    onClick={() => onToggleExpand(app.id)}
                    aria-expanded={isExpanded}
                    aria-label={isExpanded ? `Collapse ${fullName}` : `Expand ${fullName}`}
                  >
                    <span className={`group-chevron ${isExpanded ? 'open' : ''}`}>
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="6 9 12 15 18 9" />
                      </svg>
                    </span>
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div className="applicant-group-body">
                  {isEditingThis && (
                    <div className="editing-alert-banner">
                      <div className="editing-alert-text">
                        <strong>Editing Mode Active:</strong> You are regulating form inputs exclusively for{' '}
                        <span>
                          {editingFormData.firstName || app.firstName}{' '}
                          {editingFormData.lastName || app.lastName}
                        </span>{' '}
                        ({roleLabel}). Modifications will be saved only to this applicant record.
                      </div>
                      <div className="editing-alert-actions">
                        <button
                          type="button"
                          className="btn-cancel-sm"
                          onClick={handleCancelEditing}
                          disabled={isSaving}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="btn-save-sm"
                          onClick={() => handleSaveApplicant(app)}
                          disabled={isSaving}
                        >
                          {isSaving ? 'Saving...' : 'Save to DB'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 1. Country-Specific VCMS Questionnaire */}
                  {hasVcmsSchema && (
                    <div className="applicant-vcms-block">
                      {isEditingThis ? (
                        <DynamicVcmsFormRenderer
                          questions={vcmsQuestions}
                          answers={activeVcmsAnswers}
                          onAnswerChange={handleEditVcmsChange}
                          stepFilter={null}
                          countryName={dossier.country?.nameEn}
                          visaTypeName={vcmsVisaTypeName}
                          visaPurposeName={vcmsVisaPurposeName}
                          readOnly={false}
                        />
                      ) : (
                        renderReadOnlyVcmsSummary(app, activeVcmsAnswers)
                      )}
                    </div>
                  )}

                  {/* 2. Harmonized 37-Point Consular Record */}
                  {hasVcmsSchema ? (
                    <div className="legacy-37-collapsible">
                      <button
                        type="button"
                        className="legacy-37-toggle-btn"
                        onClick={() => toggle37PointForApplicant(app.id)}
                        disabled={isEditingThis}
                      >
                        <span>
                          Harmonized 37-Point Consular Record (Official Schengen PDF Mapping)
                        </span>
                        <span className="legacy-37-toggle-state">
                          {show37PointExpanded ? 'Hide 37-Point Fields' : 'Show 37-Point Fields'}
                        </span>
                      </button>

                      {show37PointExpanded && (
                        <div className="legacy-37-body">
                          <Harmonized37PointFields
                            formData={activeFormData}
                            applicant={app}
                            dossierCountryName={dossier.country?.nameEn}
                            isEditing={isEditingThis}
                            onFieldChange={handleEditFieldChange}
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <Harmonized37PointFields
                      formData={activeFormData}
                      applicant={app}
                      dossierCountryName={dossier.country?.nameEn}
                      isEditing={isEditingThis}
                      onFieldChange={handleEditFieldChange}
                    />
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

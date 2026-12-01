import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/shared/context/AuthContext';
import { dossierService } from '@/shared/api/services/dossier.service';
import { vcmsApi, evaluateFrontendConditionSet } from '@/modules/admin/api/vcmsApi';
import { useToast } from '@/shared/context/ToastContext';
import { storage } from '@/shared/utils/storage';
import { getFileUrl } from '@/shared/utils/file.util';
import {
  extractHydratedVcmsAnswer,
  isVcmsValueFilled,
  type VcmsQuestionItem,
} from '@/modules/applicant/components/VcmsDynamicForm/DynamicVcmsFormRenderer';
import { exportApplicantVcmsCsv } from '@/modules/applicant/utils/exportVcmsCsv';
import './ClientApplication.css';

interface ApplicantData {
  id: string;
  type: 'Primary' | 'Co-Applicant';
  firstName: string;
  lastName: string;
  status: 'completed' | 'in-progress' | 'not-started';
  progress: number;
  answeredCount: number;
  totalCount: number;
  formData?: Record<string, any>;
  passportNumber?: string;
  birthDate?: string;
  nationality?: string;
  gender?: string;
  questionAnswers?: any[];
}

function computeApplicantVcmsStats(
  applicant: any,
  schemaQuestions: VcmsQuestionItem[]
): { progress: number; answeredCount: number; totalCount: number } {
  if (schemaQuestions.length > 0) {
    const qByCode = new Map(schemaQuestions.map((q) => [q.questionCode, q]));
    const answersMap: Record<string, any> = {};
    for (const ans of applicant.questionAnswers || []) {
      answersMap[ans.questionCode] = extractHydratedVcmsAnswer(ans, qByCode.get(ans.questionCode));
    }

    const visibleQs = schemaQuestions.filter((q) => evaluateFrontendConditionSet(q, answersMap).isVisible);
    const totalCount = visibleQs.length;
    const answeredCount = visibleQs.filter((q) => isVcmsValueFilled(q, answersMap[q.questionCode])).length;
    const progress = totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;
    return { progress, answeredCount, totalCount };
  }

  const savedPct = applicant.formDataJson?.formProgress;
  const progress =
    typeof savedPct === 'number' && !isNaN(savedPct) ? Math.max(0, Math.min(100, Math.round(savedPct))) : 0;
  return {
    progress,
    answeredCount: Number(applicant.formDataJson?.vcmsAnsweredCount || 0),
    totalCount: Number(applicant.formDataJson?.vcmsTotalCount || 0),
  };
}

export default function ClientApplication() {
  const { user } = useAuth();
  const { showSuccess, showError } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const [isLoading, setIsLoading] = useState(true);
  const [dossiers, setDossiers] = useState<any[]>([]);
  const [selectedDossierId, setSelectedDossierId] = useState<string>('');
  const [schemaQuestions, setSchemaQuestions] = useState<VcmsQuestionItem[]>([]);
  const [schemaMeta, setSchemaMeta] = useState<{ visaTypeName?: string; visaPurposeName?: string }>({});

  // Add Applicant Modal States
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newFirstName, setNewFirstName] = useState('');
  const [newLastName, setNewLastName] = useState('');
  const [newPassportNumber, setNewPassportNumber] = useState('');
  const [newNationality, setNewNationality] = useState('Azerbaijan');
  const [newFamilyRole, setNewFamilyRole] = useState<'SPOUSE' | 'CHILD' | 'DEPENDENT' | 'OTHER'>('OTHER');

  // Download Format Modal States (PDF / Excel)
  const [downloadTargetApp, setDownloadTargetApp] = useState<ApplicantData | null>(null);
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  const portalBase = useMemo(() => {
    if (location.pathname.startsWith('/corporate')) return '/corporate';
    if (location.pathname.startsWith('/agent')) return '/agent';
    return '/client';
  }, [location.pathname]);

  const loadDossiersFromBackend = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await dossierService.getMyDossiers();
      const list: any[] = res.data?.dossiers || [];
      setDossiers(list);

      if (list.length > 0) {
        const storedId = storage.getActiveDossierId();
        const chosen =
          list.find((d) => d.id === selectedDossierId) ||
          list.find((d) => d.id === storedId) ||
          list[0];

        setSelectedDossierId(chosen.id);
        storage.setActiveDossierId(chosen.id);

        if ((!chosen.applicants || chosen.applicants.length === 0) && user) {
          const nameParts = (user.fullName || '').trim().split(' ').filter(Boolean);
          const pFirst = nameParts[0] || 'Applicant';
          const pLast = nameParts.slice(1).join(' ') || '';
          try {
            const createRes = await dossierService.addApplicants(chosen.id, [
              {
                firstName: pFirst,
                lastName: pLast,
                passportNumber: user.passportNumber || '',
                nationality: 'AZ',
                formDataJson: {
                  firstName: pFirst,
                  lastName: pLast,
                  passportNumber: user.passportNumber || '',
                  homeEmail: user.email || '',
                  homePhone: user.phone || '',
                  nationality: 'Azerbaijan',
                },
              },
            ]);
            if (createRes.data?.applicants) {
              chosen.applicants = createRes.data.applicants;
              setDossiers([...list]);
            }
          } catch (addErr) {
            console.error('Error auto-creating primary applicant:', addErr);
          }
        }
      }
    } catch (err) {
      console.warn('Failed to load dossiers:', err);
    } finally {
      setIsLoading(false);
    }
  }, [selectedDossierId, user]);

  useEffect(() => {
    loadDossiersFromBackend();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activeDossier = useMemo(() => {
    if (!dossiers.length) return null;
    return dossiers.find((d) => d.id === selectedDossierId) || dossiers[0];
  }, [dossiers, selectedDossierId]);

  useEffect(() => {
    if (!activeDossier?.id) {
      setSchemaQuestions([]);
      setSchemaMeta({});
      return;
    }

    let cancelled = false;
    const firstAppId = activeDossier.applicants?.[0]?.id;
    const loader = firstAppId
      ? vcmsApi.getApplicantAnswers(activeDossier.id, firstAppId).then((res) => ({
          questions: res.data?.schema?.questions || [],
          visaTypeName: res.data?.visaType?.nameEn || activeDossier.visaType?.nameEn,
          visaPurposeName:
            res.data?.visaPurpose?.nameEn ||
            res.data?.schema?.purpose?.nameEn ||
            activeDossier.visaPurpose?.nameEn,
        }))
      : activeDossier.visaPurposeId
        ? vcmsApi.getPublicPurposeFormSchema(activeDossier.visaPurposeId).then((res) => ({
            questions: res.data?.questions || [],
            visaTypeName: activeDossier.visaType?.nameEn || res.data?.purpose?.visaType?.nameEn,
            visaPurposeName: activeDossier.visaPurpose?.nameEn || res.data?.purpose?.nameEn,
          }))
        : Promise.resolve({
            questions: [],
            visaTypeName: activeDossier.visaType?.nameEn,
            visaPurposeName: activeDossier.visaPurpose?.nameEn,
          });

    loader
      .then((info) => {
        if (!cancelled) {
          setSchemaQuestions(info.questions);
          setSchemaMeta({
            visaTypeName: info.visaTypeName,
            visaPurposeName: info.visaPurposeName,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setSchemaQuestions([]);
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeDossier?.id,
    activeDossier?.visaPurposeId,
    activeDossier?.visaType?.nameEn,
    activeDossier?.visaPurpose?.nameEn,
    activeDossier?.applicants?.length,
  ]);

  const applicants: ApplicantData[] = useMemo(() => {
    const dbApplicants = activeDossier?.applicants || [];
    const hasExplicitPrimary = dbApplicants.some((x: any) => x.familyRole === 'PRIMARY');
    return dbApplicants.map((a: any, idx: number) => {
      const formObj = a.formDataJson && typeof a.formDataJson === 'object' ? a.formDataJson : {};
      const stats = computeApplicantVcmsStats(a, schemaQuestions);
      const isPrimary = a.familyRole === 'PRIMARY' || (!hasExplicitPrimary && idx === 0);
      return {
        id: a.id,
        type: isPrimary ? 'Primary' : 'Co-Applicant',
        firstName: a.firstName || formObj.firstName || '',
        lastName: a.lastName || formObj.lastName || '',
        status:
          stats.progress >= 100 && stats.totalCount > 0
            ? 'completed'
            : stats.progress > 0
              ? 'in-progress'
              : 'not-started',
        progress: stats.progress,
        answeredCount: stats.answeredCount,
        totalCount: stats.totalCount,
        formData: formObj,
        passportNumber: a.passportNumber || formObj.passportNumber || '',
        birthDate: a.birthDate ? String(a.birthDate).split('T')[0] : formObj.birthDate || '',
        nationality: a.nationality || formObj.nationality || 'Azerbaijan',
        gender: a.gender || formObj.gender || '',
        questionAnswers: a.questionAnswers || [],
      };
    });
  }, [activeDossier, schemaQuestions]);

  const handleSelectDossier = (newId: string) => {
    setSelectedDossierId(newId);
    storage.setActiveDossierId(newId);
  };

  // Navigate directly to the UnifiedApplicantWorkspace (identical to post-registration flow)
  const handleEditApplicant = (app: ApplicantData) => {
    if (!activeDossier?.id) return;
    storage.setActiveDossierId(activeDossier.id);
    navigate(`${portalBase}/application/${activeDossier.id}/applicant/${app.id}`);
  };

  const handleConfirmAddApplicant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFirstName.trim()) {
      showError('Please enter applicant given name.');
      return;
    }
    if (!newPassportNumber.trim()) {
      showError('Please enter applicant passport number.');
      return;
    }
    if (!activeDossier?.id) {
      showError('Active dossier not found. Please start an application first.');
      return;
    }

    const fn = newFirstName.trim();
    const ln = newLastName.trim();
    const pNum = newPassportNumber.trim().toUpperCase();
    const nat = newNationality.trim() || 'Azerbaijan';

    const hasExistingApplicants = (activeDossier.applicants || []).length > 0;
    const assignedRole = hasExistingApplicants ? newFamilyRole : 'PRIMARY';

    try {
      await dossierService.addApplicants(activeDossier.id, [
        {
          firstName: fn,
          lastName: ln,
          passportNumber: pNum,
          nationality: nat,
          familyRole: assignedRole as any,
          formDataJson: {
            firstName: fn,
            lastName: ln,
            passportNumber: pNum,
            nationality: nat,
          },
        },
      ]);

      showSuccess(`Co-applicant ${fn} ${ln} added to dossier.`);
      await loadDossiersFromBackend();
      setNewFirstName('');
      setNewLastName('');
      setNewPassportNumber('');
      setNewNationality('Azerbaijan');
      setNewFamilyRole('OTHER');
      setIsAddModalOpen(false);
    } catch (err: any) {
      showError(err?.response?.data?.message || err?.message || 'Failed to add applicant.');
    }
  };

  const handleRemoveApplicant = async (appId: string) => {
    const appToRemove = applicants.find((a) => a.id === appId);
    if (!window.confirm(`Are you sure you want to remove ${appToRemove?.firstName} ${appToRemove?.lastName}?`)) {
      return;
    }
    if (!activeDossier?.id) return;
    try {
      await dossierService.deleteApplicant(activeDossier.id, appId);
      showSuccess('Applicant removed from dossier.');
      await loadDossiersFromBackend();
    } catch (err: any) {
      showError(err?.response?.data?.message || err?.message || 'Failed to remove applicant.');
    }
  };

  const handleDownloadPdf = async (app: ApplicantData) => {
    if (!activeDossier?.id) return;
    const appForm = {
      ...(app.formData || {}),
      firstName: app.firstName || app.formData?.firstName,
      lastName: app.lastName || app.formData?.lastName,
      passportNumber: app.passportNumber || app.formData?.passportNumber,
      nationality: app.nationality || app.formData?.nationality,
      gender: app.gender || app.formData?.gender,
      birthDate: app.birthDate || app.formData?.birthDate,
    };
    try {
      const res = await dossierService.getApplicationFormPdf(activeDossier.id, app.id, appForm);
      if (res.data?.downloadUrl) {
        const fullUrl = getFileUrl(res.data.downloadUrl);
        const fileRes = await fetch(fullUrl);
        if (!fileRes.ok) {
          throw new Error(`File fetch failed with status ${fileRes.status}`);
        }
        const blob = await fileRes.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = res.data.fileName || `Application_Form_${app.firstName}_${app.lastName}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
        showSuccess(`Official Application Form (PDF) downloaded for ${app.firstName} ${app.lastName}.`);
        setIsDownloadModalOpen(false);
      }
    } catch (err) {
      console.error('Download PDF error:', err);
      showError('Failed to generate application PDF. Please try again.');
    }
  };

  const handleDownloadExcel = async (app: ApplicantData) => {
    if (!activeDossier?.id) return;
    setExportingCsv(true);
    try {
      await exportApplicantVcmsCsv({
        dossierId: activeDossier.id,
        dossierNumber: activeDossier.dossierNumber,
        destinationName: activeDossier.country?.nameEn,
        visaTypeName: schemaMeta.visaTypeName || activeDossier.visaType?.nameEn,
        visaPurposeName: schemaMeta.visaPurposeName || activeDossier.visaPurpose?.nameEn,
        applicant: app,
      });
      showSuccess(`Application data for ${app.firstName} ${app.lastName} exported to CSV/Excel.`);
      setIsDownloadModalOpen(false);
    } catch (err) {
      console.error('Export CSV error:', err);
      showError('Failed to export application answers.');
    } finally {
      setExportingCsv(false);
    }
  };

  const destName = activeDossier?.country?.nameEn || activeDossier?.country?.nameAz || '';
  const vType = schemaMeta.visaTypeName || activeDossier?.visaType?.nameEn || '';
  const vPurpose = schemaMeta.visaPurposeName || activeDossier?.visaPurpose?.nameEn || '';

  return (
    <div className="app-form-content fade-in">
      <div className="app-form-header" style={{ flexWrap: 'wrap', gap: 16 }}>
        <div className="header-text">
          <h1 className="docs-title">Applications</h1>
          <p className="docs-subtitle">
            Select an applicant below to open their consular workspace (questionnaire, documents, appointment &amp; packages).
          </p>
          {activeDossier && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
              {destName && (
                <span
                  style={{
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    padding: '4px 10px',
                    borderRadius: 999,
                    background: '#eff6ff',
                    color: '#1d4ed8',
                    border: '1px solid #bfdbfe',
                  }}
                >
                  Destination: {destName}
                </span>
              )}
              {vType && (
                <span
                  style={{
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    padding: '4px 10px',
                    borderRadius: 999,
                    background: '#f1f5f9',
                    color: '#334155',
                    border: '1px solid #cbd5e1',
                  }}
                >
                  {vType}
                </span>
              )}
              {vPurpose && (
                <span
                  style={{
                    fontSize: '0.78rem',
                    fontWeight: 700,
                    padding: '4px 10px',
                    borderRadius: 999,
                    background: '#f8fafc',
                    color: '#334155',
                    border: '1px solid #e2e8f0',
                  }}
                >
                  Purpose: {vPurpose}
                </span>
              )}
              <span
                style={{
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  padding: '4px 10px',
                  borderRadius: 999,
                  background: '#f8fafc',
                  color: '#475569',
                  border: '1px solid #e2e8f0',
                }}
              >
                {schemaQuestions.length} Configured {schemaQuestions.length === 1 ? 'Question' : 'Questions'}
              </span>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {dossiers.length > 1 && (
            <select
              aria-label="Select Active Dossier"
              value={activeDossier?.id || ''}
              onChange={(e) => handleSelectDossier(e.target.value)}
              style={{
                padding: '9px 12px',
                borderRadius: 8,
                border: '1px solid var(--color-border)',
                background: 'var(--color-surface)',
                color: 'var(--color-primary)',
                fontSize: '0.86rem',
                fontWeight: 600,
                minWidth: 230,
              }}
            >
              {dossiers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.dossierNumber || d.id.slice(0, 8)} — {d.country?.nameEn || 'Destination'}
                  {d.visaPurpose?.nameEn ? ` (${d.visaPurpose.nameEn})` : ''}
                </option>
              ))}
            </select>
          )}

          <button className="btn-primary" onClick={() => setIsAddModalOpen(true)} disabled={!activeDossier}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            New Applicant
          </button>
        </div>
      </div>

      {isLoading ? (
        <div style={{ textAlign: 'center', padding: '60px 20px' }}>
          <div
            style={{
              width: 40,
              height: 40,
              border: '3px solid #e2e8f0',
              borderTopColor: '#2563eb',
              borderRadius: '50%',
              margin: '0 auto 14px',
              animation: 'spin 1s linear infinite',
            }}
          />
          <p style={{ color: 'var(--color-neutral)', fontSize: '0.94rem' }}>Loading dossier applicants...</p>
        </div>
      ) : applicants.length === 0 ? (
        <div
          className="empty-state-card"
          style={{
            textAlign: 'center',
            padding: '56px 20px',
            background: 'var(--color-surface)',
            borderRadius: 12,
            border: '1px dashed var(--color-border)',
          }}
        >
          <p style={{ color: 'var(--color-neutral)', fontSize: '0.98rem', marginBottom: 16 }}>
            No registered applicants found for this dossier.
          </p>
          {activeDossier ? (
            <button className="btn-primary" onClick={() => setIsAddModalOpen(true)}>
              Add Primary Applicant
            </button>
          ) : (
            <button className="btn-primary" onClick={() => navigate('/individual/wizard')}>
              Start New Application
            </button>
          )}
        </div>
      ) : (
        <div className="applicants-grid-view">
          {applicants.map((app) => (
            <div key={app.id} className="applicant-profile-card">
              <div className="profile-card-header">
                <div className="profile-avatar">
                  {(app.firstName.charAt(0) || 'A').toUpperCase()}
                  {(app.lastName.charAt(0) || 'P').toUpperCase()}
                </div>
                <div className="profile-info">
                  <h3>
                    {app.firstName} {app.lastName}
                  </h3>
                  <span className="profile-type">
                    {app.type.toUpperCase()}
                    {app.passportNumber ? ` · ${app.passportNumber}` : ''}
                  </span>
                </div>
                <div className={`profile-status ${app.status}`}>
                  {app.status === 'completed'
                    ? 'COMPLETED'
                    : app.status === 'in-progress'
                      ? 'IN PROGRESS'
                      : 'NOT STARTED'}
                </div>
              </div>

              <div className="profile-progress-bar">
                <div className="progress-fill" style={{ width: `${app.progress}%` }} />
              </div>

              <div className="profile-card-actions">
                <div className="progress-text">
                  {app.progress}% Complete
                  {app.totalCount > 0 ? ` (${app.answeredCount}/${app.totalCount})` : ''}
                </div>
                <div className="action-buttons">
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ padding: '7px 14px', fontSize: '0.82rem', gap: 6 }}
                    title="Open Consular Application Workspace"
                    onClick={() => handleEditApplicant(app)}
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                    </svg>
                    Edit Application
                  </button>

                  <button
                    type="button"
                    className="btn-icon-action"
                    title="Download Application (PDF / Excel)"
                    onClick={() => {
                      setDownloadTargetApp(app);
                      setIsDownloadModalOpen(true);
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                  </button>

                  {app.type !== 'Primary' && (
                    <button
                      type="button"
                      className="btn-icon-action danger"
                      title="Remove Co-Applicant"
                      onClick={() => handleRemoveApplicant(app.id)}
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                        <line x1="10" y1="11" x2="10" y2="17" />
                        <line x1="14" y1="11" x2="14" y2="17" />
                      </svg>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ADD CO-APPLICANT MODAL */}
      {isAddModalOpen && (
        <div className="premium-modal-overlay fade-in" onClick={() => setIsAddModalOpen(false)}>
          <div className="premium-modal-container slide-up" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-header-info">
                <span className="modal-badge">Visa Dossier</span>
                <h2>Add Co-Applicant</h2>
              </div>
              <button className="btn-modal-close" onClick={() => setIsAddModalOpen(false)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <form onSubmit={handleConfirmAddApplicant}>
              <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <p style={{ fontSize: '0.88rem', color: 'var(--color-neutral)' }}>
                  Add a family member or travel companion to this dossier.
                </p>
                <div className="wizard-input-group">
                  <label>Given Name *</label>
                  <input
                    type="text"
                    value={newFirstName}
                    onChange={(e) => setNewFirstName(e.target.value)}
                    className="premium-input"
                    placeholder="e.g. Ali"
                    required
                    autoFocus
                  />
                </div>
                <div className="wizard-input-group">
                  <label>Surname *</label>
                  <input
                    type="text"
                    value={newLastName}
                    onChange={(e) => setNewLastName(e.target.value)}
                    className="premium-input"
                    placeholder="e.g. Aliyev"
                    required
                  />
                </div>
                <div className="wizard-input-group">
                  <label>Passport Number *</label>
                  <input
                    type="text"
                    value={newPassportNumber}
                    onChange={(e) => setNewPassportNumber(e.target.value)}
                    className="premium-input"
                    placeholder="e.g. C00000000"
                    required
                  />
                </div>
                <div className="wizard-input-group">
                  <label>Nationality</label>
                  <input
                    type="text"
                    value={newNationality}
                    onChange={(e) => setNewNationality(e.target.value)}
                    className="premium-input"
                    placeholder="Azerbaijan"
                  />
                </div>
                {(activeDossier?.applicants || []).length > 0 && (
                  <div className="wizard-input-group">
                    <label>Relationship / Role</label>
                    <select
                      value={newFamilyRole}
                      onChange={(e) => setNewFamilyRole(e.target.value as 'SPOUSE' | 'CHILD' | 'DEPENDENT' | 'OTHER')}
                      className="premium-input"
                    >
                      <option value="OTHER">Co-Applicant / Travel Companion</option>
                      <option value="SPOUSE">Spouse</option>
                      <option value="CHILD">Child</option>
                      <option value="DEPENDENT">Dependent</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="modal-footer" style={{ marginTop: 16 }}>
                <button type="button" className="btn-modal-secondary" onClick={() => setIsAddModalOpen(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn-modal-primary">
                  Add Applicant
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DOWNLOAD FORMAT MODAL (PDF / EXCEL) */}
      {isDownloadModalOpen && downloadTargetApp && (
        <div className="premium-modal-overlay fade-in" onClick={() => setIsDownloadModalOpen(false)}>
          <div className="premium-modal-container slide-up" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-header-info">
                <span className="modal-badge">Official Consular Export</span>
                <h2>Export Application Dossier</h2>
              </div>
              <button className="btn-modal-close" onClick={() => setIsDownloadModalOpen(false)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <p style={{ fontSize: '0.9rem', color: 'var(--color-neutral)' }}>
                Select the export format for{' '}
                <strong>
                  {downloadTargetApp.firstName} {downloadTargetApp.lastName}
                </strong>
                :
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <button
                  type="button"
                  onClick={() => handleDownloadPdf(downloadTargetApp)}
                  className="format-select-card"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    padding: '14px 16px',
                    background: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 10,
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 8,
                      background: 'rgba(239, 68, 68, 0.1)',
                      color: '#ef4444',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 24, height: 24 }}>
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                      <polyline points="14 2 14 8 20 8" />
                      <line x1="16" y1="13" x2="8" y2="13" />
                      <line x1="16" y1="17" x2="8" y2="17" />
                      <polyline points="10 9 9 9 8 9" />
                    </svg>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <strong style={{ fontSize: '0.95rem', color: 'var(--color-primary)' }}>
                        Official Application Form (PDF)
                      </strong>
                      <span
                        style={{
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: 4,
                          background: 'rgba(239, 68, 68, 0.15)',
                          color: '#ef4444',
                        }}
                      >
                        .PDF
                      </span>
                    </div>
                    <span style={{ fontSize: '0.8rem', color: 'var(--color-neutral)', display: 'block', marginTop: 2 }}>
                      Print-ready consular application PDF populated from your saved answers.
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={exportingCsv}
                  onClick={() => handleDownloadExcel(downloadTargetApp)}
                  className="format-select-card"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    padding: '14px 16px',
                    background: 'var(--color-surface)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 10,
                    cursor: exportingCsv ? 'wait' : 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 8,
                      background: 'rgba(16, 185, 129, 0.1)',
                      color: '#10b981',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 24, height: 24 }}>
                      <rect x="3" y="3" width="18" height="18" rx="2" />
                      <path d="M3 9h18" />
                      <path d="M3 15h18" />
                      <path d="M9 3v18" />
                      <path d="M15 3v18" />
                    </svg>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <strong style={{ fontSize: '0.95rem', color: 'var(--color-primary)' }}>
                        {exportingCsv ? 'Preparing CSV...' : 'Consular Data Sheet (Excel / CSV)'}
                      </strong>
                      <span
                        style={{
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: 4,
                          background: 'rgba(16, 185, 129, 0.15)',
                          color: '#10b981',
                        }}
                      >
                        .CSV
                      </span>
                    </div>
                    <span style={{ fontSize: '0.8rem', color: 'var(--color-neutral)', display: 'block', marginTop: 2 }}>
                      Excel-compatible table of all configured questions and answers for this destination.
                    </span>
                  </div>
                </button>
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" className="btn-modal-secondary" onClick={() => setIsDownloadModalOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

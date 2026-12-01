import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { vcmsApi, evaluateFrontendConditionSet } from '@/modules/admin/api/vcmsApi';
import { useToast } from '@/shared/context/ToastContext';
import DynamicVcmsFormRenderer, {
  extractHydratedVcmsAnswer,
  formatVcmsAnswerPayload,
  isVcmsValueFilled,
  validateVcmsQuestionValue,
  type VcmsCategoryItem,
  type VcmsQuestionItem,
} from '../VcmsDynamicForm/DynamicVcmsFormRenderer';
import type { DossierContext } from '../../types/applicant.types';
import './SchengenQuestionnaire.css';

export interface MrzSyncPayload {
  seq: number;
  data: Record<string, any>;
}

interface SchengenQuestionnaireProps {
  applicantId?: string;
  formData?: Record<string, any>;
  onFieldChange?: (field: string, value: any) => void;
  dossier: DossierContext | null;
  onOpenMrzModal?: () => void;
  onSaveForm?: () => void | Promise<void>;
  isCorporateMode?: boolean;
  mrzPayload?: MrzSyncPayload | null;
  saveSignal?: number;
  onProgressChange?: (pct: number, meta?: { answered: number; total: number }) => void;
  onSaved?: (result?: any) => void;
  onFinish?: () => void;
  readOnly?: boolean;
}

const PDF_KEY_ALIASES: Record<string, string[]> = {
  firstName: ['firstName', 'firstNames', 'givenName'],
  lastName: ['lastName', 'surname', 'familyName'],
  passportNumber: ['passportNumber', 'travelDocumentNumber'],
  birthDate: ['birthDate', 'dateOfBirth', 'dob'],
  passportExpiry: ['passportExpiry', 'expirationDate', 'expiryDate', 'passportExpiryDate'],
  nationality: ['nationality', 'currentNationality'],
  gender: ['gender', 'sex'],
  homeEmail: ['homeEmail', 'applicantEmail', 'email'],
  homePhone: ['homePhone', 'applicantPhone', 'phone'],
};

const COUNTRY_NAME_TO_CODE: Record<string, string> = {
  azerbaijan: 'AZ',
  france: 'FR',
  germany: 'DE',
  hungary: 'HU',
  italy: 'IT',
  spain: 'ES',
  austria: 'AT',
  poland: 'PL',
  'czech republic': 'CZ',
  netherlands: 'NL',
  belgium: 'BE',
  switzerland: 'CH',
  turkey: 'TR',
  'united kingdom': 'GB',
  'united states': 'US',
  georgia: 'GE',
};

function resolveCanonicalPdfKey(pdfKey?: string | null): string | null {
  if (!pdfKey) return null;
  const lower = String(pdfKey).trim().toLowerCase();
  for (const [canonical, aliases] of Object.entries(PDF_KEY_ALIASES)) {
    if (aliases.some((a) => a.toLowerCase() === lower)) {
      return canonical;
    }
  }
  return pdfKey;
}

function matchValueForQuestion(q: VcmsQuestionItem, rawValue: any): any {
  if (rawValue === undefined || rawValue === null) return null;
  const str = String(rawValue).trim();
  if (!str) return null;

  const type = String(q.answerType || 'TEXT').toUpperCase();
  if (type === 'DATE') {
    const iso = str.includes('T') ? str.split('T')[0] : str;
    return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
  }

  if (type === 'SINGLE_SELECT' || type === 'COUNTRY_SELECT') {
    const opts = q.options || [];
    const upper = str.toUpperCase();
    const lower = str.toLowerCase();

    if (opts.length > 0) {
      const exact = opts.find(
        (o) =>
          String(o.optionCode || '').toUpperCase() === upper ||
          String(o.labelEn || '').toLowerCase() === lower ||
          String(o.labelAz || '').toLowerCase() === lower
      );
      if (exact) return exact.optionCode;

      // Gender fuzzy match (e.g. MALE / M / Male -> OPT_GENDER_MALE)
      if (['M', 'MALE'].includes(upper)) {
        const maleOpt = opts.find(
          (o) =>
            (String(o.optionCode || '').toUpperCase().includes('MALE') &&
              !String(o.optionCode || '').toUpperCase().includes('FEMALE')) ||
            String(o.labelEn || '').toLowerCase() === 'male'
        );
        if (maleOpt) return maleOpt.optionCode;
      }
      if (['F', 'FEMALE'].includes(upper)) {
        const femaleOpt = opts.find(
          (o) =>
            String(o.optionCode || '').toUpperCase().includes('FEMALE') ||
            String(o.labelEn || '').toLowerCase() === 'female'
        );
        if (femaleOpt) return femaleOpt.optionCode;
      }

      // Country name <-> code match
      const mappedCode = COUNTRY_NAME_TO_CODE[lower];
      if (mappedCode) {
        const countryOpt = opts.find((o) => String(o.optionCode || '').toUpperCase() === mappedCode);
        if (countryOpt) return countryOpt.optionCode;
      }
      return null;
    }

    if (type === 'COUNTRY_SELECT') {
      if (str.length === 2) return upper;
      if (COUNTRY_NAME_TO_CODE[lower]) return COUNTRY_NAME_TO_CODE[lower];
      return null;
    }
  }

  return str;
}

function resolveHumanLabelForMirror(q: VcmsQuestionItem, val: any): any {
  const type = String(q.answerType || 'TEXT').toUpperCase();
  if (['SINGLE_SELECT', 'MULTIPLE_SELECT'].includes(type) && Array.isArray(q.options) && q.options.length > 0) {
    const codes = Array.isArray(val) ? val : val ? [val] : [];
    return codes
      .map((c) => {
        const opt = q.options?.find((o) => o.optionCode === c);
        return opt ? opt.labelEn : c;
      })
      .join(', ');
  }
  return Array.isArray(val) ? val.join(', ') : val;
}

export default function SchengenQuestionnaire({
  applicantId,
  formData,
  onFieldChange,
  dossier,
  onOpenMrzModal,
  onSaveForm,
  mrzPayload = null,
  saveSignal = 0,
  onProgressChange,
  onSaved,
  onFinish,
  readOnly = false,
}: SchengenQuestionnaireProps) {
  const { showSuccess, showError } = useToast();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [activeCategoryIdx, setActiveCategoryIdx] = useState(0);
  const [showValidationErrors, setShowValidationErrors] = useState(false);

  const [schemaCategories, setSchemaCategories] = useState<VcmsCategoryItem[]>([]);
  const [vcmsQuestions, setVcmsQuestions] = useState<VcmsQuestionItem[]>([]);
  const [vcmsAnswers, setVcmsAnswers] = useState<Record<string, any>>({});
  const [vcmsMeta, setVcmsMeta] = useState<{
    countryName?: string;
    visaTypeName?: string;
    visaPurposeName?: string;
  }>({});

  const dirtyCodesRef = useRef<Set<string>>(new Set());
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const answersRef = useRef<Record<string, any>>({});
  const questionsRef = useRef<VcmsQuestionItem[]>([]);
  const lastProcessedMrzSeqRef = useRef<number>(0);
  const lastSaveSignalRef = useRef<number>(saveSignal);
  const initialFormDataRef = useRef<Record<string, any> | undefined>(formData);
  initialFormDataRef.current = formData;

  answersRef.current = vcmsAnswers;
  questionsRef.current = vcmsQuestions;

  const targetAppId = applicantId || (dossier as any)?.applicants?.[0]?.id;

  // Load ONLY Admin-configured active VCMS categories & questions for this dossier's country/visaType/purpose
  useEffect(() => {
    if (!dossier?.id || !targetAppId) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setShowValidationErrors(false);
    setActiveCategoryIdx(0);
    dirtyCodesRef.current.clear();

    vcmsApi
      .getApplicantAnswers(dossier.id, targetAppId)
      .then((res) => {
        if (cancelled) return;
        const payload = res.data || {};
        const qs: VcmsQuestionItem[] = payload.schema?.questions || [];
        const cats: VcmsCategoryItem[] = payload.schema?.categories || [];

        setVcmsQuestions(qs);
        setSchemaCategories(cats);
        setVcmsMeta({
          countryName: dossier?.country?.nameEn || payload.schema?.purpose?.country?.nameEn,
          visaTypeName: payload.visaType?.nameEn || payload.schema?.purpose?.visaType?.nameEn,
          visaPurposeName: payload.visaPurpose?.nameEn || payload.schema?.purpose?.nameEn,
        });

        const questionByCode = new Map<string, VcmsQuestionItem>();
        for (const q of qs) {
          questionByCode.set(q.questionCode, q);
        }

        const savedMap: Record<string, any> = {};
        for (const ans of payload.savedAnswers || []) {
          const matchedQ = questionByCode.get(ans.questionCode);
          savedMap[ans.questionCode] = extractHydratedVcmsAnswer(ans, matchedQ);
        }

        // Smart profile pre-fill ONLY for unanswered questions that Admin explicitly added to this country's schema
        const appProfile = payload.applicant || {};
        const fallbackForm = initialFormDataRef.current || appProfile.formDataJson || {};
        const profileValues: Record<string, any> = {
          firstName: appProfile.firstName || fallbackForm.firstName || '',
          lastName: appProfile.lastName || fallbackForm.lastName || '',
          passportNumber: appProfile.passportNumber || fallbackForm.passportNumber || '',
          birthDate: appProfile.birthDate
            ? String(appProfile.birthDate).split('T')[0]
            : fallbackForm.birthDate || '',
          nationality: appProfile.nationality || fallbackForm.nationality || '',
          gender: appProfile.gender || fallbackForm.gender || '',
          homeEmail: fallbackForm.homeEmail || dossier?.user?.email || '',
          homePhone: fallbackForm.homePhone || dossier?.user?.phone || '',
        };

        for (const q of qs) {
          const alreadyFilled = isVcmsValueFilled(q, savedMap[q.questionCode]);
          if (alreadyFilled) continue;

          const canonicalPdfKey = resolveCanonicalPdfKey(q.schengenPdfFieldKey);
          if (canonicalPdfKey && profileValues[canonicalPdfKey]) {
            const matched = matchValueForQuestion(q, profileValues[canonicalPdfKey]);
            if (matched !== null && matched !== '') {
              savedMap[q.questionCode] = matched;
              dirtyCodesRef.current.add(q.questionCode);
              continue;
            }
          }

          if (q.defaultValue !== undefined && q.defaultValue !== null && String(q.defaultValue).trim() !== '') {
            const matchedDefault = matchValueForQuestion(q, q.defaultValue);
            if (matchedDefault !== null && matchedDefault !== '') {
              savedMap[q.questionCode] = matchedDefault;
            }
          }
        }

        setVcmsAnswers(savedMap);
      })
      .catch((err) => {
        if (!cancelled) {
          console.error('Failed to load VCMS questionnaire schema:', err);
          showError('Could not load country-configured application questions.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      if (!readOnly && dossier?.id && targetAppId && dirtyCodesRef.current.size > 0) {
        const pendingQs = questionsRef.current.filter((q) => dirtyCodesRef.current.has(q.questionCode));
        if (pendingQs.length > 0) {
          const payload = pendingQs.map((q) => formatVcmsAnswerPayload(q, answersRef.current[q.questionCode]));
          dirtyCodesRef.current.clear();
          vcmsApi.saveApplicantAnswers(dossier.id, targetAppId, payload).catch(() => {});
        }
      }
    };
  }, [dossier?.id, dossier?.country?.nameEn, dossier?.user?.email, dossier?.user?.phone, targetAppId, readOnly, showError]);

  // Build visible dynamic categories strictly from Admin VCMS schema
  const visibleCategories = useMemo(() => {
    const baseCategories: VcmsCategoryItem[] =
      schemaCategories.length > 0
        ? [...schemaCategories].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
        : [];

    const assignedQuestionIds = new Set<string>();
    const result: Array<
      VcmsCategoryItem & {
        visibleQuestions: VcmsQuestionItem[];
        answeredCount: number;
        requiredCount: number;
        answeredRequiredCount: number;
        isComplete: boolean;
      }
    > = [];

    for (const cat of baseCategories) {
      const catQuestions = vcmsQuestions
        .filter((q) => (cat.id === 'UNCATEGORIZED' ? !q.categoryId : q.categoryId === cat.id))
        .sort((a, b) => (a.officialFormOrder ?? a.displayOrder ?? 0) - (b.officialFormOrder ?? b.displayOrder ?? 0));

      for (const q of catQuestions) {
        assignedQuestionIds.add(q.configId || q.questionCode);
      }

      const visibleQs = catQuestions.filter((q) => evaluateFrontendConditionSet(q, vcmsAnswers).isVisible);
      if (visibleQs.length === 0) continue;

      const answeredCount = visibleQs.filter((q) => isVcmsValueFilled(q, vcmsAnswers[q.questionCode])).length;
      const requiredQs = visibleQs.filter((q) => evaluateFrontendConditionSet(q, vcmsAnswers).isRequired);
      const answeredRequiredCount = requiredQs.filter((q) => isVcmsValueFilled(q, vcmsAnswers[q.questionCode])).length;
      const isComplete =
        requiredQs.length > 0
          ? answeredRequiredCount === requiredQs.length
          : answeredCount === visibleQs.length;

      result.push({
        ...cat,
        visibleQuestions: visibleQs,
        answeredCount,
        requiredCount: requiredQs.length,
        answeredRequiredCount,
        isComplete,
      });
    }

    // Fallback bucket for any active VCMS question whose categoryId wasn't in schemaCategories
    const orphanQs = vcmsQuestions
      .filter((q) => !assignedQuestionIds.has(q.configId || q.questionCode))
      .filter((q) => evaluateFrontendConditionSet(q, vcmsAnswers).isVisible)
      .sort((a, b) => (a.officialFormOrder ?? a.displayOrder ?? 0) - (b.officialFormOrder ?? b.displayOrder ?? 0));

    if (orphanQs.length > 0) {
      const answeredCount = orphanQs.filter((q) => isVcmsValueFilled(q, vcmsAnswers[q.questionCode])).length;
      const requiredQs = orphanQs.filter((q) => evaluateFrontendConditionSet(q, vcmsAnswers).isRequired);
      const answeredRequiredCount = requiredQs.filter((q) => isVcmsValueFilled(q, vcmsAnswers[q.questionCode])).length;
      result.push({
        id: 'UNCATEGORIZED',
        code: 'UNCATEGORIZED',
        nameEn: 'Additional Questions',
        nameAz: 'Əlavə Suallar',
        descriptionEn: null,
        visibleQuestions: orphanQs,
        answeredCount,
        requiredCount: requiredQs.length,
        answeredRequiredCount,
        isComplete:
          requiredQs.length > 0
            ? answeredRequiredCount === requiredQs.length
            : answeredCount === orphanQs.length,
      });
    }

    return result;
  }, [schemaCategories, vcmsQuestions, vcmsAnswers]);

  // Keep activeCategoryIdx safely within bounds if conditional logic hides/shows categories
  useEffect(() => {
    if (visibleCategories.length > 0 && activeCategoryIdx >= visibleCategories.length) {
      setActiveCategoryIdx(visibleCategories.length - 1);
    }
  }, [visibleCategories.length, activeCategoryIdx]);

  // Live VCMS progress calculation
  const progressMeta = useMemo(() => {
    const allVisible = vcmsQuestions.filter((q) => evaluateFrontendConditionSet(q, vcmsAnswers).isVisible);
    const total = allVisible.length;
    const answered = allVisible.filter((q) => isVcmsValueFilled(q, vcmsAnswers[q.questionCode])).length;
    const pct = total > 0 ? Math.round((answered / total) * 100) : 0;
    return { pct, answered, total };
  }, [vcmsQuestions, vcmsAnswers]);

  useEffect(() => {
    if (!loading) {
      onProgressChange?.(progressMeta.pct, {
        answered: progressMeta.answered,
        total: progressMeta.total,
      });
    }
  }, [loading, progressMeta.pct, progressMeta.answered, progressMeta.total, onProgressChange]);

  // Does this country's schema include any passport/identity-mapped questions suitable for MRZ quick-fill?
  const hasMrzMappedQuestions = useMemo(() => {
    const mrzKeys = new Set(['firstName', 'lastName', 'passportNumber', 'birthDate', 'passportExpiry', 'nationality', 'gender']);
    return vcmsQuestions.some((q) => {
      const canonical = resolveCanonicalPdfKey(q.schengenPdfFieldKey);
      return Boolean(canonical && mrzKeys.has(canonical));
    });
  }, [vcmsQuestions]);

  // Persist specified or all dirty/answered VCMS answers to backend
  const flushSaveAnswers = useCallback(
    async (options: { saveAllVisible?: boolean; silent?: boolean } = {}) => {
      if (!dossier?.id || !targetAppId || readOnly) return null;
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }

      const currentQuestions = questionsRef.current;
      const currentAnswers = answersRef.current;
      const dirtyCodes = dirtyCodesRef.current;

      const targetQuestions = options.saveAllVisible
        ? currentQuestions.filter((q) => {
            const isVis = evaluateFrontendConditionSet(q, currentAnswers).isVisible;
            return isVis && (dirtyCodes.has(q.questionCode) || isVcmsValueFilled(q, currentAnswers[q.questionCode]));
          })
        : currentQuestions.filter((q) => dirtyCodes.has(q.questionCode));

      if (targetQuestions.length === 0) {
        return null;
      }

      const payload = targetQuestions.map((q) => formatVcmsAnswerPayload(q, currentAnswers[q.questionCode]));
      setSaving(true);
      try {
        const res = await vcmsApi.saveApplicantAnswers(dossier.id, targetAppId, payload);
        targetQuestions.forEach((q) => dirtyCodes.delete(q.questionCode));
        setLastSavedAt(new Date());
        if (res.data?.progress) {
          onProgressChange?.(res.data.progress.progressPct, {
            answered: res.data.progress.answeredVisibleQuestions,
            total: res.data.progress.totalVisibleQuestions,
          });
        }
        onSaved?.(res.data);
        if (!options.silent) {
          showSuccess('Application answers saved.');
        }
        return res.data;
      } catch (err: any) {
        if (!options.silent) {
          showError(err?.response?.data?.message || err?.message || 'Failed to save application answers.');
        }
        return null;
      } finally {
        setSaving(false);
      }
    },
    [dossier?.id, targetAppId, readOnly, onProgressChange, onSaved, showSuccess, showError]
  );

  // React to external "Save Draft" signal from ApplicantHeader
  useEffect(() => {
    if (saveSignal > 0 && saveSignal !== lastSaveSignalRef.current) {
      lastSaveSignalRef.current = saveSignal;
      flushSaveAnswers({ saveAllVisible: true, silent: false });
    }
  }, [saveSignal, flushSaveAnswers]);

  // React to MRZ Scanner payload from parent modal
  useEffect(() => {
    if (!mrzPayload || mrzPayload.seq === 0 || mrzPayload.seq === lastProcessedMrzSeqRef.current) {
      return;
    }
    lastProcessedMrzSeqRef.current = mrzPayload.seq;

    const extracted = mrzPayload.data || {};
    const normalizedMrz: Record<string, any> = {
      firstName: extracted.firstName,
      lastName: extracted.lastName,
      passportNumber: extracted.passportNumber,
      birthDate: extracted.birthDate,
      passportExpiry: extracted.passportExpiry || extracted.expiryDate,
      nationality: extracted.nationality,
      gender: extracted.gender,
    };

    const nextAnswers = { ...answersRef.current };
    let matchedCount = 0;

    for (const q of questionsRef.current) {
      const canonical = resolveCanonicalPdfKey(q.schengenPdfFieldKey);
      if (!canonical || !normalizedMrz[canonical]) continue;
      const matchedVal = matchValueForQuestion(q, normalizedMrz[canonical]);
      if (matchedVal !== null && matchedVal !== '') {
        nextAnswers[q.questionCode] = matchedVal;
        dirtyCodesRef.current.add(q.questionCode);
        matchedCount += 1;
      }
    }

    if (matchedCount > 0) {
      answersRef.current = nextAnswers;
      setVcmsAnswers(nextAnswers);
      flushSaveAnswers({ saveAllVisible: false, silent: true });
      showSuccess(`Passport MRZ applied to ${matchedCount} configured application field${matchedCount > 1 ? 's' : ''}.`);
    }
  }, [mrzPayload, flushSaveAnswers, showSuccess]);

  const handleVcmsAnswerChange = (q: VcmsQuestionItem, val: any) => {
    if (readOnly) return;
    const nextMap = { ...vcmsAnswers, [q.questionCode]: val };
    answersRef.current = nextMap;
    setVcmsAnswers(nextMap);
    dirtyCodesRef.current.add(q.questionCode);

    if (q.schengenPdfFieldKey && onFieldChange) {
      onFieldChange(q.schengenPdfFieldKey, resolveHumanLabelForMirror(q, val));
    }

    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = setTimeout(() => {
      flushSaveAnswers({ saveAllVisible: false, silent: true });
    }, 500);
  };

  const validateQuestionsList = (qs: VcmsQuestionItem[]): { questionCode: string; message: string; title: string } | null => {
    for (const q of qs) {
      const evalState = evaluateFrontendConditionSet(q, vcmsAnswers);
      if (!evalState.isVisible) continue;
      const err = validateVcmsQuestionValue(q, vcmsAnswers[q.questionCode], true, evalState.isRequired);
      if (err) {
        return { questionCode: q.questionCode, message: err, title: q.titleEn };
      }
    }
    return null;
  };

  const scrollToQuestion = (questionCode: string) => {
    const el = document.querySelector(`[data-question-code="${questionCode}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const currentCategory = visibleCategories[activeCategoryIdx] || null;
  const isLastCategory = activeCategoryIdx >= visibleCategories.length - 1;

  const handleSubmitStep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCategory) return;

    const currentErr = validateQuestionsList(currentCategory.visibleQuestions);
    if (currentErr) {
      setShowValidationErrors(true);
      showError(`${currentErr.title}: ${currentErr.message}`);
      scrollToQuestion(currentErr.questionCode);
      return;
    }

    if (!isLastCategory) {
      setShowValidationErrors(false);
      await flushSaveAnswers({ saveAllVisible: false, silent: true });
      setActiveCategoryIdx((prev) => Math.min(visibleCategories.length - 1, prev + 1));
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    // Final step: verify all visible categories before finalizing
    for (let idx = 0; idx < visibleCategories.length; idx += 1) {
      const catErr = validateQuestionsList(visibleCategories[idx].visibleQuestions);
      if (catErr) {
        setActiveCategoryIdx(idx);
        setShowValidationErrors(true);
        showError(`${visibleCategories[idx].nameEn} — ${catErr.title}: ${catErr.message}`);
        setTimeout(() => scrollToQuestion(catErr.questionCode), 80);
        return;
      }
    }

    setShowValidationErrors(false);
    await flushSaveAnswers({ saveAllVisible: true, silent: false });
    if (onFinish) {
      onFinish();
    } else if (onSaveForm) {
      await onSaveForm();
    }
  };

  const handlePrevStep = async () => {
    if (activeCategoryIdx > 0) {
      setShowValidationErrors(false);
      await flushSaveAnswers({ saveAllVisible: false, silent: true });
      setActiveCategoryIdx((prev) => Math.max(0, prev - 1));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  if (loading) {
    return (
      <div className="vcms-questionnaire-card">
        <div className="vcms-q-loading-state">
          <div className="vcms-q-spinner" />
          <p style={{ margin: 0, color: '#475569', fontSize: '0.9rem', fontWeight: 600 }}>
            Loading country-configured application questions...
          </p>
        </div>
      </div>
    );
  }

  if (vcmsQuestions.length === 0 || visibleCategories.length === 0) {
    return (
      <div className="vcms-questionnaire-card">
        <div className="vcms-q-empty-state">
          <h3>No Application Questions Configured Yet</h3>
          <p>
            No active consular application questions are currently configured for{' '}
            <strong>{vcmsMeta.countryName || dossier?.country?.nameEn || 'this destination'}</strong>
            {vcmsMeta.visaTypeName || vcmsMeta.visaPurposeName
              ? ` (${[vcmsMeta.visaTypeName, vcmsMeta.visaPurposeName].filter(Boolean).join(' / ')})`
              : ''}
            . Once an administrator publishes questions for this country and visa purpose, they will appear here automatically.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="vcms-questionnaire-card">
      {/* Top Country & Visa Purpose Context Bar */}
      <div className="vcms-q-context-bar">
        <div>
          <h2 className="vcms-q-context-title">
            {vcmsMeta.countryName || dossier?.country?.nameEn || 'Destination'} Application Questionnaire
          </h2>
          <div className="vcms-q-context-sub">
            {vcmsMeta.visaTypeName && <span className="vcms-q-meta-pill">{vcmsMeta.visaTypeName}</span>}
            {vcmsMeta.visaPurposeName && <span className="vcms-q-meta-pill">{vcmsMeta.visaPurposeName}</span>}
            <span>
              {visibleCategories.length} {visibleCategories.length === 1 ? 'Section' : 'Sections'} /{' '}
              {progressMeta.total} {progressMeta.total === 1 ? 'Question' : 'Questions'}
            </span>
          </div>
        </div>

        <div className="vcms-q-context-right">
          {!readOnly && (
            <span className={`vcms-q-save-indicator ${saving ? 'saving' : lastSavedAt ? 'saved' : ''}`}>
              {saving
                ? 'Saving...'
                : lastSavedAt
                  ? `Saved ${lastSavedAt.toLocaleTimeString()}`
                  : 'Autosave active'}
            </span>
          )}

          <span className={`vcms-q-progress-pill ${progressMeta.pct === 100 ? 'complete' : ''}`}>
            {progressMeta.answered} / {progressMeta.total} Answered ({progressMeta.pct}%)
          </span>

          {!readOnly && onOpenMrzModal && hasMrzMappedQuestions && (
            <button type="button" className="vcms-btn-mrz" onClick={onOpenMrzModal}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="4" width="18" height="16" rx="2" />
                <line x1="7" y1="15" x2="17" y2="15" />
                <line x1="7" y1="11" x2="13" y2="11" />
              </svg>
              Scan Passport MRZ
            </button>
          )}
        </div>
      </div>

      {/* Dynamic Category Stepper (Only when Admin configured 2+ active categories) */}
      {visibleCategories.length > 1 && (
        <div className="vcms-category-stepper" role="tablist" aria-label="Application Sections">
          {visibleCategories.map((cat, idx) => {
            const isActive = idx === activeCategoryIdx;
            const isCompleted = cat.isComplete;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`vcms-cat-step-btn ${isActive ? 'active' : ''} ${isCompleted ? 'completed' : ''}`}
                onClick={async () => {
                  if (idx !== activeCategoryIdx) {
                    setShowValidationErrors(false);
                    await flushSaveAnswers({ saveAllVisible: false, silent: true });
                    setActiveCategoryIdx(idx);
                  }
                }}
              >
                <span className="vcms-cat-num">
                  {isCompleted ? (
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="3">
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                  ) : (
                    idx + 1
                  )}
                </span>
                <span className="vcms-cat-text">
                  <span className="vcms-cat-name" title={cat.nameEn}>
                    {cat.nameEn}
                  </span>
                  <span className="vcms-cat-count">
                    {cat.answeredCount}/{cat.visibleQuestions.length} answered
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Active Category VCMS Questions Form */}
      <form onSubmit={handleSubmitStep} noValidate>
        {currentCategory && (
          <>
            <div className="vcms-section-heading">
              <h3>{currentCategory.nameEn}</h3>
              {currentCategory.descriptionEn && <p>{currentCategory.descriptionEn}</p>}
            </div>

            <DynamicVcmsFormRenderer
              questions={vcmsQuestions}
              answers={vcmsAnswers}
              onAnswerChange={handleVcmsAnswerChange}
              categoryId={currentCategory.id}
              countryName={vcmsMeta.countryName || dossier?.country?.nameEn}
              visaTypeName={vcmsMeta.visaTypeName}
              visaPurposeName={vcmsMeta.visaPurposeName}
              readOnly={readOnly}
              embedded={true}
              showValidationErrors={showValidationErrors}
            />
          </>
        )}

        {/* Footer Navigation Buttons */}
        {!readOnly && (
          <div className="vcms-q-footer-nav">
            {visibleCategories.length > 1 && activeCategoryIdx > 0 ? (
              <button type="button" className="vcms-btn-prev" onClick={handlePrevStep} disabled={saving}>
                Previous Section
              </button>
            ) : (
              <div />
            )}

            <div className="vcms-q-footer-right">
              <button
                type="button"
                className="vcms-btn-save-draft"
                disabled={saving}
                onClick={() => flushSaveAnswers({ saveAllVisible: true, silent: false })}
              >
                {saving ? 'Saving...' : 'Save Draft'}
              </button>

              <button type="submit" className="vcms-btn-next" disabled={saving}>
                {isLastCategory ? 'Save & Finalize Questionnaire' : 'Save & Continue'}
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}

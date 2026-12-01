import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Spinner } from '@/shared/components/ui/Spinner';
import { ShieldIcon, CheckCircleIcon } from '@/shared/components/icons/Icons';
import { apiClient } from '@/shared/api/client';
import { corporateService } from '@/shared/api/services/corporate.service';
import DynamicVcmsFormRenderer, {
  extractHydratedVcmsAnswer,
  formatVcmsAnswerPayload,
  isVcmsValueFilled,
  validateVcmsQuestionValue,
  type VcmsCategoryItem,
  type VcmsQuestionItem,
} from '@/modules/applicant/components/VcmsDynamicForm/DynamicVcmsFormRenderer';
import { evaluateFrontendConditionSet } from '@/modules/admin/api/vcmsApi';
import { useToast } from '@/shared/context/ToastContext';
import { getFileUrl } from '@/shared/utils/file.util';
import './CorporateDelegation.css';

const LEGACY_FALLBACK_CORP_DOCS = [
  {
    type: 'PASSPORT',
    title: 'Valid Passport Copy',
    desc: 'High-resolution color scan of the primary passport bio-data page.',
    isMandatory: true,
  },
  {
    type: 'EMPLOYMENT_LETTER',
    title: 'Official Employment Letter',
    desc: 'Official HR letter verifying role, tenure, and approved corporate travel.',
    isMandatory: true,
  },
  {
    type: 'INSURANCE',
    title: 'Corporate Travel Insurance',
    desc: 'International travel insurance covering medical emergency and repatriation.',
    isMandatory: true,
  },
  {
    type: 'TRAVEL_ORDER',
    title: 'Corporate Travel / Mission Order',
    desc: 'Internal company delegation decree signed and stamped by management.',
    isMandatory: true,
  },
];

const PDF_KEY_ALIAS_MAP: Record<string, string> = {
  surname: 'lastName',
  lastname: 'lastName',
  familyname: 'lastName',
  firstname: 'firstName',
  givenname: 'firstName',
  givennames: 'firstName',
  passportnumber: 'passportNumber',
  documentnumber: 'passportNumber',
  birthdate: 'birthDate',
  dateofbirth: 'birthDate',
  dob: 'birthDate',
  passportexpiry: 'passportExpiry',
  passportexpirydate: 'passportExpiry',
  expirydate: 'passportExpiry',
  nationality: 'nationality',
  currentnationality: 'nationality',
  gender: 'gender',
  sex: 'gender',
  email: 'homeEmail',
  homeemail: 'homeEmail',
  contactemail: 'homeEmail',
  phone: 'homePhone',
  homephone: 'homePhone',
  contactphone: 'homePhone',
  employername: 'employerName',
  companyname: 'employerName',
  jobtitle: 'jobTitle',
};

function resolveCanonicalPdfKey(rawKey?: string | null): string | null {
  if (!rawKey) return null;
  const normalized = String(rawKey).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  return PDF_KEY_ALIAS_MAP[normalized] || rawKey;
}

function matchValueForQuestion(q: VcmsQuestionItem, rawValue: any): any {
  if (rawValue === undefined || rawValue === null) return null;
  const str = String(rawValue).trim();
  if (!str) return null;
  const type = String(q.answerType || 'TEXT').toUpperCase();
  if (type === 'SINGLE_SELECT' && Array.isArray(q.options) && q.options.length > 0) {
    const lower = str.toLowerCase();
    const exact = q.options.find(
      (o) =>
        o.optionCode.toLowerCase() === lower ||
        String(o.labelEn || '').toLowerCase() === lower ||
        String(o.labelAz || '').toLowerCase() === lower
    );
    if (exact) return exact.optionCode;
    const partial = q.options.find(
      (o) =>
        String(o.labelEn || '').toLowerCase().includes(lower) ||
        lower.includes(String(o.labelEn || '').toLowerCase())
    );
    return partial ? partial.optionCode : null;
  }
  return str;
}

interface DelegationDocItem {
  key: string;
  type: string;
  documentCode: string;
  configId?: string;
  additionalDocumentRequestId?: string;
  isAdditionalOfficerRequest?: boolean;
  dueDate?: string | null;
  title: string;
  desc: string;
  isMandatory: boolean;
}

export default function CorporateDelegation() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const urlBatchId = searchParams.get('batchId');
  const navigate = useNavigate();
  const { showSuccess, showError } = useToast();

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [profile, setProfile] = useState<any>(null);
  const [isCompleted, setIsCompleted] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  // Legacy fallback fields (rendered ONLY when destination country has zero VCMS setup)
  const [dob, setDob] = useState('');
  const [passportNumber, setPassportNumber] = useState('');
  const [passportExpiry, setPassportExpiry] = useState('');
  const [phone, setPhone] = useState('');

  // VCMS Country-Specific Schema State
  const [hasVcmsPurpose, setHasVcmsPurpose] = useState(false);
  const [vcmsCategories, setVcmsCategories] = useState<VcmsCategoryItem[]>([]);
  const [vcmsQuestions, setVcmsQuestions] = useState<VcmsQuestionItem[]>([]);
  const [vcmsDocuments, setVcmsDocuments] = useState<any[]>([]);
  const [additionalRequests, setAdditionalRequests] = useState<any[]>([]);
  const [vcmsAnswers, setVcmsAnswers] = useState<Record<string, any>>({});
  const [activeCategoryIdx, setActiveCategoryIdx] = useState<number>(0);
  const [showValidationErrors, setShowValidationErrors] = useState(false);

  // Document Upload State
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedDocItem, setSelectedDocItem] = useState<DelegationDocItem | null>(null);
  const [uploadingDocKey, setUploadingDocKey] = useState<string | null>(null);
  const [documents, setDocuments] = useState<any[]>([]);

  const loadProfile = async () => {
    if (!token) {
      setTokenError('No delegation token provided. Please use the complete link sent by your HR team.');
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      const res: any = await corporateService.getDelegationProfile(token, urlBatchId);
      const prof = res?.data?.profile || res?.profile || res?.data;
      if (!prof) {
        setTokenError('Unable to load employee delegation profile.');
        return;
      }

      setProfile(prof);
      setDocuments(Array.isArray(prof.documents) ? prof.documents : []);

      if (prof.passportNumber) setPassportNumber(prof.passportNumber);
      if (prof.dob || prof.birthDate) setDob(String(prof.dob || prof.birthDate).split('T')[0]);
      if (prof.passportExpiry) setPassportExpiry(String(prof.passportExpiry).split('T')[0]);
      if (prof.phone) setPhone(prof.phone);

      const vcms = prof.vcms;
      const purposeResolved = Boolean(vcms?.purposeId || vcms?.schema);
      setHasVcmsPurpose(purposeResolved);
      setAdditionalRequests(
        Array.isArray(vcms?.additionalDocumentRequests)
          ? vcms.additionalDocumentRequests.filter((r: any) => r.status !== 'CANCELLED')
          : []
      );

      if (purposeResolved && vcms?.schema) {
        const qs: VcmsQuestionItem[] = Array.isArray(vcms.schema.questions) ? vcms.schema.questions : [];
        const cats: VcmsCategoryItem[] = Array.isArray(vcms.schema.categories) ? vcms.schema.categories : [];
        const docs: any[] = Array.isArray(vcms.schema.documents) ? vcms.schema.documents : [];

        setVcmsQuestions(qs);
        setVcmsCategories(cats);
        setVcmsDocuments(docs);

        const qByCode = new Map(qs.map((q) => [q.questionCode, q]));
        const savedMap: Record<string, any> = {};
        for (const ans of vcms.savedAnswers || []) {
          savedMap[ans.questionCode] = extractHydratedVcmsAnswer(ans, qByCode.get(ans.questionCode));
        }

        // Smart profile pre-fill ONLY for unanswered questions explicitly configured by Admin for this country
        const profileValues: Record<string, any> = {
          firstName: prof.firstName || '',
          lastName: prof.lastName || '',
          passportNumber: prof.passportNumber || '',
          birthDate: prof.dob || prof.birthDate ? String(prof.dob || prof.birthDate).split('T')[0] : '',
          passportExpiry: prof.passportExpiry ? String(prof.passportExpiry).split('T')[0] : '',
          nationality: prof.nationality || '',
          gender: prof.gender || '',
          homeEmail: prof.email || '',
          homePhone: prof.phone || '',
          employerName: prof.companyName || '',
          jobTitle: prof.jobTitle || '',
        };

        for (const q of qs) {
          if (isVcmsValueFilled(q, savedMap[q.questionCode])) continue;
          const canonicalKey = resolveCanonicalPdfKey(q.schengenPdfFieldKey);
          if (canonicalKey && profileValues[canonicalKey]) {
            const matched = matchValueForQuestion(q, profileValues[canonicalKey]);
            if (matched !== null && matched !== '') {
              savedMap[q.questionCode] = matched;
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
        setActiveCategoryIdx(0);
      } else {
        setVcmsQuestions([]);
        setVcmsCategories([]);
        setVcmsDocuments([]);
      }
    } catch (err: any) {
      console.warn('Delegation profile load error:', err);
      setTokenError(
        err.message || 'This employee delegation link is invalid or has expired. Please contact your company HR.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProfile();
  }, [token, urlBatchId]);

  // Build visible dynamic VCMS categories strictly from Admin country configuration
  const visibleCategories = useMemo(() => {
    if (!hasVcmsPurpose || vcmsQuestions.length === 0) return [];

    const baseCategories: VcmsCategoryItem[] =
      vcmsCategories.length > 0
        ? [...vcmsCategories].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
        : [];

    const assignedIds = new Set<string>();
    const result: Array<
      VcmsCategoryItem & {
        visibleQuestions: VcmsQuestionItem[];
        answeredCount: number;
        requiredCount: number;
        answeredRequiredCount: number;
        isComplete: boolean;
      }
    > = [];

    const buildCategoryEntry = (cat: VcmsCategoryItem, qsList: VcmsQuestionItem[]) => {
      const visibleQs: VcmsQuestionItem[] = [];
      let answeredCount = 0;
      let requiredCount = 0;
      let answeredRequiredCount = 0;

      for (const q of qsList) {
        const evalState = evaluateFrontendConditionSet(q, vcmsAnswers);
        if (!evalState.isVisible) continue;
        visibleQs.push(q);
        const filled = isVcmsValueFilled(q, vcmsAnswers[q.questionCode]);
        if (filled) answeredCount += 1;
        if (evalState.isRequired) {
          requiredCount += 1;
          if (filled) answeredRequiredCount += 1;
        }
      }

      if (visibleQs.length > 0) {
        result.push({
          ...cat,
          visibleQuestions: visibleQs,
          answeredCount,
          requiredCount,
          answeredRequiredCount,
          isComplete: requiredCount > 0 ? answeredRequiredCount >= requiredCount : answeredCount > 0,
        });
      }
    };

    for (const cat of baseCategories) {
      const catQs = vcmsQuestions
        .filter((q) => (cat.id === 'UNCATEGORIZED' ? !q.categoryId : q.categoryId === cat.id))
        .sort((a, b) => (a.officialFormOrder ?? a.displayOrder ?? 0) - (b.officialFormOrder ?? b.displayOrder ?? 0));
      catQs.forEach((q) => assignedIds.add(q.configId || q.questionCode));
      buildCategoryEntry(cat, catQs);
    }

    const orphans = vcmsQuestions
      .filter((q) => !assignedIds.has(q.configId || q.questionCode))
      .sort((a, b) => (a.officialFormOrder ?? a.displayOrder ?? 0) - (b.officialFormOrder ?? b.displayOrder ?? 0));

    if (orphans.length > 0) {
      buildCategoryEntry(
        {
          id: 'UNCATEGORIZED',
          code: 'UNCATEGORIZED',
          nameEn: 'Application Questions',
          nameAz: 'Application Questions',
          displayOrder: result.length + 1,
        },
        orphans
      );
    }

    return result;
  }, [hasVcmsPurpose, vcmsCategories, vcmsQuestions, vcmsAnswers]);

  // Clamp activeCategoryIdx if conditional logic hides categories dynamically
  useEffect(() => {
    if (visibleCategories.length > 0 && activeCategoryIdx >= visibleCategories.length) {
      setActiveCategoryIdx(visibleCategories.length - 1);
    }
  }, [visibleCategories.length, activeCategoryIdx]);

  const progressStats = useMemo(() => {
    let total = 0;
    let answered = 0;
    for (const cat of visibleCategories) {
      total += cat.visibleQuestions.length;
      answered += cat.answeredCount;
    }
    return {
      total,
      answered,
      pct: total > 0 ? Math.round((answered / total) * 100) : 0,
    };
  }, [visibleCategories]);

  // Build visible required documents strictly from country VCMS schema + Officer Additional Requests
  const displayDocuments: DelegationDocItem[] = useMemo(() => {
    const customEntries: DelegationDocItem[] = additionalRequests.map((req: any) => ({
      key: `add-req-${req.id}`,
      type: req.documentCode,
      documentCode: req.documentCode,
      configId: undefined,
      additionalDocumentRequestId: req.id,
      isAdditionalOfficerRequest: true,
      dueDate: req.dueDate || null,
      title: `[Officer Request] ${req.title}`,
      desc: `${req.description}${req.dueDate ? ` (Due: ${String(req.dueDate).split('T')[0]})` : ''}`,
      isMandatory: req.isMandatory !== false,
    }));

    if (hasVcmsPurpose) {
      return [
        ...customEntries,
        ...vcmsDocuments
          .map((d) => {
            const evalState = evaluateFrontendConditionSet(
              {
                isRequired: d.isRequired !== false,
                isVisible: true,
                conditions: d.conditions,
                conditionalLogicJson: d.conditionalRulesJson,
              },
              vcmsAnswers
            );
            return { raw: d, evalState };
          })
          .filter(({ evalState }) => evalState.isVisible)
          .map(({ raw: d, evalState }) => {
            const docCode = d.documentCode || d.legacyDocCode || d.configId || d.id;
            const legacyCode = d.legacyDocCode || docCode;
            const cfgId = d.configId || d.id;
            return {
              key: String(cfgId || docCode),
              type: legacyCode,
              documentCode: docCode,
              configId: cfgId,
              title: d.documentCode
                ? `${d.documentCode} — ${d.nameEn || d.nameAz || d.documentCode}`
                : d.nameEn || d.nameAz || 'Required Document',
              desc: d.descriptionEn || d.descriptionAz || 'Country-configured consular document.',
              isMandatory: Boolean(evalState.isRequired),
            };
          }),
      ];
    }

    return [
      ...customEntries,
      ...LEGACY_FALLBACK_CORP_DOCS.map((r) => ({
        key: r.type,
        type: r.type,
        documentCode: r.type,
        configId: undefined,
        title: r.title,
        desc: r.desc,
        isMandatory: r.isMandatory,
      })),
    ];
  }, [hasVcmsPurpose, vcmsDocuments, vcmsAnswers, additionalRequests]);

  const findMatchingUploadedDoc = (reqDoc: DelegationDocItem) =>
    documents.find(
      (d) =>
        (reqDoc.configId && d.purposeDocumentConfigId === reqDoc.configId) ||
        (reqDoc.documentCode && d.globalDocumentCode === reqDoc.documentCode) ||
        d.requiredDocumentType === reqDoc.type ||
        (reqDoc.documentCode && d.requiredDocumentType === reqDoc.documentCode)
    );

  const handleVcmsAnswerChange = (q: VcmsQuestionItem, val: any) => {
    setVcmsAnswers((prev) => ({ ...prev, [q.questionCode]: val }));
  };

  const scrollToQuestion = (questionCode: string) => {
    const el = document.querySelector(`[data-question-code="${questionCode}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const triggerUpload = (docItem: DelegationDocItem) => {
    setSelectedDocItem(docItem);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token || !selectedDocItem) return;

    if (file.size > 15 * 1024 * 1024) {
      showError('Maximum file size is 15 MB.');
      return;
    }

    setUploadingDocKey(selectedDocItem.key);
    try {
      const formData = new FormData();
      formData.append('token', token);
      const effectiveBatchId = urlBatchId || profile?.batchId || '';
      if (effectiveBatchId) {
        formData.append('batchId', effectiveBatchId);
      }
      formData.append('file', file);
      formData.append('requiredDocumentType', selectedDocItem.type);
      formData.append('globalDocumentCode', selectedDocItem.documentCode);
      if (selectedDocItem.configId) {
        formData.append('purposeDocumentConfigId', selectedDocItem.configId);
      }
      if (selectedDocItem.additionalDocumentRequestId) {
        formData.append('additionalDocumentRequestId', selectedDocItem.additionalDocumentRequestId);
      }

      const res: any = await corporateService.uploadDelegationDoc(formData);
      const uploaded = res?.data?.document || res?.document;
      showSuccess('Document uploaded successfully.');
      if (uploaded) {
        setDocuments((prev) => {
          const filtered = prev.filter(
            (d) =>
              d.id !== uploaded.id &&
              !(selectedDocItem.configId && d.purposeDocumentConfigId === selectedDocItem.configId) &&
              d.requiredDocumentType !== selectedDocItem.type &&
              d.globalDocumentCode !== selectedDocItem.documentCode
          );
          return [...filtered, uploaded];
        });
      } else {
        await loadProfile();
      }
    } catch (err: any) {
      console.error('Corporate delegation doc upload error:', err);
      showError(err.message || 'Failed to upload document.');
    } finally {
      setUploadingDocKey(null);
      setSelectedDocItem(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;

    const effectiveBatchId = urlBatchId || profile?.batchId || undefined;

    if (hasVcmsPurpose) {
      // Validate all visible required VCMS questions across all visible categories
      for (let idx = 0; idx < visibleCategories.length; idx += 1) {
        const cat = visibleCategories[idx];
        for (const q of cat.visibleQuestions) {
          const evalState = evaluateFrontendConditionSet(q, vcmsAnswers);
          if (!evalState.isVisible) continue;
          const err = validateVcmsQuestionValue(q, vcmsAnswers[q.questionCode], true, evalState.isRequired);
          if (err) {
            setActiveCategoryIdx(idx);
            setShowValidationErrors(true);
            showError(`${cat.nameEn || cat.nameAz} — ${q.titleEn || q.titleAz}: ${err}`);
            setTimeout(() => scrollToQuestion(q.questionCode), 80);
            return;
          }
        }
      }

      const visibleQuestionCodes = new Set(
        visibleCategories.flatMap((c) => c.visibleQuestions.map((q) => q.questionCode))
      );
      const formattedVcmsAnswers = vcmsQuestions
        .filter((q) => visibleQuestionCodes.has(q.questionCode) && isVcmsValueFilled(q, vcmsAnswers[q.questionCode]))
        .map((q) => formatVcmsAnswerPayload(q, vcmsAnswers[q.questionCode]));

      setShowValidationErrors(false);
      setSubmitting(true);
      try {
        const res: any = await corporateService.submitDelegationForm({
          token,
          batchId: effectiveBatchId,
          vcmsAnswers: formattedVcmsAnswers,
        });
        const updatedApp = res?.data?.applicant || res?.applicant;
        if (updatedApp) {
          setProfile((prev: any) =>
            prev
              ? {
                  ...prev,
                  firstName: updatedApp.firstName || prev.firstName,
                  lastName: updatedApp.lastName || prev.lastName,
                  passportNumber: updatedApp.passportNumber || prev.passportNumber,
                }
              : prev
          );
          if (Array.isArray(updatedApp.documents)) {
            setDocuments(updatedApp.documents);
          }
        }
        showSuccess('Your consular details have been saved to your corporate file.');
        setIsCompleted(true);
      } catch (err: any) {
        showError(err.message || 'Submission failed. Please check your data and try again.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Legacy non-VCMS fallback submit
    if (!passportNumber.trim() || !dob || !passportExpiry || !phone.trim()) {
      showError('Please fill in Passport Number, Date of Birth, Passport Expiry Date, and Contact Mobile.');
      return;
    }

    setSubmitting(true);
    try {
      await corporateService.submitDelegationForm({
        token,
        batchId: effectiveBatchId,
        passportNumber: passportNumber.trim().toUpperCase(),
        dob,
        passportExpiry,
        phone: phone.trim(),
      });
      showSuccess('Your application details have been saved to your corporate file.');
      setIsCompleted(true);
    } catch (err: any) {
      showError(err.message || 'Submission failed. Please check your data and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadMySchengenPdf = async () => {
    try {
      showSuccess('Preparing official Schengen visa application form (PDF)...');
      const dossierId = profile?.dossierId || 'corporate-delegation';
      const applicantId = profile?.applicantId || profile?.id || 'applicant';
      const res: any = await apiClient.post(`/dossiers/${dossierId}/applicants/${applicantId}/application-pdf`, {
        firstName: profile?.firstName,
        lastName: profile?.lastName,
        passportNumber: profile?.passportNumber || passportNumber,
        birthDate: profile?.dob || dob,
        passportExpiry: profile?.passportExpiry || passportExpiry,
        phone: profile?.phone || phone,
        destination: profile?.destination || 'Europe / Schengen',
        purpose: profile?.visaPurposeName || 'Business',
        employerName: profile?.companyName || 'Corporate Partner',
        costCoveredBy: 'By Sponsor / Employer',
      });

      if (res.data?.downloadUrl) {
        const fullUrl = getFileUrl(res.data.downloadUrl);
        const fileRes = await fetch(fullUrl);
        if (!fileRes.ok) throw new Error(`Status ${fileRes.status}`);
        const blob = await fileRes.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = res.data.fileName || `Schengen_Form_${profile?.firstName || 'Employee'}.pdf`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
        showSuccess('Official Schengen PDF downloaded successfully.');
      }
    } catch (err: any) {
      console.error('Schengen PDF error:', err);
      showError('Failed to download Schengen application PDF.');
    }
  };

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Spinner />
      </div>
    );
  }

  if (tokenError) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
        <Card style={{ maxWidth: '500px', textAlign: 'center', padding: '40px 30px' }}>
          <div style={{ color: '#EF4444', marginBottom: '16px', display: 'flex', justifyContent: 'center' }}>
            <svg viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <h2 style={{ fontSize: '20px', fontWeight: 800, color: 'var(--color-primary)' }}>
            Invalid or Expired Delegation Link
          </h2>
          <p style={{ fontSize: '14px', color: 'var(--color-text-secondary)', margin: '12px 0 24px', lineHeight: 1.6 }}>
            {tokenError}
          </p>
          <Button variant="outline" onClick={() => navigate('/')}>
            Back to Portal Home
          </Button>
        </Card>
      </div>
    );
  }

  if (isCompleted) {
    return (
      <div className="corp-del-page" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Card style={{ maxWidth: '580px', width: '100%', textAlign: 'center', padding: '40px 30px' }}>
          <div style={{ color: 'var(--color-tertiary, #059669)', marginBottom: '16px', display: 'flex', justifyContent: 'center' }}>
            <CheckCircleIcon size={56} />
          </div>
          <h2 style={{ fontSize: '22px', fontWeight: 800, color: 'var(--color-primary)' }}>
            Information Submitted Successfully
          </h2>
          <p style={{ fontSize: '14px', color: 'var(--color-text-secondary)', margin: '12px 0 20px', lineHeight: 1.6 }}>
            Thank you, <strong>{profile?.firstName} {profile?.lastName}</strong>. Your consular questionnaire and uploaded
            documents have been linked to your corporate visa dossier for <strong>{profile?.companyName}</strong>.
          </p>
          <div
            style={{
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
              borderRadius: '12px',
              padding: '14px 18px',
              textAlign: 'left',
              fontSize: '0.86rem',
              marginBottom: '22px',
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
            }}
          >
            {profile?.batchName && (
              <div>
                Batch: <strong>{profile.batchName}</strong>
              </div>
            )}
            <div>
              Destination Country: <strong>{profile?.destination || 'Europe / Schengen'}</strong>
            </div>
            {profile?.visaPurposeName && (
              <div>
                Visa Purpose: <strong>{profile.visaPurposeName}</strong>
              </div>
            )}
            <div>
              Uploaded Documents: <strong>{documents.length}</strong>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
            <Button
              variant="primary"
              onClick={handleDownloadMySchengenPdf}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', backgroundColor: '#EF4444', borderColor: '#EF4444' }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 16, height: 16 }}>
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                <polyline points="14 2 14 8 20 8" />
                <line x1="16" y1="13" x2="8" y2="13" />
                <line x1="16" y1="17" x2="8" y2="17" />
                <polyline points="10 9 9 9 8 9" />
              </svg>
              Download Schengen Form (PDF)
            </Button>
            <Button variant="outline" onClick={() => setIsCompleted(false)}>
              Edit Submitted Details
            </Button>
            <Button variant="outline" onClick={() => navigate('/')}>
              Back to Portal Home
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const currentCategory = visibleCategories[activeCategoryIdx] || null;
  const uploadedDocsCount = displayDocuments.filter((d) => Boolean(findMatchingUploadedDoc(d))).length;

  return (
    <div className="corp-del-page">
      <input
        type="file"
        ref={fileInputRef}
        style={{ display: 'none' }}
        accept=".pdf,.jpg,.jpeg,.png"
        onChange={handleFileSelected}
      />

      <div className="corp-del-container">
        {/* Header Card */}
        <div className="corp-del-header-card">
          <div className="corp-del-brand">
            <div className="corp-del-logo">ET</div>
            <div className="corp-del-brand-titles">
              <h1>Corporate Visa Delegation Form</h1>
              <p>
                {profile?.destination || 'Europe / Schengen'}
                {profile?.visaTypeName || profile?.visaPurposeName
                  ? ` — ${[profile.visaTypeName, profile.visaPurposeName].filter(Boolean).join(' / ')}`
                  : ' — Employee Consular Information & Document Upload'}
              </p>
            </div>
          </div>

          <div className="corp-del-sponsor-badge">
            <span>Sponsoring Organization</span>
            <strong>{profile?.companyName || 'Corporate Partner'}</strong>
            <div className="corp-del-verified-pill">
              <ShieldIcon size={12} /> Verified Delegation Link
            </div>
          </div>
        </div>

        {/* Read-only Employee & Batch Context Strip */}
        <div className="corp-del-identity-strip">
          <div className="corp-del-id-cell">
            <span>Employee</span>
            <strong>{`${profile?.firstName || ''} ${profile?.lastName || ''}`.trim() || 'Corporate Traveler'}</strong>
          </div>
          <div className="corp-del-id-cell">
            <span>Role &amp; Department</span>
            <strong>
              {profile?.jobTitle || 'Staff'} &bull; {profile?.department || 'General'}
            </strong>
          </div>
          <div className="corp-del-id-cell">
            <span>Assigned Batch</span>
            <strong>{profile?.batchName || profile?.destination || 'Corporate Delegation'}</strong>
          </div>
        </div>

        {/* Section 1: Country-Specific VCMS Application Questionnaire */}
        <div className="corp-del-card">
          <div className="corp-del-section-head">
            <div>
              <h2 className="corp-del-card-title">
                1. {profile?.destination || 'Destination'} Consular Questionnaire
              </h2>
              <p className="corp-del-card-subtitle">
                {hasVcmsPurpose
                  ? `Complete only the consular questions configured for ${profile?.destination || 'your destination country'}.`
                  : 'Please enter your passport and contact details for corporate visa processing.'}
              </p>
            </div>
            {hasVcmsPurpose && progressStats.total > 0 && (
              <div className="corp-del-progress-pill">
                <span>
                  {progressStats.answered} / {progressStats.total} answered
                </span>
                <strong>{progressStats.pct}%</strong>
              </div>
            )}
          </div>

          <form id="corporateDelegationForm" onSubmit={handleSubmit}>
            {hasVcmsPurpose ? (
              visibleCategories.length === 0 ? (
                <div className="corp-del-empty-box">
                  <strong>No application questions configured for this destination yet</strong>
                  <p>
                    There are currently no active consular questions configured for{' '}
                    <strong>{profile?.destination || 'this country'}</strong>. You can upload your required documents below and submit.
                  </p>
                </div>
              ) : (
                <>
                  {visibleCategories.length > 1 && (
                    <div className="corp-del-cat-tabs" role="tablist" aria-label="Questionnaire Sections">
                      {visibleCategories.map((cat, idx) => (
                        <button
                          key={cat.id}
                          type="button"
                          role="tab"
                          aria-selected={idx === activeCategoryIdx}
                          className={`corp-del-cat-pill ${idx === activeCategoryIdx ? 'active' : ''} ${cat.isComplete ? 'completed' : ''}`}
                          onClick={() => setActiveCategoryIdx(idx)}
                        >
                          <span className="corp-del-cat-num">{idx + 1}</span>
                          <span>{cat.nameEn || cat.nameAz}</span>
                          <span className="corp-del-cat-ratio">
                            {cat.answeredCount}/{cat.visibleQuestions.length}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {currentCategory && (
                    <div className="corp-del-vcms-stage">
                      <DynamicVcmsFormRenderer
                        questions={currentCategory.visibleQuestions}
                        answers={vcmsAnswers}
                        onAnswerChange={handleVcmsAnswerChange}
                        categoryId={currentCategory.id}
                        stepFilter={null}
                        countryName={profile?.destination}
                        visaTypeName={profile?.visaTypeName || profile?.vcms?.visaType?.nameEn || undefined}
                        visaPurposeName={
                          profile?.visaPurposeName ||
                          profile?.vcms?.visaPurpose?.nameEn ||
                          profile?.vcms?.schema?.purpose?.nameEn ||
                          undefined
                        }
                        embedded={true}
                        showValidationErrors={showValidationErrors}
                      />

                      {visibleCategories.length > 1 && (
                        <div className="corp-del-step-nav">
                          <button
                            type="button"
                            className="corp-del-btn-step-sec"
                            disabled={activeCategoryIdx === 0}
                            onClick={() => setActiveCategoryIdx((i) => Math.max(0, i - 1))}
                          >
                            Previous Section
                          </button>
                          <span className="corp-del-step-indicator">
                            Section {activeCategoryIdx + 1} / {visibleCategories.length}
                          </span>
                          <button
                            type="button"
                            className="corp-del-btn-step-pri"
                            disabled={activeCategoryIdx >= visibleCategories.length - 1}
                            onClick={() => setActiveCategoryIdx((i) => Math.min(visibleCategories.length - 1, i + 1))}
                          >
                            Next Section
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )
            ) : (
              <div className="corp-del-fallback-grid">
                <Input
                  label="Passport Number"
                  placeholder="e.g. C12345678"
                  value={passportNumber}
                  onChange={(e) => setPassportNumber(e.target.value)}
                  required
                />
                <Input
                  label="Date of Birth"
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  required
                />
                <Input
                  label="Passport Expiry Date"
                  type="date"
                  value={passportExpiry}
                  onChange={(e) => setPassportExpiry(e.target.value)}
                  required
                />
                <Input
                  label="Contact Mobile"
                  type="tel"
                  placeholder="+994 50 000 00 00"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                />
              </div>
            )}
          </form>
        </div>

        {/* Section 2: Country-Specific VCMS Required Documents (Interactive Upload Desk) */}
        <div className="corp-del-card">
          <div className="corp-del-section-head">
            <div>
              <h2 className="corp-del-card-title">2. Required Consular Documents</h2>
              <p className="corp-del-card-subtitle">
                Upload clear scans (PDF, JPG, or PNG, max 15 MB) required for{' '}
                <strong>{profile?.destination || 'your destination country'}</strong>.
              </p>
            </div>
            <div className="corp-del-progress-pill">
              <span>Uploaded:</span>
              <strong>
                {uploadedDocsCount} / {displayDocuments.length}
              </strong>
            </div>
          </div>

          {displayDocuments.length === 0 ? (
            <div className="corp-del-empty-box">
              <strong>No required documents configured for this destination yet</strong>
              <p>
                There are currently no active consular documents configured for{' '}
                <strong>{profile?.destination || 'this destination'}</strong> and selected visa purpose.
              </p>
            </div>
          ) : (
            <div className="corp-del-docs-list">
              {displayDocuments.map((reqDoc) => {
                const existing = findMatchingUploadedDoc(reqDoc);
                const isUploaded = Boolean(existing);
                const isUploadingThis = uploadingDocKey === reqDoc.key;
                const docStatus = existing?.status;
                const isRejected = docStatus === 'REJECTED' || docStatus === 'NEEDS_CORRECTION';
                const fileUrl = existing?.fileUrl ? getFileUrl(existing.fileUrl) : '';

                return (
                  <div
                    key={reqDoc.key}
                    className={`corp-del-doc-row ${isRejected ? 'rejected' : isUploaded ? 'uploaded' : ''}`}
                  >
                    <div className="corp-del-doc-left">
                      <div className="corp-del-doc-icon">
                        {isRejected ? (
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 20, height: 20 }}>
                            <circle cx="12" cy="12" r="10" />
                            <line x1="12" y1="8" x2="12" y2="12" />
                            <line x1="12" y1="16" x2="12.01" y2="16" />
                          </svg>
                        ) : isUploaded ? (
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" style={{ width: 20, height: 20 }}>
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        ) : (
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 20, height: 20 }}>
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                            <polyline points="14 2 14 8 20 8" />
                          </svg>
                        )}
                      </div>
                      <div className="corp-del-doc-text">
                        <div className="corp-del-doc-title-row">
                          <h4>{reqDoc.title}</h4>
                          <span className={`corp-del-req-pill ${reqDoc.isMandatory ? 'mandatory' : 'optional'}`}>
                            {reqDoc.isMandatory ? 'Mandatory' : 'Optional'}
                          </span>
                          {docStatus === 'VERIFIED' && (
                            <span className="corp-del-status-pill verified">Verified</span>
                          )}
                          {isRejected && (
                            <span className="corp-del-status-pill rejected">Action Required</span>
                          )}
                        </div>
                        <p>{reqDoc.desc}</p>
                        {existing?.operatorNotes && (
                          <div className="corp-del-doc-note">
                            <strong>Consular Note:</strong> {existing.operatorNotes}
                          </div>
                        )}
                        {isUploaded && (existing?.originalFileName || existing?.fileName) && (
                          <a
                            href={fileUrl || '#'}
                            target="_blank"
                            rel="noreferrer"
                            className="corp-del-uploaded-file"
                          >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 13, height: 13 }}>
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                            {existing.originalFileName || existing.fileName}
                          </a>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      className={`corp-del-btn-upload ${isUploaded ? 'reupload' : ''}`}
                      onClick={() => triggerUpload(reqDoc)}
                      disabled={Boolean(uploadingDocKey) || !profile?.applicantId}
                    >
                      {isUploadingThis ? 'Uploading...' : isUploaded ? 'Replace File' : 'Upload File'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <div className="corp-del-footer">
            <span style={{ fontSize: '0.84rem', color: '#64748B' }}>
              Confirm your details and submit them directly to your corporate HR visa dossier.
            </span>
            <button
              type="submit"
              form="corporateDelegationForm"
              className="corp-del-btn-submit"
              disabled={submitting}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 18, height: 18 }}>
                <polyline points="20 6 9 17 4 12" />
              </svg>
              {submitting ? 'Submitting...' : 'Submit Visa Details to HR'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

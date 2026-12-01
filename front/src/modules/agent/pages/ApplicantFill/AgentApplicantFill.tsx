import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { agentService, dossierService } from '@/shared/api/services';
import { evaluateFrontendConditionSet } from '@/modules/admin/api/vcmsApi';
import DynamicVcmsFormRenderer, {
    extractHydratedVcmsAnswer,
    formatVcmsAnswerPayload,
    isVcmsValueFilled,
    validateVcmsQuestionValue,
    type VcmsCategoryItem,
    type VcmsQuestionItem,
} from '@/modules/applicant/components/VcmsDynamicForm/DynamicVcmsFormRenderer';
import { useToast } from '@/shared/context/ToastContext';
import { getFileUrl } from '@/shared/utils/file.util';
import './AgentApplicantFill.css';

const LEGACY_FALLBACK_DOC_TYPES = [
    { type: 'PASSPORT', title: 'Xarici Pasportun Əsas Səhifəsi', desc: 'Pasportun foto və məlumatlar olan səhifəsinin aydın rəngli surəti.', isMandatory: true },
    { type: 'BIOMETRIC_PHOTO', title: 'Biometrik Fotoşəkil (3.5 x 4.5)', desc: 'Son 6 ayda çəkilmiş, ağ fonda ICAO standartına uyğun fotoşəkil.', isMandatory: true },
    { type: 'INSURANCE', title: 'Schengen Tibbi Sığortası', desc: 'Minimum 30,000 EUR təminatlı beynəlxalq səyahət sığortası sertifikatı.', isMandatory: true },
    { type: 'FLIGHT_ITINERARY', title: 'Aviabilet və ya Otel Rezervasiyası', desc: 'Səyahət tarixlərini təsdiq edən gediş-dönüş bilet və ya otel bronu.', isMandatory: true },
    { type: 'BANK_STATEMENT', title: 'Bank Çıxarışı (İş Yeri Arayışı)', desc: 'Son 3-6 aylıq bank hesab çıxarışı və ya iş yerindən rəsmi arayış.', isMandatory: true },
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

interface SelfFillDocItem {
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

export default function AgentApplicantFill() {
    const [searchParams] = useSearchParams();
    const groupId = searchParams.get('groupId');
    const applicantId = searchParams.get('applicantId');
    const { showSuccess, showError } = useToast();

    const [loading, setLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [isSubmitted, setIsSubmitted] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    // Backend Loaded Data
    const [groupData, setGroupData] = useState<any>(null);
    const [applicantData, setApplicantData] = useState<any>(null);

    // Legacy fallback fields (used ONLY when destination country has zero VCMS setup)
    const [firstName, setFirstName] = useState('');
    const [lastName, setLastName] = useState('');
    const [passportNumber, setPassportNumber] = useState('');
    const [dob, setDob] = useState('');
    const [contactPhone, setContactPhone] = useState('');
    const [contactEmail, setContactEmail] = useState('');

    // VCMS Country-Specific Schema State
    const [hasVcmsPurpose, setHasVcmsPurpose] = useState(false);
    const [vcmsCategories, setVcmsCategories] = useState<VcmsCategoryItem[]>([]);
    const [vcmsQuestions, setVcmsQuestions] = useState<VcmsQuestionItem[]>([]);
    const [vcmsDocuments, setVcmsDocuments] = useState<any[]>([]);
    const [additionalRequests, setAdditionalRequests] = useState<any[]>([]);
    const [vcmsAnswers, setVcmsAnswers] = useState<Record<string, any>>({});
    const [activeCategoryIdx, setActiveCategoryIdx] = useState<number>(0);
    const [showValidationErrors, setShowValidationErrors] = useState(false);

    // Document Upload state
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [selectedDocItem, setSelectedDocItem] = useState<SelfFillDocItem | null>(null);
    const [uploadingDocKey, setUploadingDocKey] = useState<string | null>(null);
    const [documents, setDocuments] = useState<any[]>([]);

    const loadData = async () => {
        if (!groupId || !applicantId) {
            setErrorMsg('Müraciət linki natamamdır. Zəhmət olmasa tur agentinizdən tam linki yenidən əldə edin.');
            setLoading(false);
            return;
        }

        try {
            setLoading(true);
            const res: any = await agentService.getCustomerSelfFillData(groupId, applicantId);
            if (res.data) {
                const g = res.data.group;
                const a = res.data.applicant;
                setGroupData(g);
                setApplicantData(a);

                setFirstName(a.firstName || '');
                setLastName(a.lastName || '');
                setPassportNumber(a.passportNumber || '');
                setDob(a.birthDate ? String(a.birthDate).split('T')[0] : (a.formDataJson?.dob || ''));
                setContactPhone(a.formDataJson?.contactPhone || a.formDataJson?.homePhone || '');
                setContactEmail(a.formDataJson?.contactEmail || a.formDataJson?.homeEmail || '');
                setDocuments(a.documents || []);

                const vcms = res.data.vcms;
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
                        firstName: a.firstName || a.formDataJson?.firstName || '',
                        lastName: a.lastName || a.formDataJson?.lastName || '',
                        passportNumber: a.passportNumber || a.formDataJson?.passportNumber || '',
                        birthDate: a.birthDate ? String(a.birthDate).split('T')[0] : (a.formDataJson?.birthDate || a.formDataJson?.dob || ''),
                        nationality: a.nationality || a.formDataJson?.nationality || '',
                        gender: a.gender || a.formDataJson?.gender || '',
                        homeEmail: a.formDataJson?.homeEmail || a.formDataJson?.contactEmail || '',
                        homePhone: a.formDataJson?.homePhone || a.formDataJson?.contactPhone || '',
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
            }
        } catch (err: any) {
            console.error('Self-fill load error:', err);
            setErrorMsg(err.message || 'Məlumatları yükləmək mümkün olmadı. Linkin etibarlılıq müddətini yoxlayın.');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadData();
    }, [groupId, applicantId]);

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
                    nameAz: 'Ərizə Sualları',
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
    const displayDocuments: SelfFillDocItem[] = useMemo(() => {
        const customEntries: SelfFillDocItem[] = additionalRequests.map((req: any) => ({
            key: `add-req-${req.id}`,
            type: req.documentCode,
            documentCode: req.documentCode,
            configId: undefined,
            additionalDocumentRequestId: req.id,
            isAdditionalOfficerRequest: true,
            dueDate: req.dueDate || null,
            title: `[Əlavə Tələb] ${req.title}`,
            desc: `${req.description}${req.dueDate ? ` (Son tarix: ${String(req.dueDate).split('T')[0]})` : ''}`,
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
                                ? `${d.documentCode} — ${d.nameAz || d.nameEn || d.documentCode}`
                                : (d.nameAz || d.nameEn || 'Sənəd'),
                            desc: d.descriptionAz || d.descriptionEn || 'Ölkə üzrə tələb olunan rəsmi konsulluq sənədi.',
                            isMandatory: Boolean(evalState.isRequired),
                        };
                    }),
            ];
        }

        return [
            ...customEntries,
            ...LEGACY_FALLBACK_DOC_TYPES.map((r) => ({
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

    const findMatchingUploadedDoc = (reqDoc: SelfFillDocItem) =>
        documents.find(
            (d) =>
                (reqDoc.configId && d.purposeDocumentConfigId === reqDoc.configId) ||
                (reqDoc.documentCode && d.globalDocumentCode === reqDoc.documentCode) ||
                d.requiredDocumentType === reqDoc.type ||
                (reqDoc.documentCode && d.requiredDocumentType === reqDoc.documentCode)
        );

    const triggerUpload = (docItem: SelfFillDocItem) => {
        setSelectedDocItem(docItem);
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
            fileInputRef.current.click();
        }
    };

    const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file || !groupId || !applicantId || !selectedDocItem) return;

        if (file.size > 15 * 1024 * 1024) {
            showError('Faylın ölçüsü maksimum 15 MB ola bilər.');
            return;
        }

        setUploadingDocKey(selectedDocItem.key);
        try {
            const formData = new FormData();
            formData.append('file', file);
            formData.append('requiredDocumentType', selectedDocItem.type);
            formData.append('globalDocumentCode', selectedDocItem.documentCode);
            if (selectedDocItem.configId) {
                formData.append('purposeDocumentConfigId', selectedDocItem.configId);
            }
            if (selectedDocItem.additionalDocumentRequestId) {
                formData.append('additionalDocumentRequestId', selectedDocItem.additionalDocumentRequestId);
            }

            const res: any = await agentService.uploadCustomerDoc(groupId, applicantId, formData);
            showSuccess('Sənəd uğurla yükləndi!');
            if (res.data?.document) {
                const uploaded = res.data.document;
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
                await loadData();
            }
        } catch (err: any) {
            console.error('Upload error:', err);
            showError(err.message || 'Faylı yükləmək mümkün olmadı.');
        } finally {
            setUploadingDocKey(null);
            setSelectedDocItem(null);
        }
    };

    const handleVcmsAnswerChange = (q: VcmsQuestionItem, val: any) => {
        setVcmsAnswers((prev) => ({ ...prev, [q.questionCode]: val }));
    };

    const scrollToQuestion = (questionCode: string) => {
        const el = document.querySelector(`[data-question-code="${questionCode}"]`);
        if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!groupId || !applicantId) return;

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
                        showError(`${cat.nameAz || cat.nameEn} — ${q.titleAz || q.titleEn}: ${err}`);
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
            setIsSaving(true);
            try {
                const res: any = await agentService.submitCustomerSelfFill(groupId, applicantId, {
                    vcmsAnswers: formattedVcmsAnswers,
                });
                const savedApp = res.data?.applicant;
                if (savedApp) {
                    setApplicantData(savedApp);
                    setFirstName(savedApp.firstName || firstName);
                    setLastName(savedApp.lastName || lastName);
                    setPassportNumber(savedApp.passportNumber || passportNumber);
                }
                showSuccess('Məlumatlarınız uğurla qeydiyyata alındı!');
                setIsSubmitted(true);
            } catch (err: any) {
                console.error('Submit error:', err);
                showError(err.message || 'Məlumatları saxlamaq mümkün olmadı.');
            } finally {
                setIsSaving(false);
            }
            return;
        }

        // Legacy non-VCMS fallback submit
        if (!firstName.trim() || !lastName.trim() || !passportNumber.trim()) {
            showError('Zəhmət olmasa Ad, Soyad və Pasport nömrənizi daxil edin.');
            return;
        }

        setIsSaving(true);
        try {
            await agentService.submitCustomerSelfFill(groupId, applicantId, {
                firstName: firstName.trim(),
                lastName: lastName.trim(),
                passportNumber: passportNumber.trim().toUpperCase(),
                birthDate: dob || undefined,
                formDataJson: {
                    dob,
                    contactPhone,
                    contactEmail,
                },
            });
            showSuccess('Məlumatlarınız uğurla qeydiyyata alındı!');
            setIsSubmitted(true);
        } catch (err: any) {
            console.error('Submit error:', err);
            showError(err.message || 'Məlumatları saxlamaq mümkün olmadı.');
        } finally {
            setIsSaving(false);
        }
    };

    const handleDownloadMySchengenPdf = async () => {
        try {
            showSuccess('Rəsmi Şengen vizası ərizə forması (PDF) hazırlanır...');
            const dossierId = groupData?.dossierId || applicantData?.dossierId || groupId || 'agent-group';
            const res = await dossierService.getApplicationFormPdf(dossierId, applicantId || 'applicant', {
                ...(applicantData?.formDataJson || {}),
                firstName: applicantData?.firstName || firstName,
                lastName: applicantData?.lastName || lastName,
                passportNumber: applicantData?.passportNumber || passportNumber,
                birthDate: dob,
                phone: contactPhone,
                email: contactEmail,
                destination: groupData?.destination || 'Europe / Schengen',
                purpose: groupData?.visaPurposeName || groupData?.projectReason || 'Tourism',
                arrivalDate: groupData?.travelDate,
            });

            if (res.data?.downloadUrl) {
                const fullUrl = getFileUrl(res.data.downloadUrl);
                const fileRes = await fetch(fullUrl);
                if (!fileRes.ok) throw new Error(`Status ${fileRes.status}`);
                const blob = await fileRes.blob();
                const blobUrl = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = blobUrl;
                a.download = res.data.fileName || `Schengen_Form_${firstName || 'Traveler'}_${lastName || 'Application'}.pdf`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
                showSuccess('Şengen forması (PDF) uğurla endirildi!');
            }
        } catch (err: any) {
            console.error('Schengen PDF download error:', err);
            showError('Şengen PDF formasını yükləmək mümkün olmadı.');
        }
    };

    if (loading) {
        return (
            <div className="agent-fill-page" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <div style={{ textAlign: 'center', color: '#1E3A8A' }}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 44, height: 44, animation: 'spin 1s linear infinite' }}>
                        <circle cx="12" cy="12" r="10" />
                        <path d="M12 2a10 10 0 0 1 10 10" />
                    </svg>
                    <p style={{ marginTop: '12px', fontWeight: 600 }}>Ölkə üzrə müraciət anketi yüklənir...</p>
                </div>
            </div>
        );
    }

    if (errorMsg) {
        return (
            <div className="agent-fill-page">
                <div className="agent-fill-container" style={{ maxWidth: '540px', marginTop: '60px' }}>
                    <div className="agent-fill-card" style={{ textAlign: 'center', padding: '48px 32px' }}>
                        <div style={{ width: 56, height: 56, borderRadius: '50%', background: '#FEE2E2', color: '#DC2626', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px auto' }}>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 32, height: 32 }}>
                                <circle cx="12" cy="12" r="10" />
                                <line x1="12" y1="8" x2="12" y2="12" />
                                <line x1="12" y1="16" x2="12.01" y2="16" />
                            </svg>
                        </div>
                        <h2 style={{ fontSize: '1.3rem', color: '#0F1E36', marginBottom: '8px' }}>Müraciət Linki Tapılmadı</h2>
                        <p style={{ color: '#64748B', fontSize: '0.92rem', marginBottom: '24px' }}>{errorMsg}</p>
                    </div>
                </div>
            </div>
        );
    }

    if (isSubmitted) {
        const displayName = `${applicantData?.firstName || firstName} ${applicantData?.lastName || lastName}`.trim() || 'Səyahətçi';
        return (
            <div className="agent-fill-page">
                <div className="agent-fill-container" style={{ maxWidth: '600px', marginTop: '40px' }}>
                    <div className="agent-fill-card success-splash-card">
                        <div className="success-splash-icon">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                                <polyline points="20 6 9 17 4 12" />
                            </svg>
                        </div>
                        <h2 style={{ fontSize: '1.5rem', fontWeight: 800, color: '#0F1E36', marginBottom: '8px' }}>
                            Məlumatlarınız Uğurla Qəbul Edildi!
                        </h2>
                        <p style={{ color: '#475569', fontSize: '0.95rem', lineHeight: '1.6', marginBottom: '24px' }}>
                            Hörmətli <strong>{displayName}</strong>, viza müraciətiniz üçün təqdim etdiyiniz məlumatlar və sənədlər qeydə alındı və tur agentiniz <strong>{groupData?.agencyName}</strong> tərəfindən nəzərdən keçiriləcək.
                        </p>
                        <div style={{ background: '#F8FAFC', padding: '16px', borderRadius: '12px', border: '1px solid #E2E8F0', textAlign: 'left', fontSize: '0.88rem' }}>
                            <div style={{ marginBottom: '6px' }}>Qrup / Səfər: <strong>{groupData?.name}</strong></div>
                            <div style={{ marginBottom: '6px' }}>Təyinat Ölkəsi: <strong>{groupData?.destination}</strong></div>
                            {groupData?.visaPurposeName && (
                                <div style={{ marginBottom: '6px' }}>Viza Məqsədi: <strong>{groupData.visaPurposeName}</strong></div>
                            )}
                            <div>Yüklənmiş Sənədlər: <strong>{documents.length} ədəd</strong></div>
                        </div>
                        <div style={{ marginTop: '20px', display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                onClick={handleDownloadMySchengenPdf}
                                className="btn-submit-customer"
                                style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: '#EF4444', width: 'auto', padding: '12px 24px', cursor: 'pointer' }}
                            >
                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 18, height: 18 }}>
                                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                    <polyline points="14 2 14 8 20 8" />
                                    <line x1="16" y1="13" x2="8" y2="13" />
                                    <line x1="16" y1="17" x2="8" y2="17" />
                                    <polyline points="10 9 9 9 8 9" />
                                </svg>
                                Rəsmi Şengen Formasını Yüklə (PDF)
                            </button>
                            <button
                                type="button"
                                onClick={() => setIsSubmitted(false)}
                                style={{ padding: '12px 20px', borderRadius: '10px', border: '1px solid #CBD5E1', background: '#FFFFFF', color: '#334155', fontWeight: 700, cursor: 'pointer' }}
                            >
                                Məlumatlara Düzəliş Et
                            </button>
                        </div>
                        <p style={{ marginTop: '24px', fontSize: '0.85rem', color: '#94A3B8' }}>
                            Təşəkkür edirik! Bu səhifəni bağlaya bilərsiniz.
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    const currentCategory = visibleCategories[activeCategoryIdx] || null;
    const uploadedDocsCount = displayDocuments.filter((d) => Boolean(findMatchingUploadedDoc(d))).length;

    return (
        <div className="agent-fill-page">
            <input
                type="file"
                ref={fileInputRef}
                style={{ display: 'none' }}
                accept=".pdf,.jpg,.jpeg,.png"
                onChange={handleFileSelected}
            />

            <div className="agent-fill-container">
                {/* Header Brand */}
                <div className="agent-fill-header-card">
                    <div className="agent-fill-brand">
                        <div className="brand-icon-shield">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                            </svg>
                        </div>
                        <div className="brand-titles">
                            <h1>EuroTech Visa Portal</h1>
                            <p>
                                {groupData?.destination || 'Schengen'}
                                {groupData?.visaTypeName || groupData?.visaPurposeName
                                    ? ` — ${[groupData.visaTypeName, groupData.visaPurposeName].filter(Boolean).join(' / ')}`
                                    : ' — Səyahətçi Məlumatlarının Təqdim Edilməsi'}
                            </p>
                        </div>
                    </div>
                    <div className="agent-fill-agency-badge">
                        <span>Tur Agentliyi</span>
                        <strong>{groupData?.agencyName || 'Partnyor Turizm'}</strong>
                    </div>
                </div>

                {/* Section 1: Country-Specific VCMS Application Questionnaire */}
                <div className="agent-fill-card">
                    <div className="self-fill-section-head">
                        <div>
                            <h2 className="agent-fill-card-title">
                                1. {groupData?.destination || 'Ölkə'} Viza Müraciət Anketi
                            </h2>
                            <p className="agent-fill-card-subtitle" style={{ marginBottom: 0 }}>
                                {hasVcmsPurpose
                                    ? `Yalnız ${groupData?.destination || 'təyinat ölkəsi'} üçün konsulluq tərəfindən tələb olunan sualları cavablandırın.`
                                    : 'Zəhmət olmasa xarici pasportunuza uyğun məlumatları daxil edin.'}
                            </p>
                        </div>
                        {hasVcmsPurpose && progressStats.total > 0 && (
                            <div className="self-fill-progress-pill">
                                <span>{progressStats.answered} / {progressStats.total} sual</span>
                                <strong>{progressStats.pct}%</strong>
                            </div>
                        )}
                    </div>

                    <form id="customerFillForm" onSubmit={handleSubmit}>
                        {hasVcmsPurpose ? (
                            visibleCategories.length === 0 ? (
                                <div className="self-fill-empty-box">
                                    <strong>Bu ölkə üçün ərizə sualları hələ konfiqurasiya edilməyib</strong>
                                    <p>
                                        Hazırda <strong>{groupData?.destination || 'bu təyinat ölkəsi'}</strong> üçün aktiv sual siyahısı əlavə edilməyib. Sənədlərinizi aşağıdan yükləyib göndərə bilərsiniz.
                                    </p>
                                </div>
                            ) : (
                                <>
                                    {/* Dynamic VCMS Category Navigation Pills */}
                                    {visibleCategories.length > 1 && (
                                        <div className="self-fill-cat-tabs" role="tablist" aria-label="Anket Bölmələri">
                                            {visibleCategories.map((cat, idx) => (
                                                <button
                                                    key={cat.id}
                                                    type="button"
                                                    role="tab"
                                                    aria-selected={idx === activeCategoryIdx}
                                                    className={`self-fill-cat-pill ${idx === activeCategoryIdx ? 'active' : ''} ${cat.isComplete ? 'completed' : ''}`}
                                                    onClick={() => setActiveCategoryIdx(idx)}
                                                >
                                                    <span className="cat-pill-num">{idx + 1}</span>
                                                    <span className="cat-pill-name">{cat.nameAz || cat.nameEn}</span>
                                                    <span className="cat-pill-ratio">
                                                        {cat.answeredCount}/{cat.visibleQuestions.length}
                                                    </span>
                                                </button>
                                            ))}
                                        </div>
                                    )}

                                    {currentCategory && (
                                        <div className="self-fill-vcms-stage">
                                            <DynamicVcmsFormRenderer
                                                questions={currentCategory.visibleQuestions}
                                                answers={vcmsAnswers}
                                                onAnswerChange={handleVcmsAnswerChange}
                                                categoryId={currentCategory.id}
                                                stepFilter={null}
                                                countryName={groupData?.destination}
                                                visaTypeName={groupData?.visaTypeName || undefined}
                                                visaPurposeName={groupData?.visaPurposeName || undefined}
                                                embedded={true}
                                                showValidationErrors={showValidationErrors}
                                            />

                                            {visibleCategories.length > 1 && (
                                                <div className="self-fill-step-nav">
                                                    <button
                                                        type="button"
                                                        className="btn-step-nav-secondary"
                                                        disabled={activeCategoryIdx === 0}
                                                        onClick={() => setActiveCategoryIdx((i) => Math.max(0, i - 1))}
                                                    >
                                                        Əvvəlki Bölmə
                                                    </button>
                                                    <span className="step-nav-indicator">
                                                        Bölmə {activeCategoryIdx + 1} / {visibleCategories.length}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        className="btn-step-nav-primary"
                                                        disabled={activeCategoryIdx >= visibleCategories.length - 1}
                                                        onClick={() => setActiveCategoryIdx((i) => Math.min(visibleCategories.length - 1, i + 1))}
                                                    >
                                                        Növbəti Bölmə
                                                    </button>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </>
                            )
                        ) : (
                            <div className="agent-fill-grid" style={{ marginTop: '18px' }}>
                                <div className="agent-fill-input-group">
                                    <label>Ad (First Name) *</label>
                                    <input
                                        type="text"
                                        className="agent-fill-input"
                                        placeholder="e.g. Leyla"
                                        value={firstName}
                                        onChange={(e) => setFirstName(e.target.value)}
                                        required
                                    />
                                </div>
                                <div className="agent-fill-input-group">
                                    <label>Soyad (Last Name) *</label>
                                    <input
                                        type="text"
                                        className="agent-fill-input"
                                        placeholder="e.g. Məmmədova"
                                        value={lastName}
                                        onChange={(e) => setLastName(e.target.value)}
                                        required
                                    />
                                </div>
                                <div className="agent-fill-input-group">
                                    <label>Xarici Pasport Nömrəsi *</label>
                                    <input
                                        type="text"
                                        className="agent-fill-input"
                                        placeholder="e.g. C12345678"
                                        value={passportNumber}
                                        onChange={(e) => setPassportNumber(e.target.value.toUpperCase())}
                                        required
                                    />
                                </div>
                                <div className="agent-fill-input-group">
                                    <label>Doğum Tarixi *</label>
                                    <input
                                        type="date"
                                        className="agent-fill-input"
                                        value={dob}
                                        onChange={(e) => setDob(e.target.value)}
                                        required
                                    />
                                </div>
                                <div className="agent-fill-input-group">
                                    <label>Əlaqə Nömrəsi (Mobil) *</label>
                                    <input
                                        type="tel"
                                        className="agent-fill-input"
                                        placeholder="+994 50 123 45 67"
                                        value={contactPhone}
                                        onChange={(e) => setContactPhone(e.target.value)}
                                        required
                                    />
                                </div>
                                <div className="agent-fill-input-group">
                                    <label>E-poçt Ünvanı</label>
                                    <input
                                        type="email"
                                        className="agent-fill-input"
                                        placeholder="email@example.com"
                                        value={contactEmail}
                                        onChange={(e) => setContactEmail(e.target.value)}
                                    />
                                </div>
                            </div>
                        )}
                    </form>
                </div>

                {/* Section 2: Country-Specific VCMS Required Documents */}
                <div className="agent-fill-card">
                    <div className="self-fill-section-head">
                        <div>
                            <h2 className="agent-fill-card-title">2. Tələb Olunan Viza Sənədləri</h2>
                            <p className="agent-fill-card-subtitle" style={{ marginBottom: 0 }}>
                                {groupData?.destination || 'Təyinat ölkəsi'} üçün tələb olunan sənədlərin aydın şəklini və ya PDF faylını yükləyin (Maks. 15MB).
                            </p>
                        </div>
                        <div className="self-fill-progress-pill">
                            <span>Yüklənib:</span>
                            <strong>{uploadedDocsCount} / {displayDocuments.length}</strong>
                        </div>
                    </div>

                    {displayDocuments.length === 0 ? (
                        <div className="self-fill-empty-box" style={{ marginTop: '16px' }}>
                            <strong>Bu ölkə üçün tələb olunan sənəd konfiqurasiya edilməyib</strong>
                            <p>
                                Hazırda <strong>{groupData?.destination || 'bu ölkə'}</strong> və seçilmiş viza məqsədi üçün aktiv sənəd siyahısı mövcud deyil.
                            </p>
                        </div>
                    ) : (
                        <div className="agent-fill-docs-list" style={{ marginTop: '18px' }}>
                            {displayDocuments.map((reqDoc) => {
                                const existing = findMatchingUploadedDoc(reqDoc);
                                const isUploaded = !!existing;
                                const isUploadingThis = uploadingDocKey === reqDoc.key;
                                const docStatus = existing?.status;

                                return (
                                    <div key={reqDoc.key} className={`agent-fill-doc-row ${isUploaded ? 'uploaded' : ''}`}>
                                        <div className="doc-row-left">
                                            <div className="doc-row-icon">
                                                {isUploaded ? (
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
                                            <div className="doc-row-text">
                                                <div className="self-fill-doc-title-row">
                                                    <h4>{reqDoc.title}</h4>
                                                    <span className={`self-fill-req-pill ${reqDoc.isMandatory ? 'mandatory' : 'optional'}`}>
                                                        {reqDoc.isMandatory ? 'Məcburi' : 'Könüllü'}
                                                    </span>
                                                    {docStatus === 'VERIFIED' && (
                                                        <span className="self-fill-status-pill verified">Təsdiqlənib</span>
                                                    )}
                                                    {(docStatus === 'REJECTED' || docStatus === 'NEEDS_CORRECTION') && (
                                                        <span className="self-fill-status-pill rejected">Düzəliş Tələb Olunur</span>
                                                    )}
                                                </div>
                                                <p>{reqDoc.desc}</p>
                                                {existing?.operatorNotes && (
                                                    <div className="self-fill-doc-note">
                                                        <strong>Konsul Qeydi:</strong> {existing.operatorNotes}
                                                    </div>
                                                )}
                                                {isUploaded && (existing?.originalFileName || existing?.fileName) && (
                                                    <span className="self-fill-uploaded-file">
                                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 13, height: 13 }}>
                                                            <polyline points="20 6 9 17 4 12" />
                                                        </svg>
                                                        {existing.originalFileName || existing.fileName}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            className={`btn-upload-customer ${isUploaded ? 'reupload' : ''}`}
                                            onClick={() => triggerUpload(reqDoc)}
                                            disabled={Boolean(uploadingDocKey)}
                                        >
                                            {isUploadingThis ? 'Yüklənir...' : isUploaded ? 'Yenilə' : 'Fayl Yüklə'}
                                        </button>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    <div className="agent-fill-footer">
                        <span style={{ fontSize: '0.85rem', color: '#64748B' }}>
                            * Məlumatların düzgünlüyünü təsdiq edərək müraciətinizi tamamlayın.
                        </span>
                        <button
                            type="submit"
                            form="customerFillForm"
                            className="btn-submit-customer"
                            disabled={isSaving}
                        >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: 18, height: 18 }}>
                                <polyline points="20 6 9 17 4 12" />
                            </svg>
                            {isSaving ? 'Saxlanılır...' : 'Məlumatları Təsdiqlə və Göndər'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

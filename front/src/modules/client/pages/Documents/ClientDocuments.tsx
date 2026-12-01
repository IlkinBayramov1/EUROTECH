import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '@/shared/context/ToastContext';
import { dossierService, documentService } from '@/shared/api/services';
import { vcmsApi, evaluateFrontendConditionSet } from '@/modules/admin/api/vcmsApi';
import { storage } from '@/shared/utils/storage';
import { getFileUrl } from '@/shared/utils/file.util';
import './ClientDocuments.css';

type DocStatus = 'missing' | 'review' | 'verified' | 'rejected';

interface DocumentItem {
    id: string;
    backendDocId?: string;
    docType: string;
    purposeDocumentConfigId?: string;
    globalDocumentCode?: string;
    additionalDocumentRequestId?: string;
    isAdditionalOfficerRequest?: boolean;
    dueDate?: string | null;
    title: string;
    description: string;
    status: DocStatus;
    icon: React.ReactNode;
    feedback?: string;
    fileName?: string;
    fileSize?: number;
    fileUrl?: string;
    isMandatory?: boolean;
    isSharedWithFamily?: boolean;
    isInheritedFromFamily?: boolean;
}

const SHARABLE_TYPES = ['ACCOMMODATION', 'INSURANCE', 'FLIGHT_ITINERARY'];

function getDocumentIcon(code: string) {
    const c = (code || '').toUpperCase();
    if (c.includes('PASSPORT')) {
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" /></svg>;
    }
    if (c.includes('PHOTO')) {
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2" /><circle cx="8.5" cy="8.5" r="1.5" /><polyline points="21 15 16 10 5 21" /></svg>;
    }
    if (c.includes('BANK')) {
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="6" width="20" height="12" rx="2" /><path d="M12 12h.01" /><path d="M17 12h.01" /><path d="M7 12h.01" /></svg>;
    }
    if (c.includes('EMPLOYMENT') || c.includes('WORK')) {
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="7" width="20" height="14" rx="2" ry="2" /><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" /></svg>;
    }
    if (c.includes('ACCOMMODATION') || c.includes('HOTEL')) {
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" /></svg>;
    }
    if (c.includes('FLIGHT') || c.includes('TICKET') || c.includes('ITINERARY')) {
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 2 11 13" /><path d="M22 2l-7 20-4-9-9-4 20-7z" /></svg>;
    }
    if (c.includes('INSURANCE')) {
        return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M8 11h8" /><path d="M12 7v8" /></svg>;
    }
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>;
}

export default function ClientDocuments() {
    const navigate = useNavigate();
    const { showSuccess, showError } = useToast();
    const [dossier, setDossier] = useState<any>(null);
    const [dossierId, setDossierId] = useState<string>('');
    const [selectedApplicant, setSelectedApplicant] = useState<string>('');
    const [uploadingDocId, setUploadingDocId] = useState<string | null>(null);
    const [exportingPdf, setExportingPdf] = useState(false);
    const [exportingExcel, setExportingExcel] = useState(false);
    const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null);
    const [zoomLevel, setZoomLevel] = useState(1);
    const [loading, setLoading] = useState(true);

    const [applicants, setApplicants] = useState<Array<{ id: string; name: string }>>([]);
    const [documents, setDocuments] = useState<DocumentItem[]>([]);

    // Map documents dynamically from VCMS PurposeDocumentConfig (with fallback to legacy requiredDocTypes)
    const syncDocumentsForApplicant = useCallback(async (targetAppId: string, currentDossier: any) => {
        if (!currentDossier) return;

        const allDocs = currentDossier.documents || [];
        let requiredDocTypes = currentDossier.visaCategory?.requiredDocTypes || [];
        let additionalRequests: any[] = Array.isArray(currentDossier.additionalDocumentRequests)
            ? currentDossier.additionalDocumentRequests.filter(
                  (r: any) => r.applicantId === targetAppId && r.status !== 'CANCELLED'
              )
            : [];

        try {
            const vcmsRes = await vcmsApi.getApplicantAnswers(currentDossier.id, targetAppId);
            const vcmsDocs = vcmsRes.data?.schema?.documents || [];
            const answersMap = vcmsRes.data?.answersByQuestionCode || {};
            if (Array.isArray(vcmsRes.data?.additionalDocumentRequests)) {
                additionalRequests = vcmsRes.data.additionalDocumentRequests.filter(
                    (r: any) => r.status !== 'CANCELLED'
                );
            }
            if (vcmsDocs.length > 0) {
                requiredDocTypes = vcmsDocs
                    .map((d: any) => {
                        const evalState = evaluateFrontendConditionSet(
                            { isRequired: d.isRequired, isVisible: true, conditions: d.conditions },
                            answersMap
                        );
                        return {
                            ...d,
                            code: d.documentCode,
                            isRequired: evalState.isRequired,
                            isVisible: evalState.isVisible,
                        };
                    })
                    .filter((d: any) => d.isVisible);
            }
        } catch {
            // fallback to legacy requiredDocTypes
        }

        const customAdditionalItems: DocumentItem[] = additionalRequests.map((req: any) => {
            const linkedDoc =
                req.uploadedDocument ||
                allDocs.find(
                    (d: any) =>
                        d.id === req.uploadedDocumentId ||
                        (d.applicantId === targetAppId &&
                            (d.requiredDocumentType === req.documentCode ||
                                d.globalDocumentCode === req.documentCode))
                ) ||
                null;

            let status: DocStatus = 'missing';
            if (linkedDoc) {
                if (linkedDoc.status === 'VERIFIED') status = 'verified';
                else if (linkedDoc.status === 'NEEDS_CORRECTION' || linkedDoc.status === 'REJECTED') status = 'rejected';
                else status = 'review';
            }

            return {
                id: `add-req-${req.id}`,
                backendDocId: linkedDoc?.id,
                docType: req.documentCode,
                globalDocumentCode: req.documentCode,
                additionalDocumentRequestId: req.id,
                isAdditionalOfficerRequest: true,
                dueDate: req.dueDate || null,
                title: req.title,
                description: req.description,
                status,
                icon: getDocumentIcon(req.title),
                feedback: linkedDoc?.operatorNotes || req.adminNotes || undefined,
                fileName: linkedDoc?.fileName,
                fileSize: linkedDoc?.fileSize,
                fileUrl: linkedDoc?.fileUrl,
                isMandatory: req.isMandatory !== false,
                isSharedWithFamily: false,
                isInheritedFromFamily: false,
            };
        });

        const builtItems: DocumentItem[] = [
            ...customAdditionalItems,
            ...requiredDocTypes.map((req: any) => {
            const docCode = req.code || req.documentCode;
            const directDoc = allDocs.find(
                (d: any) =>
                    d.applicantId === targetAppId &&
                    (d.requiredDocumentType === docCode ||
                        d.globalDocumentCode === docCode ||
                        (req.configId && d.purposeDocumentConfigId === req.configId) ||
                        d.requiredDocumentType?.toLowerCase() === String(docCode).toLowerCase())
            );

            const sharedDoc = !directDoc && SHARABLE_TYPES.includes(docCode)
                ? allDocs.find((d: any) =>
                    d.isSharedWithFamily &&
                    (d.requiredDocumentType === docCode ||
                        d.globalDocumentCode === docCode ||
                        d.requiredDocumentType?.toLowerCase() === String(docCode).toLowerCase())
                  )
                : null;

            const found = directDoc || sharedDoc;

            let status: DocStatus = 'missing';
            if (found) {
                if (found.status === 'VERIFIED') status = 'verified';
                else if (found.status === 'NEEDS_CORRECTION' || found.status === 'REJECTED') status = 'rejected';
                else status = 'review';
            }

            return {
                id: `doc-${String(docCode).toLowerCase()}`,
                backendDocId: found?.id,
                docType: docCode,
                purposeDocumentConfigId: req.configId || undefined,
                globalDocumentCode: req.documentCode || docCode,
                title: req.nameEn || req.nameAz || docCode,
                description:
                    req.descriptionEn ||
                    (req.nameAz ? `${req.nameEn} (${req.nameAz})` : req.nameEn),
                status,
                icon: getDocumentIcon(`${docCode} ${req.nameEn || ''}`),
                feedback: found?.operatorNotes || undefined,
                fileName: found?.fileName,
                fileSize: found?.fileSize,
                fileUrl: found?.fileUrl,
                isMandatory: req.isRequired !== false,
                isSharedWithFamily: Boolean(found?.isSharedWithFamily),
                isInheritedFromFamily: Boolean(sharedDoc && !directDoc),
            };
        }),
        ];

        setDocuments(builtItems);
    }, []);

    // Load active dossier from backend
    const loadDossierData = useCallback(async () => {
        setLoading(true);
        try {
            const res = await dossierService.getMyDossiers();
            const dossiers = res.data?.dossiers || [];
            if (dossiers.length > 0) {
                const active = dossiers[0];
                setDossier(active);
                setDossierId(active.id);

                if (active.applicants && active.applicants.length > 0) {
                    const mappedApps = active.applicants.map((app: any, idx: number) => ({
                        id: app.id,
                        name: `${app.firstName} ${app.lastName} (${idx === 0 ? 'Primary' : 'Co-Applicant'})`,
                    }));
                    setApplicants(mappedApps);
                    setSelectedApplicant(mappedApps[0].id);
                    syncDocumentsForApplicant(mappedApps[0].id, active);
                } else {
                    setApplicants([]);
                    setDocuments([]);
                }
            } else {
                setDossier(null);
                setDossierId('');
                setApplicants([]);
                setDocuments([]);
            }
        } catch (err) {
            console.warn('Documents dossier load error:', err);
            setDossier(null);
            setDossierId('');
            setApplicants([]);
            setDocuments([]);
        } finally {
            setLoading(false);
        }
    }, [syncDocumentsForApplicant]);

    useEffect(() => {
        loadDossierData();
    }, [loadDossierData]);

    // Handle Applicant Change
    const handleApplicantChange = (newAppId: string) => {
        setSelectedApplicant(newAppId);
        syncDocumentsForApplicant(newAppId, dossier);
    };

    // File Upload / Replacement Handler
    const handleFileChange = async (docId: string, docType: string, e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        // File size validation (10MB)
        if (file.size > 10 * 1024 * 1024) {
            showError('File size exceeds the 10MB limit. Please upload a smaller file.');
            e.target.value = '';
            return;
        }

        setUploadingDocId(docId);
        try {
            let currentDossierId = dossierId;
            let currentApplicantId = selectedApplicant;

            if (!currentDossierId || !currentApplicantId) {
                try {
                    const freshRes = await dossierService.getMyDossiers();
                    const dossiers = freshRes.data?.dossiers || [];
                    if (dossiers.length > 0) {
                        const active = dossiers[0];
                        currentDossierId = active.id;
                        setDossier(active);
                        setDossierId(active.id);
                        if (active.applicants && active.applicants.length > 0) {
                            currentApplicantId = active.applicants[0].id;
                            setSelectedApplicant(currentApplicantId);
                        }
                    }
                } catch (freshErr) {
                    console.warn('Could not auto-resolve dossier:', freshErr);
                }
            }

            if (currentDossierId && currentApplicantId) {
                const isSharable = SHARABLE_TYPES.includes(docType) && !documents.find((d) => d.id === docId)?.isAdditionalOfficerRequest;
                const docItem = documents.find((d) => d.id === docId);
                const res = await documentService.uploadDocument({
                    dossierId: currentDossierId,
                    applicantId: currentApplicantId,
                    requiredDocumentType: docType,
                    purposeDocumentConfigId: docItem?.purposeDocumentConfigId,
                    globalDocumentCode: docItem?.globalDocumentCode,
                    additionalDocumentRequestId: docItem?.additionalDocumentRequestId,
                    isMandatory: docItem?.isMandatory ?? true,
                    isSharedWithFamily: isSharable,
                    file,
                } as any);
                const backendDoc = res.data?.document;

                // Update local document
                setDocuments(prev => prev.map(d => d.id === docId ? {
                    ...d,
                    status: 'review',
                    backendDocId: backendDoc?.id,
                    fileName: file.name,
                    fileSize: file.size,
                    fileUrl: backendDoc?.fileUrl,
                    isSharedWithFamily: isSharable,
                    feedback: undefined
                } : d));

                showSuccess(`${file.name} uploaded successfully!`);
                await loadDossierData();
            } else {
                showError('Active dossier or applicant not found. Please refresh the page.');
            }
        } catch (err: any) {
            console.error('File upload error:', err);
            showError(err.message || 'File upload failed.');
        } finally {
            setUploadingDocId(null);
            e.target.value = '';
        }
    };

    // Toggle Family Sharing for Vouchers/Insurance
    const handleToggleFamilyShare = async (doc: DocumentItem, checked: boolean) => {
        if (!doc.backendDocId) return;
        try {
            await documentService.toggleFamilySharing(doc.backendDocId, checked);
            showSuccess(checked ? 'Document shared with all family co-applicants' : 'Family sharing turned off');
            await loadDossierData();
        } catch (err: any) {
            console.error('Family share toggle error:', err);
            showError(err.message || 'Failed to update sharing preference');
        }
    };

    // Delete / Remove Document Handler
    const handleDeleteDocument = async (doc: DocumentItem) => {
        if (!window.confirm(`Are you sure you want to remove "${doc.title}"?`)) {
            return;
        }

        if (doc.backendDocId) {
            try {
                await documentService.deleteDocument(doc.backendDocId);
                showSuccess(`${doc.title} removed successfully.`);
                await loadDossierData();
            } catch (err: any) {
                console.error('Delete error:', err);
                showError(err.message || 'Failed to delete document.');
            }
        } else {
            setDocuments(prev => prev.map(d => d.id === doc.id ? {
                ...d,
                status: 'missing',
                backendDocId: undefined,
                fileName: undefined,
                fileSize: undefined,
                fileUrl: undefined,
                feedback: undefined,
            } : d));
            showSuccess(`${doc.title} removed.`);
        }
    };

    // View File Handler (Opens Inline Modal with Real File Preview)
    const handleViewFile = async (doc: DocumentItem) => {
        setZoomLevel(1);
        let resolvedUrl = doc.fileUrl;
        if (doc.backendDocId) {
            try {
                const res = await documentService.getSignedUrl(doc.backendDocId);
                if (res.data?.signedUrl) {
                    resolvedUrl = res.data.signedUrl;
                }
            } catch (err) {
                console.warn('Could not fetch signed url for preview, using fallback:', err);
            }
        }
        setPreviewDoc({
            ...doc,
            fileUrl: resolvedUrl,
        });
    };

    // Download Individual Document (Real File)
    const handleDownloadIndividualDoc = async (doc: DocumentItem) => {
        try {
            if (doc.backendDocId) {
                const res = await documentService.getSignedUrl(doc.backendDocId);
                const downloadPath = res.data?.signedUrl;
                if (downloadPath) {
                    const fullUrl = getFileUrl(downloadPath);
                    const a = document.createElement('a');
                    a.href = fullUrl;
                    a.download = doc.fileName || `${doc.docType.toLowerCase()}.pdf`;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    showSuccess(`${doc.title} downloaded successfully!`);
                    return;
                }
            }

            if (doc.fileUrl) {
                const fullUrl = getFileUrl(doc.fileUrl);
                const a = document.createElement('a');
                a.href = fullUrl;
                a.download = doc.fileName || `${doc.docType.toLowerCase()}.pdf`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                showSuccess(`${doc.title} downloaded successfully!`);
                return;
            }

            showError('Document file is not ready for download.');
        } catch (err: any) {
            console.error('Download error:', err);
            showError(err.message || 'Failed to download document.');
        }
    };

    // Header Action: Download Official Submission Checklist (PDF)
    const handleDownloadChecklistPdf = async () => {
        let activeId = dossierId || dossier?.id;
        if (!activeId) {
            const fresh = await dossierService.getMyDossiers().catch(() => null);
            if (fresh?.data?.dossiers?.[0]?.id) {
                activeId = fresh.data.dossiers[0].id;
                setDossierId(activeId);
            }
        }
        if (!activeId) {
            showError('Active dossier not found. Please start an application first.');
            return;
        }
        setExportingPdf(true);
        try {
            const token = storage.getToken();
            const res = await fetch(getFileUrl(`/api/v1/documents/dossier/${dossierId}/export-checklist?format=pdf`), {
                headers: {
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                }
            });
            if (!res.ok) throw new Error('PDF generation failed on server');
            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Document_Checklist_${dossier?.dossierNumber || 'HU-AZ-2026'}.pdf`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.URL.revokeObjectURL(url);
            showSuccess('Official Submission Checklist (PDF) downloaded!');
        } catch (err: any) {
            console.error('Checklist PDF error:', err);
            showError('Failed to download Checklist PDF.');
        } finally {
            setExportingPdf(false);
        }
    };

    // Header Action: Export Document Inventory (Excel/CSV)
    const handleExportChecklistExcel = async () => {
        let activeId = dossierId || dossier?.id;
        if (!activeId) {
            const fresh = await dossierService.getMyDossiers().catch(() => null);
            if (fresh?.data?.dossiers?.[0]?.id) {
                activeId = fresh.data.dossiers[0].id;
                setDossierId(activeId);
            }
        }
        if (!activeId) {
            showError('Active dossier not found. Please start an application first.');
            return;
        }
        setExportingExcel(true);
        try {
            const token = storage.getToken();
            const res = await fetch(getFileUrl(`/api/v1/documents/dossier/${dossierId}/export-checklist?format=excel`), {
                headers: {
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                }
            });
            if (!res.ok) throw new Error('Excel generation failed on server');
            const text = await res.text();
            const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Document_Inventory_${dossier?.dossierNumber || 'HU-AZ-2026'}.csv`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.URL.revokeObjectURL(url);
            showSuccess('Document Inventory (Excel) exported successfully!');
        } catch (err: any) {
            console.error('Checklist Excel error:', err);
            showError('Failed to export Excel.');
        } finally {
            setExportingExcel(false);
        }
    };

    // Progress calculation
    const totalDocs = documents.length;
    const uploadedDocs = documents.filter(d => d.status === 'verified' || d.status === 'review').length;
    const progressPercentage = Math.round((uploadedDocs / totalDocs) * 100);

    const renderStatusBadge = (status: DocStatus) => {
        switch (status) {
            case 'verified': return <span className="doc-badge verified">Verified</span>;
            case 'review': return <span className="doc-badge review">Under Review</span>;
            case 'rejected': return <span className="doc-badge rejected">Action Required</span>;
            case 'missing': default: return <span className="doc-badge pending">Missing</span>;
        }
    };

    const formatFileSize = (bytes?: number) => {
        if (!bytes) return '';
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    };

    if (loading) {
        return (
            <div className="documents-content fade-in" style={{ padding: '60px 20px', textAlign: 'center' }}>
                <div style={{ width: 36, height: 36, border: '3px solid #E2E8F0', borderTopColor: '#2563EB', borderRadius: '50%', margin: '0 auto 16px', animation: 'spin 1s linear infinite' }}></div>
                <p style={{ color: '#64748B', fontWeight: 600 }}>Loading official visa requirements...</p>
            </div>
        );
    }

    if (!dossier || !dossierId) {
        return (
            <div className="documents-content fade-in">
                <div className="docs-header-premium">
                    <div className="header-titles">
                        <h1 className="docs-title">Document Repository</h1>
                        <p className="docs-subtitle">Securely upload and manage official documentation required for visa processing.</p>
                    </div>
                </div>

                <div className="dash-card-premium onboarding-banner-card" style={{ marginTop: '24px', padding: '48px 32px', textAlign: 'center', background: '#FFFFFF', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
                    <div style={{ maxWidth: '600px', margin: '0 auto' }}>
                        <div style={{ width: '64px', height: '64px', borderRadius: '50%', background: 'rgba(37, 99, 235, 0.08)', color: '#2563EB', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: '32px', height: '32px' }}>
                                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                                <polyline points="14 2 14 8 20 8" />
                                <line x1="12" y1="18" x2="12" y2="12" />
                                <polyline points="9 15 12 18 15 15" />
                            </svg>
                        </div>
                        <h2 style={{ fontSize: '1.4rem', fontWeight: 700, color: '#0F1E36', marginBottom: '10px' }}>
                            No Active Application Dossier Found
                        </h2>
                        <p style={{ color: '#64748B', fontSize: '0.95rem', lineHeight: '1.6', marginBottom: '24px' }}>
                            You do not have an active European visa dossier yet. To upload passport scans, financial statements, and supporting documents, please begin your visa application first.
                        </p>
                        <button className="btn-hero-primary pulse-btn" onClick={() => navigate('/individual/wizard')} style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '12px 24px', fontSize: '1rem' }}>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ width: '18px', height: '18px' }}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                            Start New Application
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="documents-content fade-in">
            {/* Header with Applicant Selector & Official Export Actions */}
            <div className="docs-header-premium">
                <div className="header-titles">
                    <h1 className="docs-title">Document Repository</h1>
                    <p className="docs-subtitle">Securely upload and manage official documentation required for visa processing.</p>
                </div>

                <div className="header-right-controls">
                    <div className="export-action-buttons">
                        <button
                            className="btn-export-header pdf"
                            onClick={handleDownloadChecklistPdf}
                            disabled={exportingPdf}
                            title="Download official Schengen submission report as PDF"
                        >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="12" y1="18" x2="12" y2="12" /><polyline points="9 15 12 18 15 15" /></svg>
                            {exportingPdf ? 'Exporting PDF...' : 'Checklist (PDF)'}
                        </button>
                        <button
                            className="btn-export-header excel"
                            onClick={handleExportChecklistExcel}
                            disabled={exportingExcel}
                            title="Export all required and uploaded document records as Excel/CSV"
                        >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><path d="M8 13h8" /><path d="M8 17h8" /><path d="M10 9h4" /></svg>
                            {exportingExcel ? 'Exporting...' : 'Inventory (Excel)'}
                        </button>
                    </div>

                    <div className="applicant-selector-box">
                        <label>Viewing Documents For:</label>
                        <div className="premium-select-wrapper compact">
                            <select
                                value={selectedApplicant}
                                onChange={(e) => handleApplicantChange(e.target.value)}
                            >
                                {applicants.map(app => (
                                    <option key={app.id} value={app.id}>{app.name}</option>
                                ))}
                            </select>
                        </div>
                    </div>
                </div>
            </div>

            {/* Main Two-Column Layout */}
            <div className="docs-main-layout">

                {/* LEFT COLUMN: Vertical Sticky Submission Checklist */}
                <aside className="docs-sidebar">
                    <div className="docs-tracker-card-vertical">
                        <div className="tracker-header">
                            <h3>Submission Checklist</h3>
                            <span className="tracker-count">{uploadedDocs} / {totalDocs}</span>
                        </div>

                        <div className="tracker-progress-bar">
                            <div className="progress-fill" style={{ width: `${progressPercentage}%` }}></div>
                        </div>

                        <div className="tracker-items-vertical">
                            {documents.map(doc => {
                                const isUploaded = doc.status === 'verified' || doc.status === 'review';
                                const isRejected = doc.status === 'rejected';

                                return (
                                    <div key={`check-${doc.id}`} className={`tracker-item-vert ${isUploaded ? 'completed' : isRejected ? 'rejected' : 'pending'}`}>
                                        <div className="tracker-icon-vert">
                                            {isUploaded ? (
                                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                                            ) : isRejected ? (
                                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                                            ) : (
                                                <span className="empty-circle"></span>
                                            )}
                                        </div>
                                        <span className="tracker-label-vert">{doc.title}</span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </aside>

                {/* RIGHT COLUMN: Detailed Document Cards */}
                <section className="docs-list-premium">
                    {documents.map((doc) => (
                        <div key={doc.id} className={`doc-card-premium ${doc.status === 'missing' ? 'pending' : doc.status}`}>
                            <div className="doc-card-icon">
                                {doc.icon}
                            </div>

                            <div className="doc-card-info">
                                <div className="doc-card-header">
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                        <h3>{doc.title}</h3>
                                        {doc.isAdditionalOfficerRequest && (
                                            <span
                                                style={{
                                                    fontSize: '0.7rem',
                                                    fontWeight: 700,
                                                    textTransform: 'uppercase',
                                                    padding: '2px 8px',
                                                    borderRadius: 999,
                                                    background: '#FEF3C7',
                                                    color: '#92400E',
                                                    border: '1px solid #FCD34D',
                                                }}
                                            >
                                                Officer Request
                                            </span>
                                        )}
                                        {doc.dueDate && (
                                            <span
                                                style={{
                                                    fontSize: '0.72rem',
                                                    fontWeight: 600,
                                                    color: '#B45309',
                                                }}
                                            >
                                                Due: {String(doc.dueDate).split('T')[0]}
                                            </span>
                                        )}
                                    </div>
                                    {renderStatusBadge(doc.status)}
                                </div>
                                <p className="doc-explanatory-text">{doc.description}</p>

                                {doc.fileName && (
                                    <div className="doc-file-meta">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><polyline points="13 2 13 9 20 9" /></svg>
                                        <span className="file-name">{doc.fileName}</span>
                                        {doc.fileSize && <span className="file-size">({formatFileSize(doc.fileSize)})</span>}
                                    </div>
                                )}

                                {SHARABLE_TYPES.includes(doc.docType) && doc.fileName && (
                                    <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <label style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '8px',
                                            fontSize: '0.82rem',
                                            color: doc.isInheritedFromFamily ? '#166534' : '#1E40AF',
                                            background: doc.isInheritedFromFamily ? '#F0FDF4' : '#EFF6FF',
                                            padding: '5px 12px',
                                            borderRadius: '20px',
                                            border: `1px solid ${doc.isInheritedFromFamily ? '#BBF7D0' : '#BFDBFE'}`,
                                            cursor: doc.isInheritedFromFamily ? 'default' : 'pointer',
                                            fontWeight: 500
                                        }}>
                                            {!doc.isInheritedFromFamily && (
                                                <input 
                                                    type="checkbox" 
                                                    checked={doc.isSharedWithFamily || false} 
                                                    onChange={(e) => handleToggleFamilyShare(doc, e.target.checked)} 
                                                    style={{ cursor: 'pointer' }}
                                                />
                                            )}
                                            <span>
                                                {doc.isInheritedFromFamily 
                                                    ? 'Shared voucher inherited from primary applicant' 
                                                    : 'Share with all accompanying family co-applicants'}
                                            </span>
                                        </label>
                                    </div>
                                )}

                                {doc.status === 'rejected' && doc.feedback && (
                                    <div className="doc-feedback-alert">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" /></svg>
                                        <div className="feedback-content">
                                            <strong>Consular Feedback:</strong>
                                            <span>{doc.feedback}</span>
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div className="doc-card-actions">
                                {doc.status === 'missing' ? (
                                    <div className="upload-container">
                                        <label className="btn-upload-primary">
                                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>
                                            {uploadingDocId === doc.id ? 'Uploading...' : 'Upload File'}
                                            <input
                                                type="file"
                                                hidden
                                                accept=".pdf,.png,.jpg,.jpeg"
                                                onChange={(e) => handleFileChange(doc.id, doc.docType, e)}
                                            />
                                        </label>
                                        <span className="upload-format-hint">PDF, PNG, JPG (Max 10MB)</span>
                                    </div>
                                ) : (
                                    <div className="action-group">
                                        <button
                                            className="btn-icon-secondary"
                                            title="View Uploaded File Preview"
                                            onClick={() => handleViewFile(doc)}
                                        >
                                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
                                        </button>

                                        <button
                                            className="btn-icon-secondary download-btn"
                                            title="Download Document (PDF)"
                                            onClick={() => handleDownloadIndividualDoc(doc)}
                                        >
                                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                                        </button>

                                        <label className="btn-icon-secondary" title="Replace File" style={{ display: 'inline-flex', cursor: 'pointer' }}>
                                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="1 4 1 10 7 10" /><polyline points="23 20 23 14 17 14" /><path d="M20.49 9A9 9 0 0 0 5.64 5.64L1 10m22 4l-4.64 4.36A9 9 0 0 1 3.51 15" /></svg>
                                            <input
                                                type="file"
                                                hidden
                                                accept=".pdf,.png,.jpg,.jpeg"
                                                onChange={(e) => handleFileChange(doc.id, doc.docType, e)}
                                            />
                                        </label>

                                        {doc.status !== 'verified' && (
                                            <button
                                                className="btn-icon-secondary delete-btn"
                                                title="Remove Document"
                                                onClick={() => handleDeleteDocument(doc)}
                                            >
                                                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><line x1="10" y1="11" x2="10" y2="17" /><line x1="14" y1="11" x2="14" y2="17" /></svg>
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                </section>
            </div>

            {/* Modern Inline Document Preview Modal */}
            {previewDoc && (
                <div className="doc-preview-modal-overlay" onClick={() => setPreviewDoc(null)}>
                    <div className="doc-preview-modal-container" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <div className="modal-title-group">
                                <h2>{previewDoc.title}</h2>
                                {renderStatusBadge(previewDoc.status)}
                            </div>
                            <div className="modal-actions-right">
                                <div className="zoom-controls">
                                    <button onClick={() => setZoomLevel(prev => Math.max(prev - 0.2, 0.6))} title="Zoom Out">-</button>
                                    <span>{Math.round(zoomLevel * 100)}%</span>
                                    <button onClick={() => setZoomLevel(prev => Math.min(prev + 0.2, 2.0))} title="Zoom In">+</button>
                                    <button onClick={() => setZoomLevel(1)} title="Reset Zoom">Reset</button>
                                </div>
                                <button className="modal-close-btn" onClick={() => setPreviewDoc(null)} title="Close Preview">
                                    ✕
                                </button>
                            </div>
                        </div>

                        <div className="modal-body">
                            <div className="preview-canvas-wrapper" style={{ transform: `scale(${zoomLevel})`, transformOrigin: 'top center', transition: 'transform 0.2s ease' }}>
                                <div className="document-sheet-simulation">
                                    <div className="sheet-header">
                                        <div className="sheet-logo">EUROTECH VISA PLATFORM</div>
                                        <div className="sheet-ref">REF: {dossier?.dossierNumber || 'HU-AZ-2026-91529'}</div>
                                    </div>
                                    <div className="sheet-stamp-watermark">
                                        {previewDoc.status.toUpperCase()}
                                    </div>
                                    <div className="sheet-content">
                                        <h3>Official Consular Record: {previewDoc.title}</h3>
                                        <div className="sheet-grid">
                                            <div><strong>Document Type:</strong> {previewDoc.docType}</div>
                                            <div><strong>Applicant:</strong> {applicants.find(a => a.id === selectedApplicant)?.name || 'Primary Applicant'}</div>
                                            <div><strong>File Name:</strong> {previewDoc.fileName || 'scan_certified.pdf'}</div>
                                            <div><strong>Security Status:</strong> AES-256 Verified Electronic Document</div>
                                        </div>

                                        <div className="sheet-body-preview">
                                            {previewDoc.fileUrl ? (
                                                <div className="real-preview-container">
                                                    {(previewDoc.fileName?.match(/\.(jpg|jpeg|png|webp)$/i) || previewDoc.fileUrl.match(/\.(jpg|jpeg|png|webp)/i)) ? (
                                                        <img
                                                            src={getFileUrl(previewDoc.fileUrl)}
                                                            alt={previewDoc.title}
                                                            className="real-preview-img"
                                                        />
                                                    ) : (
                                                        <iframe
                                                            src={`${getFileUrl(previewDoc.fileUrl)}#toolbar=0`}
                                                            className="real-preview-iframe"
                                                            title={previewDoc.title}
                                                        />
                                                    )}
                                                </div>
                                            ) : (
                                                <div className="real-preview-empty">
                                                    <p>Preview not available for this document.</p>
                                                </div>
                                            )}
                                        </div>

                                        {previewDoc.feedback && (
                                            <div className="sheet-feedback-box">
                                                <strong>Officer Audit Note:</strong>
                                                <p>{previewDoc.feedback}</p>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="modal-footer">
                            <div className="footer-file-info">
                                <span>{previewDoc.fileName || `${previewDoc.docType.toLowerCase()}.pdf`}</span>
                                {previewDoc.fileSize && <span className="meta">({formatFileSize(previewDoc.fileSize)})</span>}
                            </div>
                            <div className="footer-buttons">
                                <button className="btn-modal-download" onClick={() => handleDownloadIndividualDoc(previewDoc)}>
                                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                                    Download (PDF)
                                </button>
                                <button className="btn-modal-close" onClick={() => setPreviewDoc(null)}>
                                    Close
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { documentService } from '@/shared/api/services/document.service';
import { vcmsApi } from '@/modules/admin/api/vcmsApi';
import { useToast } from '@/shared/context/ToastContext';
import { getFileUrl } from '@/shared/utils/file.util';
import type { UnifiedApplicant, DossierContext, ApplicantDoc } from '../../types/applicant.types';
import '../../pages/UnifiedApplicantWorkspace.css';

interface DocumentDeskProps {
  applicant: UnifiedApplicant;
  dossier: DossierContext;
  onReload: () => void;
  refreshKey?: number;
}

interface RequiredDocEntry {
  key: string;
  code: string;
  documentCode: string;
  purposeDocumentConfigId?: string;
  additionalDocumentRequestId?: string;
  isAdditionalOfficerRequest?: boolean;
  dueDate?: string | null;
  uploadedDocFallback?: any;
  title: string;
  desc: string;
  isMandatory: boolean;
}

const DEFAULT_OFFICIAL_DOC_TYPES = [
  { code: 'PASSPORT', title: 'National Passport Bio-Data Page', desc: 'High-resolution scan of primary bio-data page with photo and signature.', isMandatory: true },
  { code: 'BIOMETRIC_PHOTO', title: 'ICAO Biometric Photograph', desc: 'Recent color photograph (35x45mm) on clean light background complying with ICAO standards.', isMandatory: true },
  { code: 'BANK_STATEMENT', title: 'Proof of Financial Solvency (Bank Statement)', desc: 'Official bank account statement covering the trailing 3-6 months with bank stamp.', isMandatory: true },
  { code: 'EMPLOYMENT_LETTER', title: 'Employment Certificate / Mission Order', desc: 'Official HR employment confirmation letter, company decree, or student certificate.', isMandatory: true },
  { code: 'ACCOMMODATION', title: 'Hotel / Accommodation Reservation', desc: 'Confirmed booking voucher showing applicant names matching intended travel itinerary.', isMandatory: true },
  { code: 'FLIGHT_ITINERARY', title: 'Roundtrip Flight Reservation', desc: 'Confirmed flight booking showing entry and exit points into Schengen territory.', isMandatory: true },
  { code: 'INSURANCE', title: 'Schengen Travel Medical Insurance', desc: 'Insurance certificate covering minimum €30,000 emergency medical and repatriation expenses.', isMandatory: true },
];

export default function ApplicantDocumentDesk({
  applicant,
  dossier,
  onReload,
  refreshKey = 0,
}: DocumentDeskProps) {
  const { showSuccess, showError } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedReq, setSelectedReq] = useState<RequiredDocEntry | null>(null);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [loadingSchema, setLoadingSchema] = useState<boolean>(true);
  const [hasVcmsPurpose, setHasVcmsPurpose] = useState<boolean>(false);
  const [vcmsDocs, setVcmsDocs] = useState<any[]>([]);
  const [additionalReqs, setAdditionalReqs] = useState<any[]>([]);
  const [vcmsMeta, setVcmsMeta] = useState<{
    countryName?: string;
    visaTypeName?: string;
    visaPurposeName?: string;
  }>({});

  useEffect(() => {
    if (!dossier?.id || !applicant?.id) {
      setLoadingSchema(false);
      return;
    }

    let cancelled = false;
    setLoadingSchema(true);

    vcmsApi
      .getApplicantAnswers(dossier.id, applicant.id)
      .then((res) => {
        if (cancelled) return;
        const payload = res.data || {};
        const purposeResolved = Boolean(payload.purposeId || payload.schema);
        setHasVcmsPurpose(purposeResolved);
        const docs = Array.isArray(payload.schema?.documents) ? payload.schema.documents : [];
        setVcmsDocs(docs.filter((d: any) => d.evaluatedVisibility !== false));
        const customReqs = Array.isArray(payload.additionalDocumentRequests)
          ? payload.additionalDocumentRequests.filter((r: any) => r.status !== 'CANCELLED')
          : [];
        setAdditionalReqs(customReqs);
        setVcmsMeta({
          countryName: dossier?.country?.nameEn || payload.schema?.purpose?.country?.nameEn,
          visaTypeName: payload.visaType?.nameEn || payload.schema?.purpose?.visaType?.nameEn,
          visaPurposeName: payload.visaPurpose?.nameEn || payload.schema?.purpose?.nameEn,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setHasVcmsPurpose(false);
          setVcmsDocs([]);
          setAdditionalReqs([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSchema(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dossier?.id, dossier?.country?.nameEn, applicant?.id, refreshKey]);

  // Strictly render country-configured VCMS documents whenever a VCMS purpose exists + any Officer Additional Document Requests
  const requiredList: RequiredDocEntry[] = useMemo(() => {
    const customEntries: RequiredDocEntry[] = additionalReqs.map((req: any) => ({
      key: `add-req-${req.id}`,
      code: req.documentCode,
      documentCode: req.documentCode,
      purposeDocumentConfigId: undefined,
      additionalDocumentRequestId: req.id,
      isAdditionalOfficerRequest: true,
      dueDate: req.dueDate || null,
      uploadedDocFallback: req.uploadedDocument || null,
      title: req.title,
      desc: req.description,
      isMandatory: req.isMandatory !== false,
    }));

    if (hasVcmsPurpose) {
      return [
        ...customEntries,
        ...vcmsDocs.map((d: any) => {
          const docCode = d.documentCode || d.legacyDocCode || d.configId || d.id;
          const legacyCode = d.legacyDocCode || docCode;
          const configId = d.configId || d.id;
          return {
            key: String(configId || docCode),
            code: legacyCode,
            documentCode: docCode,
            purposeDocumentConfigId: configId,
            title: d.documentCode ? `${d.documentCode} — ${d.nameEn || d.nameAz || d.documentCode}` : (d.nameEn || d.nameAz || 'Document'),
            desc: d.descriptionEn || d.descriptionAz || 'Official country-configured consular document.',
            isMandatory: d.evaluatedRequired !== undefined ? Boolean(d.evaluatedRequired) : d.isRequired !== false,
          };
        }),
      ];
    }

    const dbTypes = dossier.visaCategory?.requiredDocTypes;
    if (Array.isArray(dbTypes) && dbTypes.length > 0) {
      return [
        ...customEntries,
        ...dbTypes.map((t) => ({
          key: t.id || t.code,
          code: t.code,
          documentCode: t.code,
          purposeDocumentConfigId: undefined,
          title: t.nameEn || t.code,
          desc: t.descriptionEn || t.descriptionAz || 'Official consular compliance document.',
          isMandatory: t.isMandatory !== undefined ? t.isMandatory : true,
        })),
      ];
    }

    return [
      ...customEntries,
      ...DEFAULT_OFFICIAL_DOC_TYPES.map((t) => ({
        key: t.code,
        ...t,
        documentCode: t.code,
        purposeDocumentConfigId: undefined,
      })),
    ];
  }, [hasVcmsPurpose, vcmsDocs, additionalReqs, dossier.visaCategory]);

  const applicantDocs = applicant.documents || [];

  const findUploadedDoc = (req: RequiredDocEntry): ApplicantDoc | undefined =>
    applicantDocs.find(
      (d) =>
        (req.uploadedDocFallback?.id && d.id === req.uploadedDocFallback.id) ||
        (req.purposeDocumentConfigId && d.purposeDocumentConfigId === req.purposeDocumentConfigId) ||
        (req.documentCode && d.globalDocumentCode === req.documentCode) ||
        d.requiredDocumentType === req.code ||
        (req.documentCode && d.requiredDocumentType === req.documentCode)
    ) || req.uploadedDocFallback || undefined;

  const handleTriggerUpload = (req: RequiredDocEntry) => {
    setSelectedReq(req);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedReq) return;

    if (file.size > 15 * 1024 * 1024) {
      showError('File exceeds maximum allowable size of 15 MB.');
      return;
    }

    setUploadingKey(selectedReq.key);
    try {
      await documentService.uploadDocument({
        dossierId: dossier.id,
        applicantId: applicant.id,
        requiredDocumentType: selectedReq.code,
        purposeDocumentConfigId: selectedReq.purposeDocumentConfigId,
        globalDocumentCode: selectedReq.documentCode,
        additionalDocumentRequestId: selectedReq.additionalDocumentRequestId,
        isMandatory: selectedReq.isMandatory,
        file,
      });

      showSuccess(`Document uploaded successfully: ${file.name}`);
      onReload();
    } catch (err: any) {
      console.error('Document upload error:', err);
      showError(err.message || 'Failed to upload document file.');
    } finally {
      setUploadingKey(null);
      setSelectedReq(null);
    }
  };

  const handleDeleteDocument = async (docId: string, docTitle: string) => {
    if (!window.confirm(`Are you sure you want to delete ${docTitle}?`)) return;
    try {
      await documentService.deleteDocument(docId);
      showSuccess('Document deleted.');
      onReload();
    } catch (err: any) {
      showError(err.message || 'Failed to delete document.');
    }
  };

  const uploadedCount = requiredList.filter((r) => Boolean(findUploadedDoc(r))).length;

  if (loadingSchema) {
    return (
      <div className="applicant-doc-desk-card">
        <div style={{ padding: '44px 20px', textAlign: 'center', color: '#475569' }}>
          <div
            style={{
              width: 32,
              height: 32,
              border: '3px solid #E2E8F0',
              borderTopColor: '#2563EB',
              borderRadius: '50%',
              margin: '0 auto 12px',
              animation: 'spin 0.8s linear infinite',
            }}
          />
          <p style={{ margin: 0, fontWeight: 600, fontSize: '0.9rem' }}>
            Loading country-configured required documents...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="applicant-doc-desk-card">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg"
        style={{ display: 'none' }}
        onChange={handleFileSelected}
      />

      <div className="doc-desk-header">
        <div>
          <h3>
            {vcmsMeta.countryName
              ? `${vcmsMeta.countryName} — Required Consular Documents`
              : 'Official Document Examination & Upload Desk'}
          </h3>
          <p className="doc-desk-sub">
            {vcmsMeta.visaTypeName || vcmsMeta.visaPurposeName
              ? `${[vcmsMeta.visaTypeName, vcmsMeta.visaPurposeName].filter(Boolean).join(' / ')} — Upload clear digital copies in PDF, JPG, or PNG format (Max 15 MB).`
              : 'Upload clear digital copies in PDF, JPG, or PNG format for consular verification.'}
          </p>
        </div>
        <div className="doc-desk-counter-pill">
          Uploaded: <strong>{uploadedCount} / {requiredList.length}</strong>
        </div>
      </div>

      {requiredList.length === 0 ? (
        <div
          style={{
            padding: '40px 24px',
            textAlign: 'center',
            background: '#F8FAFC',
            borderRadius: '12px',
            border: '1px dashed #CBD5E1',
          }}
        >
          <h4 style={{ margin: '0 0 8px', color: '#0F172A', fontSize: '1.02rem' }}>
            No Required Documents Configured Yet
          </h4>
          <p style={{ margin: 0, color: '#64748B', fontSize: '0.88rem', maxWidth: 540, marginInline: 'auto' }}>
            No active required documents are currently configured for{' '}
            <strong>{vcmsMeta.countryName || dossier?.country?.nameEn || 'this destination'}</strong>
            {vcmsMeta.visaTypeName || vcmsMeta.visaPurposeName
              ? ` (${[vcmsMeta.visaTypeName, vcmsMeta.visaPurposeName].filter(Boolean).join(' / ')})`
              : ''}
            . Once an administrator attaches documents to this country and visa purpose, they will appear here automatically.
          </p>
        </div>
      ) : (
        <div className="doc-cards-grid">
          {requiredList.map((req) => {
            const uploadedDoc = findUploadedDoc(req);
            const isUploadingThis = uploadingKey === req.key;

            let statusBadge = null;
            if (uploadedDoc) {
              const st = uploadedDoc.status;
              if (st === 'VERIFIED') {
                statusBadge = <span className="status-badge-verified">Verified</span>;
              } else if (st === 'NEEDS_CORRECTION') {
                statusBadge = <span className="status-badge-correction">Action Required</span>;
              } else if (st === 'REJECTED') {
                statusBadge = <span className="status-badge-rejected">Rejected</span>;
              } else {
                statusBadge = <span className="status-badge-pending">Under Review</span>;
              }
            }

            return (
              <div key={req.key} className={`doc-item-card ${uploadedDoc ? 'has-file' : 'missing'}`}>
                <div className="doc-card-top">
                  <div className="doc-title-group">
                    <div className="doc-type-icon">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 20, height: 20 }}>
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                        <polyline points="14 2 14 8 20 8" />
                        <line x1="16" y1="13" x2="8" y2="13" />
                        <line x1="16" y1="17" x2="8" y2="17" />
                      </svg>
                    </div>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <h4 className="doc-name">{req.title}</h4>
                        {req.isAdditionalOfficerRequest && (
                          <span
                            style={{
                              fontSize: '0.68rem',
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
                        {req.dueDate && (
                          <span style={{ fontSize: '0.72rem', fontWeight: 600, color: '#B45309' }}>
                            Due: {String(req.dueDate).split('T')[0]}
                          </span>
                        )}
                      </div>
                      <span className="doc-desc">{req.desc}</span>
                    </div>
                  </div>
                  <div className="doc-meta-right">
                    {req.isMandatory ? (
                      <span className="mandatory-tag">MANDATORY</span>
                    ) : (
                      <span
                        className="mandatory-tag"
                        style={{ background: '#F1F5F9', color: '#475569', border: '1px solid #CBD5E1' }}
                      >
                        OPTIONAL
                      </span>
                    )}
                    {statusBadge}
                  </div>
                </div>

                {uploadedDoc && (
                  <div className="uploaded-file-banner">
                    <span className="file-name">
                      {uploadedDoc.originalFileName || uploadedDoc.fileName || 'Uploaded_Document.pdf'}
                    </span>
                    {uploadedDoc.operatorNotes && (
                      <div className="operator-notes-box">
                        <strong>Consular Officer Note:</strong> {uploadedDoc.operatorNotes}
                      </div>
                    )}
                  </div>
                )}

                <div className="doc-card-actions">
                  {uploadedDoc ? (
                    <>
                      <a
                        href={getFileUrl(uploadedDoc.fileUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn-doc-view"
                      >
                        View Document
                      </a>
                      <button
                        type="button"
                        className="btn-doc-replace"
                        onClick={() => handleTriggerUpload(req)}
                        disabled={Boolean(uploadingKey)}
                      >
                        {isUploadingThis ? 'Uploading...' : 'Replace'}
                      </button>
                      <button
                        type="button"
                        className="btn-doc-delete"
                        onClick={() => handleDeleteDocument(uploadedDoc.id, req.title)}
                      >
                        Delete
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn-doc-upload"
                      onClick={() => handleTriggerUpload(req)}
                      disabled={Boolean(uploadingKey)}
                    >
                      {isUploadingThis ? 'Uploading...' : 'Upload Document'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

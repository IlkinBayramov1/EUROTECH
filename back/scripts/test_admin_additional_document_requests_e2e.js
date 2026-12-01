/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const prisma = require('../config/db');
const env = require('../config/env');

const API_BASE = process.env.API_BASE_URL || 'http://localhost:5000/api/v1';

let passed = 0;
let failed = 0;

function assert(cond, label, detail = '') {
  if (cond) {
    passed += 1;
    console.log(`[PASS] ${label}`);
  } else {
    failed += 1;
    console.error(`[FAIL] ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

function mintToken(user) {
  return jwt.sign(
    { userId: user.id, id: user.id, email: user.email, role: user.role },
    env.JWT_SECRET,
    { expiresIn: '2h' }
  );
}

async function apiJson(method, endpoint, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, ok: res.ok, json };
}

async function apiUploadPdf(endpoint, { token, fields = {}, fileName = 'test.pdf' }) {
  const pdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');
  const formData = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && v !== null) {
      formData.append(k, String(v));
    }
  }
  formData.append('file', new Blob([pdfBuffer], { type: 'application/pdf' }), fileName);

  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${endpoint}`, {
    method: 'POST',
    headers,
    body: formData,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, ok: res.ok, json };
}

async function run() {
  const stamp = Date.now().toString().slice(-6);
  const cleanup = {
    userIds: [],
    countryIds: [],
    dossierIds: [],
    uploadedFileUrls: [],
  };

  try {
    console.log('=== Admin Request Additional Documents (End-to-End Lifecycle) ===');

    // 1. Setup Country, Category, Client & Admin Users
    const country = await prisma.country.create({
      data: {
        code: `X${stamp.slice(-2)}`,
        nameAz: `AddDocTest ${stamp}`,
        nameEn: `AddDocTest ${stamp}`,
        nameRu: `AddDocTest ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(country.id);

    const visaCategory = await prisma.visaCategory.create({
      data: {
        countryId: country.id,
        code: `CAT_AD_${stamp}`,
        nameAz: 'Turizm',
        nameEn: 'Tourism',
        nameRu: 'Tourism',
        baseFee: 80,
      },
    });

    const clientUser = await prisma.user.create({
      data: {
        email: `adddoc_client_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Farid Mammadov',
        phone: '+994501234567',
        passportNumber: `F${stamp}`,
        role: 'INDIVIDUAL',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(clientUser.id);

    const adminUser = await prisma.user.create({
      data: {
        email: `adddoc_admin_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Officer Leyla',
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(adminUser.id);

    const clientToken = mintToken(clientUser);
    const adminToken = mintToken(adminUser);

    // 2. Create Dossier with 2 Applicants (Main + Spouse)
    const createRes = await apiJson('POST', '/dossiers', {
      token: clientToken,
      body: {
        portalType: 'INDIVIDUAL',
        countryId: country.id,
        visaCategoryId: visaCategory.id,
        primaryApplicant: {
          firstName: 'Farid',
          lastName: 'Mammadov',
          passportNumber: `F${stamp}`,
        },
      },
    });
    assert(createRes.status === 201 && createRes.json?.data?.dossier?.id, 'Dossier created with Main Applicant');
    const dossierId = createRes.json.data.dossier.id;
    cleanup.dossierIds.push(dossierId);
    const mainAppId = createRes.json.data.dossier.applicants[0].id;

    const addCoRes = await apiJson('POST', `/dossiers/${dossierId}/applicants`, {
      token: clientToken,
      body: {
        applicants: [
          {
            firstName: 'Nigar',
            lastName: 'Mammadova',
            passportNumber: `N${stamp}`,
            familyRole: 'SPOUSE',
          },
        ],
      },
    });
    assert(addCoRes.status === 200 && addCoRes.json?.data?.applicants?.length === 1, 'Added Spouse co-applicant');
    const spouseAppId = addCoRes.json.data.applicants[0].id;

    // 3. RBAC & Validation checks
    const clientForbiddenRes = await apiJson('POST', `/documents/dossier/${dossierId}/additional-requests`, {
      token: clientToken,
      body: {
        applicantId: spouseAppId,
        title: 'Unauthorized Request',
        description: 'Clients must not create officer document requests',
      },
    });
    assert(clientForbiddenRes.status === 403, 'Client receives 403 when attempting to create additional document request');

    const badTitleRes = await apiJson('POST', `/documents/dossier/${dossierId}/additional-requests`, {
      token: adminToken,
      body: {
        applicantId: spouseAppId,
        title: '   ',
        description: 'Some instructions',
      },
    });
    assert(badTitleRes.status === 400, 'Admin receives 400 for blank document title');

    const badAppRes = await apiJson('POST', `/documents/dossier/${dossierId}/additional-requests`, {
      token: adminToken,
      body: {
        applicantId: 'non-existent-applicant-id',
        title: 'Valid Title',
        description: 'Valid description',
      },
    });
    assert(badAppRes.status === 400, 'Admin receives 400 for applicantId outside dossier');

    // 4. Admin creates custom Additional Document Request for Spouse ONLY
    const customTitle = 'Notarized Marriage & Travel Consent';
    const customDescription = 'Please upload a notarized consent letter stamped within the last 30 days.';
    const createReqRes = await apiJson('POST', `/documents/dossier/${dossierId}/additional-requests`, {
      token: adminToken,
      body: {
        applicantIds: [spouseAppId],
        title: customTitle,
        description: customDescription,
        isMandatory: true,
        dueDate: '2026-12-30',
        sendNotification: true,
      },
    });
    assert(
      createReqRes.status === 201 && createReqRes.json?.data?.requests?.length === 1,
      'Admin created custom Additional Document Request for Spouse'
    );
    const reqObj = createReqRes.json.data.requests[0];
    assert(
      reqObj.status === 'REQUESTED' &&
        reqObj.title === customTitle &&
        reqObj.description === customDescription &&
        String(reqObj.documentCode || '').startsWith('EXTRA_') &&
        reqObj.isMandatory === true,
      'Created request has exact custom title, description, REQUESTED status, and EXTRA_ code'
    );

    // 5. Verify in-app Notification was created for client user
    const notifRows = await prisma.notification.findMany({
      where: { userId: clientUser.id, dossierId },
      orderBy: { createdAt: 'desc' },
    });
    assert(
      notifRows.length >= 1 &&
        notifRows[0].title.includes(customTitle) &&
        notifRows[0].message.includes('Nigar Mammadova'),
      'In-app Notification dispatched to dossier account owner with applicant name and custom title'
    );

    // 6. Verify Admin Dossier Detail + Portal VCMS endpoint + Client My Dossiers isolation
    const detailRes = await apiJson('GET', `/dossiers/${dossierId}`, { token: adminToken });
    const detail = detailRes.json?.data?.dossier;
    const [dMain, dSpouse] = detail.applicants;
    assert(
      detail.additionalDocumentRequests?.length === 1 &&
        dMain.additionalDocumentRequests?.length === 0 &&
        dSpouse.additionalDocumentRequests?.length === 1 &&
        dSpouse.additionalDocumentRequests[0].id === reqObj.id,
      'GET /dossiers/:id isolates additionalDocumentRequests strictly to Spouse (0 on Main Applicant)'
    );

    const spouseVcmsRes = await apiJson('GET', `/vcms/dossiers/${dossierId}/applicants/${spouseAppId}/answers`, {
      token: clientToken,
    });
    const mainVcmsRes = await apiJson('GET', `/vcms/dossiers/${dossierId}/applicants/${mainAppId}/answers`, {
      token: clientToken,
    });
    assert(
      spouseVcmsRes.ok &&
        spouseVcmsRes.json?.data?.additionalDocumentRequests?.length === 1 &&
        spouseVcmsRes.json.data.additionalDocumentRequests[0].title === customTitle &&
        mainVcmsRes.json?.data?.additionalDocumentRequests?.length === 0,
      'VCMS applicant answers endpoint exposes custom request ONLY to Spouse across all portals'
    );

    const myDossiersRes = await apiJson('GET', '/dossiers/my-dossiers', { token: clientToken });
    const myDossier = (myDossiersRes.json?.data?.dossiers || []).find((d) => d.id === dossierId);
    assert(
      myDossier?.additionalDocumentRequests?.length === 1 &&
        myDossier.additionalDocumentRequests[0].id === reqObj.id,
      'GET /dossiers/my-dossiers returns active additionalDocumentRequests for Client Dashboard & Repository'
    );

    // 7. Applicant uploads PDF fulfilling the custom Additional Document Request
    const uploadRes = await apiUploadPdf('/documents/upload', {
      token: clientToken,
      fileName: `nigar_notarized_consent_${stamp}.pdf`,
      fields: {
        dossierId,
        applicantId: spouseAppId,
        requiredDocumentType: reqObj.documentCode,
        globalDocumentCode: reqObj.documentCode,
        additionalDocumentRequestId: reqObj.id,
        isMandatory: 'true',
      },
    });
    assert(
      uploadRes.status === 201 && uploadRes.json?.data?.document?.id,
      'Applicant uploaded PDF for custom Additional Document Request'
    );
    const uploadedDoc = uploadRes.json.data.document;
    if (uploadedDoc.fileUrl) cleanup.uploadedFileUrls.push(uploadedDoc.fileUrl);
    assert(
      uploadedDoc.additionalDocumentRequest?.status === 'UPLOADED' &&
        uploadedDoc.additionalDocumentRequest?.uploadedDocumentId === uploadedDoc.id,
      'Upload automatically transitioned AdditionalDocumentRequest from REQUESTED to UPLOADED'
    );

    // Verify Admin Detail reflects uploaded file + custom title on document card
    const afterUploadDetailRes = await apiJson('GET', `/dossiers/${dossierId}`, { token: adminToken });
    const afterUploadSpouse = afterUploadDetailRes.json.data.dossier.applicants[1];
    assert(
      afterUploadSpouse.additionalDocumentRequests[0].status === 'UPLOADED' &&
        afterUploadSpouse.additionalDocumentRequests[0].uploadedDocument?.id === uploadedDoc.id &&
        afterUploadSpouse.documents.some(
          (d) => d.id === uploadedDoc.id && d.additionalDocumentRequest?.title === customTitle
        ),
      'Admin detail groups uploaded file under Spouse with custom officer title attached'
    );

    // 8. Admin marks document NEEDS_CORRECTION -> request syncs to NEEDS_CORRECTION
    const corrReviewRes = await apiJson('PATCH', `/documents/${uploadedDoc.id}/review`, {
      token: adminToken,
      body: {
        status: 'NEEDS_CORRECTION',
        operatorNotes: 'Notary stamp is partially cut off on page 1',
      },
    });
    assert(corrReviewRes.ok, 'Admin reviewed uploaded file as NEEDS_CORRECTION');

    const reqAfterCorr = await prisma.additionalDocumentRequest.findUnique({ where: { id: reqObj.id } });
    assert(
      reqAfterCorr.status === 'NEEDS_CORRECTION' &&
        reqAfterCorr.adminNotes === 'Notary stamp is partially cut off on page 1',
      'AdditionalDocumentRequest synced automatically to NEEDS_CORRECTION with adminNotes'
    );

    // 9. Applicant replaces file -> syncs back to UPLOADED, then Admin VERIFIES -> VERIFIED
    const reuploadRes = await apiUploadPdf('/documents/upload', {
      token: clientToken,
      fileName: `nigar_notarized_consent_v2_${stamp}.pdf`,
      fields: {
        dossierId,
        applicantId: spouseAppId,
        requiredDocumentType: reqObj.documentCode,
        additionalDocumentRequestId: reqObj.id,
      },
    });
    if (reuploadRes.json?.data?.document?.fileUrl) {
      cleanup.uploadedFileUrls.push(reuploadRes.json.data.document.fileUrl);
    }
    const reqAfterReupload = await prisma.additionalDocumentRequest.findUnique({ where: { id: reqObj.id } });
    assert(
      reuploadRes.status === 201 && reqAfterReupload.status === 'UPLOADED',
      'Replacement upload synced AdditionalDocumentRequest back to UPLOADED'
    );

    const verifyRes = await apiJson('PATCH', `/documents/${uploadedDoc.id}/review`, {
      token: adminToken,
      body: { status: 'VERIFIED', operatorNotes: 'Notary seal verified' },
    });
    const reqAfterVerify = await prisma.additionalDocumentRequest.findUnique({ where: { id: reqObj.id } });
    assert(
      verifyRes.ok && reqAfterVerify.status === 'VERIFIED',
      'Admin verification synced AdditionalDocumentRequest automatically to VERIFIED'
    );

    // 10. Guard: cannot hard-delete request that already has an uploaded document
    const blockedDeleteRes = await apiJson('DELETE', `/documents/additional-requests/${reqObj.id}`, {
      token: adminToken,
    });
    assert(
      blockedDeleteRes.status === 400,
      'Hard delete blocked (400) when request already has an uploaded document'
    );

    // 11. Edit, Resend Reminder & Delete on a second unfulfilled request (Main Applicant)
    const secondReqRes = await apiJson('POST', `/documents/dossier/${dossierId}/additional-requests`, {
      token: adminToken,
      body: {
        applicantId: mainAppId,
        title: 'Previous Visa Scans',
        description: 'Upload scans of previous Schengen visas from last 3 years.',
        isMandatory: false,
        sendNotification: false,
      },
    });
    assert(secondReqRes.status === 201, 'Created second optional additional request for Main Applicant');
    const secondReqId = secondReqRes.json.data.requests[0].id;

    const editRes = await apiJson('PATCH', `/documents/additional-requests/${secondReqId}`, {
      token: adminToken,
      body: {
        title: 'Previous Schengen Visa Copies (3 Years)',
        description: 'Clear color scans of all Schengen visa stickers from the past 3 years.',
        isMandatory: true,
      },
    });
    assert(
      editRes.ok &&
        editRes.json?.data?.request?.title === 'Previous Schengen Visa Copies (3 Years)' &&
        editRes.json?.data?.request?.isMandatory === true,
      'Admin edited additional document request title, description, and mandatory flag'
    );

    const resendRes = await apiJson('POST', `/documents/additional-requests/${secondReqId}/resend`, {
      token: adminToken,
    });
    assert(
      resendRes.ok && Boolean(resendRes.json?.data?.request?.notifiedAt),
      'Admin resent reminder notification and updated notifiedAt'
    );

    const deleteSecondRes = await apiJson('DELETE', `/documents/additional-requests/${secondReqId}`, {
      token: adminToken,
    });
    assert(deleteSecondRes.ok, 'Admin deleted unfulfilled additional document request cleanly');
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  } finally {
    console.log('Cleaning up synthetic test data...');
    const uploadDir = path.resolve(__dirname, '..', env.UPLOAD_DIR || 'uploads');
    for (const url of cleanup.uploadedFileUrls) {
      const fPath = path.join(uploadDir, path.basename(url));
      if (fs.existsSync(fPath)) {
        try {
          fs.unlinkSync(fPath);
        } catch (_) {}
      }
    }
    for (const dId of cleanup.dossierIds) {
      await prisma.dossier.delete({ where: { id: dId } }).catch(() => {});
    }
    for (const cId of cleanup.countryIds) {
      await prisma.country.delete({ where: { id: cId } }).catch(() => {});
    }
    for (const uId of cleanup.userIds) {
      await prisma.user.delete({ where: { id: uId } }).catch(() => {});
    }
    await prisma.$disconnect();

    console.log(`\nSUMMARY: ${passed} passed, ${failed} failed.`);
    if (failed > 0) process.exit(1);
  }
}

run();

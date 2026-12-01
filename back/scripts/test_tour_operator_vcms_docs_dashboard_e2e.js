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

async function run() {
  const stamp = Date.now().toString().slice(-6);
  const cleanup = {
    userIds: [],
    countryIds: [],
    globalQuestionIds: [],
    globalDocumentIds: [],
    groupBatchIds: [],
    dossierIds: [],
    uploadedFiles: [],
  };

  try {
    console.log('=== Tour Operator Portal: VCMS Questions, Required Docs & Company-Scoped Dashboard E2E ===');

    // ------------------------------------------------------------------
    // 1. Setup Custom VCMS Destination Country (Gamma) with 2 Questions & 2 Docs
    // ------------------------------------------------------------------
    const countryGamma = await prisma.country.create({
      data: {
        code: `G${stamp.slice(-2)}`,
        nameAz: `Gamma Test ${stamp}`,
        nameEn: `Gamma Test ${stamp}`,
        nameRu: `Gamma Test ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(countryGamma.id);

    const countryDelta = await prisma.country.create({
      data: {
        code: `D${stamp.slice(-2)}`,
        nameAz: `Delta Test ${stamp}`,
        nameEn: `Delta Test ${stamp}`,
        nameRu: `Delta Test ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(countryDelta.id);

    const vtGamma = await prisma.visaType.create({
      data: {
        countryId: countryGamma.id,
        code: `GAMMA_SHORT_${stamp}`,
        nameEn: 'Gamma Short Stay',
        nameAz: 'Gamma Qisa Muddet',
        stayCategory: 'SHORT',
        defaultFeeEur: 80,
        status: 'ACTIVE',
      },
    });

    // Also create an INACTIVE purpose with displayOrder 0 to verify ACTIVE-only fallback skips it
    await prisma.visaPurpose.create({
      data: {
        visaTypeId: vtGamma.id,
        code: `GAMMA_INACTIVE_${stamp}`,
        nameEn: 'Inactive Legacy Purpose',
        nameAz: 'Deaktiv Meqsed',
        displayOrder: 0,
        status: 'INACTIVE',
      },
    });

    const purposeGamma = await prisma.visaPurpose.create({
      data: {
        visaTypeId: vtGamma.id,
        code: `GAMMA_TOUR_${stamp}`,
        nameEn: 'Gamma Tourism',
        nameAz: 'Gamma Turizm',
        displayOrder: 1,
        status: 'ACTIVE',
      },
    });

    const visaCategoryGamma = await prisma.visaCategory.create({
      data: {
        countryId: countryGamma.id,
        code: `CAT_G_${stamp}`,
        nameAz: 'Gamma Turizm',
        nameEn: 'Gamma Tourism',
        nameRu: 'Gamma Tourism',
        baseFee: 80,
      },
    });

    const vtDelta = await prisma.visaType.create({
      data: {
        countryId: countryDelta.id,
        code: `DELTA_SHORT_${stamp}`,
        nameEn: 'Delta Short Stay',
        nameAz: 'Delta Qisa Muddet',
        stayCategory: 'SHORT',
        defaultFeeEur: 90,
        status: 'ACTIVE',
      },
    });

    const purposeDelta = await prisma.visaPurpose.create({
      data: {
        visaTypeId: vtDelta.id,
        code: `DELTA_TOUR_${stamp}`,
        nameEn: 'Delta Tourism',
        nameAz: 'Delta Turizm',
        displayOrder: 1,
        status: 'ACTIVE',
      },
    });

    const visaCategoryDelta = await prisma.visaCategory.create({
      data: {
        countryId: countryDelta.id,
        code: `CAT_D_${stamp}`,
        nameAz: 'Delta Turizm',
        nameEn: 'Delta Tourism',
        nameRu: 'Delta Tourism',
        baseFee: 90,
      },
    });

    // VCMS Categories & 2 Custom Questions for Gamma
    const qCat1 = await prisma.questionCategory.create({
      data: {
        visaPurposeId: purposeGamma.id,
        code: `CAT_PERS_${stamp}`,
        nameEn: 'Traveler Identity',
        nameAz: 'Seyahetci Kimliyi',
        displayOrder: 1,
        isActive: true,
      },
    });

    const gqSurname = await prisma.globalQuestion.create({
      data: {
        questionCode: `Q_GAMMA_SURNAME_${stamp}`,
        titleEn: 'Official Surname (Gamma Custom)',
        titleAz: 'Resmi Soyad (Gamma Xususi)',
        officialTextEn: 'Official Surname (Gamma Custom)',
        officialTextAz: 'Resmi Soyad (Gamma Xususi)',
        answerType: 'TEXT',
        schengenPdfFieldKey: 'lastName',
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gqSurname.id);

    const optLeisureCode = `LEISURE_${stamp}`;
    const optStudentCode = `STUDENT_${stamp}`;

    const gqRole = await prisma.globalQuestion.create({
      data: {
        questionCode: `Q_GAMMA_ROLE_${stamp}`,
        titleEn: 'Traveler Occupation Status (Gamma Custom)',
        titleAz: 'Mesguliyyet Statusu (Gamma Xususi)',
        officialTextEn: 'Traveler Occupation Status (Gamma Custom)',
        officialTextAz: 'Mesguliyyet Statusu (Gamma Xususi)',
        answerType: 'SINGLE_SELECT',
        status: 'ACTIVE',
        options: {
          create: [
            { optionCode: optLeisureCode, labelEn: 'Employed Tourist', labelAz: 'Isleyen Turist', displayOrder: 1 },
            { optionCode: optStudentCode, labelEn: 'University Student', labelAz: 'Universitet Telebesi', displayOrder: 2 },
          ],
        },
      },
    });
    cleanup.globalQuestionIds.push(gqRole.id);

    const pqSurname = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeGamma.id,
        globalQuestionId: gqSurname.id,
        categoryId: qCat1.id,
        isRequired: true,
        isActive: true,
        officialFormOrder: 1,
      },
    });

    const pqRole = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeGamma.id,
        globalQuestionId: gqRole.id,
        categoryId: qCat1.id,
        isRequired: true,
        isActive: true,
        officialFormOrder: 2,
      },
    });

    // VCMS Document Category + 2 Custom Documents (1 mandatory, 1 conditional on Q_GAMMA_ROLE === 'STUDENT')
    let docCat = await prisma.documentCategory.findFirst();
    if (!docCat) {
      docCat = await prisma.documentCategory.create({
        data: { code: 'CUSTOM_TEST', nameEn: 'Custom Docs', nameAz: 'Xususi Senedler', displayOrder: 1 },
      });
    }

    const gdInvite = await prisma.globalDocument.create({
      data: {
        documentCode: `DOC_GAMMA_INVITE_${stamp}`,
        nameEn: 'Gamma Official Tour Voucher',
        nameAz: 'Gamma Resmi Tur Vauceri',
        descriptionEn: 'Country-specific official Gamma tour operator voucher.',
        descriptionAz: 'Olke-spesifik resmi Gamma tur vauceri.',
        documentCategoryId: docCat.id,
        status: 'ACTIVE',
      },
    });
    cleanup.globalDocumentIds.push(gdInvite.id);

    const gdStudent = await prisma.globalDocument.create({
      data: {
        documentCode: `DOC_GAMMA_STUDENT_${stamp}`,
        nameEn: 'Gamma University Enrollment Letter',
        nameAz: 'Gamma Universitet Arayisi',
        descriptionEn: 'Required only when traveler selects University Student.',
        descriptionAz: 'Yalniz telebe statusu secildikde teleb olunur.',
        documentCategoryId: docCat.id,
        status: 'ACTIVE',
      },
    });
    cleanup.globalDocumentIds.push(gdStudent.id);

    const pdInvite = await prisma.purposeDocumentConfig.create({
      data: {
        visaPurposeId: purposeGamma.id,
        globalDocumentId: gdInvite.id,
        isRequired: true,
        isActive: true,
        displayOrder: 1,
      },
    });

    const pdStudent = await prisma.purposeDocumentConfig.create({
      data: {
        visaPurposeId: purposeGamma.id,
        globalDocumentId: gdStudent.id,
        isRequired: false,
        isActive: true,
        displayOrder: 2,
        conditions: {
          create: [
            {
              groupOperator: 'AND',
              action: 'SHOW_AND_REQUIRE',
              triggerQuestionCode: gqRole.questionCode,
              comparator: 'EQUALS',
              triggerValue: optStudentCode,
            },
          ],
        },
      },
    });

    // ------------------------------------------------------------------
    // 2. Create 2 Isolated Tour Agencies (Agency A & Agency B) + Individual C
    // ------------------------------------------------------------------
    const agencyA = await prisma.user.create({
      data: {
        email: `agent_a_e2e_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy',
        fullName: 'Aysel Karimova',
        companyName: `Alpha Voyages ${stamp}`,
        role: 'AGENT_TUR_OPERATOR',
        agentTier: 'SILVER',
        accountStatus: 'ACTIVE',
        isVerified: true,
      },
    });
    cleanup.userIds.push(agencyA.id);

    const agencyB = await prisma.user.create({
      data: {
        email: `agent_b_e2e_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy',
        fullName: 'Murad Hasanov',
        companyName: `Beta Holidays ${stamp}`,
        role: 'AGENT_TUR_OPERATOR',
        agentTier: 'GOLD',
        accountStatus: 'ACTIVE',
        isVerified: true,
      },
    });
    cleanup.userIds.push(agencyB.id);

    const individualC = await prisma.user.create({
      data: {
        email: `ind_c_e2e_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy',
        fullName: 'Orxan Individual',
        role: 'INDIVIDUAL',
        accountStatus: 'ACTIVE',
        isVerified: true,
      },
    });
    cleanup.userIds.push(individualC.id);

    const tokenA = mintToken(agencyA);
    const tokenB = mintToken(agencyB);
    const tokenC = mintToken(individualC);

    // ------------------------------------------------------------------
    // 3. Agency A Creates Group for Gamma (DRAFT first, unpaid)
    // ------------------------------------------------------------------
    const createGroupARes = await apiJson('POST', '/agent/groups', {
      token: tokenA,
      body: {
        name: `Gamma Autumn Delegation ${stamp}`,
        destination: countryGamma.nameEn,
        countryId: countryGamma.id,
        visaTypeId: vtGamma.id,
        visaPurposeId: purposeGamma.id,
        travelDate: '2027-05-15',
        duration: 'short',
        projectReason: 'Tourism',
        package: 'standard',
        paymentMethod: 'BANK_TRANSFER',
        applicants: [
          {
            firstName: 'Nigar',
            lastName: 'InitialSurname',
            passportNumber: `C${stamp}01`,
            dob: '1995-04-12',
          },
        ],
      },
    });
    assert(createGroupARes.status === 201, 'Agency A creates tour group for custom VCMS country Gamma', JSON.stringify(createGroupARes.json));
    const groupA = createGroupARes.json?.data?.group;
    const dossierA = groupA?.dossiers?.[0];
    const applicantA = dossierA?.applicants?.[0];
    if (groupA?.id) cleanup.groupBatchIds.push(groupA.id);
    if (dossierA?.id) cleanup.dossierIds.push(dossierA.id);

    assert(dossierA?.countryId === countryGamma.id, 'Group A dossier stores exact countryId');
    assert(dossierA?.visaPurposeId === purposeGamma.id, 'Group A dossier stores exact visaPurposeId');

    // Verify GET /agent/groups returns real country VCMS doc & question counts
    const groupsListARes = await apiJson('GET', '/agent/groups', { token: tokenA });
    const listedGroupA = (groupsListARes.json?.data?.groups || []).find((g) => g.id === groupA.id);
    assert(Boolean(listedGroupA), 'GET /agent/groups includes newly created Group A');
    assert(
      listedGroupA?.vcmsPurposeId === purposeGamma.id &&
        listedGroupA?.vcmsRequiredDocsCount === 2 &&
        listedGroupA?.vcmsTotalQuestionsCount === 2,
      'GET /agent/groups attaches accurate country VCMS question & document counts (not hardcoded 5)',
      JSON.stringify({
        vcmsPurposeId: listedGroupA?.vcmsPurposeId,
        docs: listedGroupA?.vcmsRequiredDocsCount,
        qs: listedGroupA?.vcmsTotalQuestionsCount,
      })
    );

    // ------------------------------------------------------------------
    // 4. Verify Application Form VCMS Endpoint Returns ONLY Gamma Questions & Docs
    // ------------------------------------------------------------------
    const vcmsFormRes = await apiJson(
      'GET',
      `/vcms/dossiers/${dossierA.id}/applicants/${applicantA.id}/answers`,
      { token: tokenA }
    );
    const vcmsSchema = vcmsFormRes.json?.data?.schema;
    const returnedQCodes = (vcmsSchema?.questions || []).map((q) => q.questionCode);
    const returnedDocCodes = (vcmsSchema?.documents || []).map((d) => d.documentCode);
    const studentDocBefore = (vcmsSchema?.documents || []).find((d) => d.documentCode === gdStudent.documentCode);

    assert(
      returnedQCodes.length === 2 &&
        returnedQCodes.includes(gqSurname.questionCode) &&
        returnedQCodes.includes(gqRole.questionCode),
      'Application Form VCMS endpoint returns ONLY Gamma custom questions (0 hardcoded questions)',
      JSON.stringify(returnedQCodes)
    );
    assert(
      returnedDocCodes.length === 2 &&
        returnedDocCodes.includes(gdInvite.documentCode) &&
        returnedDocCodes.includes(gdStudent.documentCode),
      'Required Documents VCMS endpoint returns ONLY Gamma custom documents (0 hardcoded static docs)',
      JSON.stringify(returnedDocCodes)
    );
    assert(
      studentDocBefore?.evaluatedVisibility === false,
      'Conditional Gamma student document is hidden before traveler answers STUDENT',
      JSON.stringify(studentDocBefore)
    );

    // ------------------------------------------------------------------
    // 5. Verify Public Self-Link GET, POST (VCMS-only sync without overwriting formDataJson), & Upload
    // ------------------------------------------------------------------
    const selfGetRes = await apiJson('GET', `/agent/self-fill/${groupA.id}/${applicantA.id}`);
    assert(selfGetRes.status === 200, 'Public Self-Link GET works without agent login');
    const selfVcms = selfGetRes.json?.data?.vcms;
    assert(
      selfVcms?.purposeId === purposeGamma.id &&
        (selfVcms?.schema?.questions || []).length === 2 &&
        (selfVcms?.schema?.documents || []).length === 2,
      'Self-Link GET returns exact Gamma country VCMS questions and documents'
    );
    assert(
      selfGetRes.json?.data?.group?.dossierId === dossierA.id &&
        selfGetRes.json?.data?.group?.countryId === countryGamma.id,
      'Self-Link GET returns enriched group dossierId and countryId'
    );

    // Submit ONLY VCMS answers via Self-Link (no legacy firstName/lastName fields)
    const selfPostRes = await apiJson('POST', `/agent/self-fill/${groupA.id}/${applicantA.id}`, {
      body: {
        vcmsAnswers: [
          {
            purposeQuestionConfigId: pqSurname.id,
            questionCode: gqSurname.questionCode,
            valueText: 'AliyevaCustom',
          },
          {
            purposeQuestionConfigId: pqRole.id,
            questionCode: gqRole.questionCode,
            selectedOptionCodes: [optStudentCode],
          },
        ],
      },
    });
    assert(selfPostRes.status === 200, 'Public Self-Link POST succeeds with VCMS-only payload', JSON.stringify(selfPostRes.json));

    const refreshedAppA = await prisma.applicant.findUnique({ where: { id: applicantA.id } });
    assert(
      refreshedAppA?.lastName === 'AliyevaCustom',
      'Self-Link VCMS submit syncs schengenPdfFieldKey=lastName to Applicant.lastName column',
      `got ${refreshedAppA?.lastName}`
    );
    assert(
      refreshedAppA?.formDataJson?.lastName === 'AliyevaCustom' && Boolean(refreshedAppA?.formDataJson?.selfFilledAt),
      'Self-Link submit preserves VCMS-synced formDataJson AND sets selfFilledAt without overwriting',
      JSON.stringify(refreshedAppA?.formDataJson)
    );

    // Confirm conditional Student document is NOW visible & required after Q_GAMMA_ROLE = STUDENT
    const vcmsAfterAnswer = await apiJson(
      'GET',
      `/vcms/dossiers/${dossierA.id}/applicants/${applicantA.id}/answers`,
      { token: tokenA }
    );
    const studentDocAfter = (vcmsAfterAnswer.json?.data?.schema?.documents || []).find(
      (d) => d.documentCode === gdStudent.documentCode
    );
    assert(
      studentDocAfter?.evaluatedVisibility === true && studentDocAfter?.evaluatedRequired === true,
      'Conditional Gamma student document becomes visible & mandatory after Self-Link answer = STUDENT',
      JSON.stringify(studentDocAfter)
    );

    // Upload custom VCMS document via Public Self-Link multipart endpoint (with valid PNG magic bytes)
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
      0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
      0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
      0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
      0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
      0x44, 0xae, 0x42, 0x60, 0x82,
    ]);

    const fd1 = new FormData();
    fd1.append('file', new Blob([pngBytes], { type: 'image/png' }), 'gamma_voucher.png');
    fd1.append('requiredDocumentType', gdInvite.documentCode);
    fd1.append('globalDocumentCode', gdInvite.documentCode);
    fd1.append('purposeDocumentConfigId', pdInvite.id);

    const upload1Res = await fetch(`${API_BASE}/agent/self-fill/${groupA.id}/${applicantA.id}/upload`, {
      method: 'POST',
      body: fd1,
    });
    const upload1Json = await upload1Res.json();
    const doc1 = upload1Json?.data?.document;
    if (doc1?.fileUrl) cleanup.uploadedFiles.push(path.join(__dirname, '..', doc1.fileUrl.replace(/^\/+/, '')));

    assert(
      upload1Res.status === 201 &&
        doc1?.purposeDocumentConfigId === pdInvite.id &&
        doc1?.globalDocumentCode === gdInvite.documentCode,
      'Self-Link document upload stores purposeDocumentConfigId & globalDocumentCode',
      JSON.stringify(upload1Json)
    );

    // Re-upload same VCMS document and confirm it updates in place without duplicating
    const fd2 = new FormData();
    fd2.append('file', new Blob([pngBytes], { type: 'image/png' }), 'gamma_voucher_v2.png');
    fd2.append('requiredDocumentType', gdInvite.documentCode);
    fd2.append('globalDocumentCode', gdInvite.documentCode);
    fd2.append('purposeDocumentConfigId', pdInvite.id);
    const upload2Res = await fetch(`${API_BASE}/agent/self-fill/${groupA.id}/${applicantA.id}/upload`, {
      method: 'POST',
      body: fd2,
    });
    const upload2Json = await upload2Res.json();
    const doc2 = upload2Json?.data?.document;
    if (doc2?.fileUrl) cleanup.uploadedFiles.push(path.join(__dirname, '..', doc2.fileUrl.replace(/^\/+/, '')));

    const appDocsCount = await prisma.applicantDocument.count({ where: { applicantId: applicantA.id } });
    assert(
      appDocsCount === 1 && doc2?.originalFileName === 'gamma_voucher_v2.png',
      'Re-uploading same VCMS purposeDocumentConfigId replaces existing document without duplication',
      `count=${appDocsCount}`
    );

    // Check GET /agent/groups reflects uploadedVcmsDocsCount = 1
    const groupsAfterUpload = await apiJson('GET', '/agent/groups', { token: tokenA });
    const appAfterUpload = (groupsAfterUpload.json?.data?.groups || [])
      .find((g) => g.id === groupA.id)
      ?.applicants?.find((a) => a.id === applicantA.id);
    assert(
      appAfterUpload?.uploadedVcmsDocsCount === 1 && appAfterUpload?.vcmsRequiredDocsCount === 2,
      'GET /agent/groups updates applicant uploadedVcmsDocsCount to 1/2 accurately',
      JSON.stringify({
        uploaded: appAfterUpload?.uploadedVcmsDocsCount,
        required: appAfterUpload?.vcmsRequiredDocsCount,
      })
    );

    // ------------------------------------------------------------------
    // 6. Verify Legacy Group Dossier (visaPurposeId = null) Auto-Resolves ACTIVE Purpose
    // ------------------------------------------------------------------
    const legacyGroup = await prisma.groupBatch.create({
      data: {
        code: `GRP-LEG-${stamp}`,
        portalType: 'GROUP_AGENT',
        userId: agencyA.id,
        name: `Legacy Gamma Group ${stamp}`,
        destination: countryGamma.nameEn,
        duration: 'short',
        projectReason: 'Tourism',
        packageTier: 'standard',
        status: 'DRAFT',
      },
    });
    cleanup.groupBatchIds.push(legacyGroup.id);

    const legacyDossier = await prisma.dossier.create({
      data: {
        dossierNumber: `LEG-${stamp}`,
        portalType: 'GROUP_AGENT',
        userId: agencyA.id,
        groupBatchId: legacyGroup.id,
        countryId: countryGamma.id,
        visaCategoryId: visaCategoryGamma.id,
        visaTypeId: null,
        visaPurposeId: null,
        status: 'RECEIVED',
        paymentStatus: 'PENDING',
        totalAmount: 145,
      },
    });
    cleanup.dossierIds.push(legacyDossier.id);

    const legacyApplicant = await prisma.applicant.create({
      data: {
        dossierId: legacyDossier.id,
        firstName: 'Legacy',
        lastName: 'Traveler',
        passportNumber: `L${stamp}01`,
      },
    });

    const legacyVcmsRes = await apiJson(
      'GET',
      `/vcms/dossiers/${legacyDossier.id}/applicants/${legacyApplicant.id}/answers`,
      { token: tokenA }
    );
    assert(
      legacyVcmsRes.json?.data?.purposeId === purposeGamma.id &&
        (legacyVcmsRes.json?.data?.schema?.questions || []).length === 2,
      'Legacy null-purpose group dossier resolves ACTIVE country VCMS purpose (skips ARCHIVED)',
      JSON.stringify({
        resolvedPurposeId: legacyVcmsRes.json?.data?.purposeId,
        expected: purposeGamma.id,
      })
    );

    // ------------------------------------------------------------------
    // 7. Tour Agent Executive Dashboard Analytics & Multi-Tenant Company Isolation
    // ------------------------------------------------------------------
    // Top-up Agency A wallet (+€2000 — must NOT be counted as Visa Spend!) & pay Group A
    const topupARes = await apiJson('POST', '/agent/wallet/topup', {
      token: tokenA,
      body: { amount: 2000, currency: 'EUR', method: 'CARD', reference: `TOPUP-A-${stamp}` },
    });
    assert(topupARes.status === 201, 'Agency A wallet top-up succeeds');

    const payARes = await apiJson('POST', `/agent/groups/${groupA.id}/pay-wallet`, {
      token: tokenA,
      body: {},
    });
    assert(payARes.status === 200, 'Agency A settles Group A from Agency Wallet', JSON.stringify(payARes.json));

    // Fund Agency B (+€5000) and create + pay a 3-pax VIP group to Country Delta
    await apiJson('POST', '/agent/wallet/topup', {
      token: tokenB,
      body: { amount: 5000, currency: 'EUR', method: 'CARD', reference: `TOPUP-B-${stamp}` },
    });
    const createGroupBRes = await apiJson('POST', '/agent/groups', {
      token: tokenB,
      body: {
        name: `Delta VIP Delegation ${stamp}`,
        destination: countryDelta.nameEn,
        countryId: countryDelta.id,
        visaTypeId: vtDelta.id,
        visaPurposeId: purposeDelta.id,
        travelDate: '2027-06-20',
        duration: 'short',
        projectReason: 'Tourism',
        package: 'vip',
        paymentMethod: 'WALLET',
        applicants: [
          { firstName: 'BOne', lastName: 'Pax', passportNumber: `B${stamp}01` },
          { firstName: 'BTwo', lastName: 'Pax', passportNumber: `B${stamp}02` },
          { firstName: 'BThree', lastName: 'Pax', passportNumber: `B${stamp}03` },
        ],
      },
    });
    assert(createGroupBRes.status === 201, 'Agency B creates & settles 3-pax VIP group to Country Delta');
    const groupB = createGroupBRes.json?.data?.group;
    if (groupB?.id) cleanup.groupBatchIds.push(groupB.id);
    if (groupB?.dossiers?.[0]?.id) cleanup.dossierIds.push(groupB.dossiers[0].id);

    // Create Individual C dossier (must NEVER leak into Agency A or B analytics)
    const dossierC = await prisma.dossier.create({
      data: {
        dossierNumber: `IND-C-${stamp}`,
        portalType: 'INDIVIDUAL',
        userId: individualC.id,
        countryId: countryDelta.id,
        visaCategoryId: visaCategoryDelta.id,
        status: 'APPROVED',
        paymentStatus: 'PAID',
        totalAmount: 250,
      },
    });
    cleanup.dossierIds.push(dossierC.id);

    // RBAC Check: Individual C MUST receive 403 on /agent/analytics
    const analyticsCRes = await apiJson('GET', '/agent/analytics?range=30D', { token: tokenC });
    assert(analyticsCRes.status === 403, 'INDIVIDUAL user receives 403 Forbidden on GET /api/v1/agent/analytics');

    // Fetch Analytics for Agency A (30D)
    const analyticsARes = await apiJson('GET', '/agent/analytics?range=30D', { token: tokenA });
    const aData = analyticsARes.json?.data?.analytics;
    assert(analyticsARes.status === 200 && Boolean(aData), 'GET /api/v1/agent/analytics returns 200 for Agency A');
    assert(
      aData.meta.agencyName === agencyA.companyName && aData.meta.agentTier === 'SILVER',
      'Agency A analytics header matches Agency A company name & partner tier'
    );
    assert(
      aData.kpis.totalGroups === 2 && aData.kpis.totalTravelersInRange === 2,
      'Agency A sees ONLY its own 2 groups & 2 travelers (0 Agency B leakage)',
      JSON.stringify({ groups: aData.kpis.totalGroups, pax: aData.kpis.totalTravelersInRange })
    );

    const groupAFee = Number(dossierA.totalAmount || 0);
    assert(
      Math.abs(aData.kpis.netSpendEur - groupAFee) < 0.05 && aData.kpis.netSpendEur < 1000,
      `Agency A netSpendEur (€${aData.kpis.netSpendEur}) matches exact Group A fee (€${groupAFee}) and excludes €2000 wallet top-up & Agency B spend`
    );
    assert(
      aData.kpis.earnedCommissionsEur > 0 && aData.kpis.walletBalanceEur > 1800,
      'Agency A earnedCommissionsEur & reconciled walletBalanceEur are accurate',
      JSON.stringify({ comm: aData.kpis.earnedCommissionsEur, bal: aData.kpis.walletBalanceEur })
    );
    assert(
      aData.documentHealth.total === 1,
      'Agency A documentHealth counts ONLY Agency A documents (1 uploaded)',
      `got ${aData.documentHealth.total}`
    );
    assert(
      aData.topDestinations.every((d) => d.countryId === countryGamma.id) &&
        !aData.topDestinations.some((d) => d.countryId === countryDelta.id),
      'Agency A topDestinations contains ONLY Country Gamma (0 Country Delta leakage from Agency B/C)'
    );
    assert(
      aData.recentGroups.every((g) => g.code !== groupB.code),
      'Agency A recentGroups NEVER includes Agency B group codes'
    );

    // Fetch Analytics for Agency B (30D) — verify reverse isolation
    const analyticsBRes = await apiJson('GET', '/agent/analytics?range=30D', { token: tokenB });
    const bData = analyticsBRes.json?.data?.analytics;
    assert(
      analyticsBRes.status === 200 &&
        bData.meta.agencyName === agencyB.companyName &&
        bData.kpis.totalGroups === 1 &&
        bData.kpis.totalTravelersInRange === 3 &&
        bData.topDestinations.every((d) => d.countryId === countryDelta.id) &&
        bData.documentHealth.total === 0,
      'Agency B sees ONLY its own 1 group, 3 travelers, Country Delta, and 0 Agency A docs/data',
      JSON.stringify({
        groups: bData?.kpis?.totalGroups,
        pax: bData?.kpis?.totalTravelersInRange,
        docs: bData?.documentHealth?.total,
      })
    );

    // Verify all continuous time-series bucket lengths (7D, 30D, 90D, 12M, ALL) & groupStatus filter
    const [r7, r90, r12, rAll, rProc, rDraft] = await Promise.all([
      apiJson('GET', '/agent/analytics?range=7D', { token: tokenA }),
      apiJson('GET', '/agent/analytics?range=90D', { token: tokenA }),
      apiJson('GET', '/agent/analytics?range=12M', { token: tokenA }),
      apiJson('GET', '/agent/analytics?range=ALL', { token: tokenA }),
      apiJson('GET', '/agent/analytics?range=30D&groupStatus=PROCESSING', { token: tokenA }),
      apiJson('GET', '/agent/analytics?range=30D&groupStatus=DRAFT', { token: tokenA }),
    ]);

    assert(
      r7.json?.data?.analytics?.timeSeries?.length === 7 &&
        aData.timeSeries.length === 30 &&
        r90.json?.data?.analytics?.timeSeries?.length === 13 &&
        r12.json?.data?.analytics?.timeSeries?.length === 12 &&
        (rAll.json?.data?.analytics?.timeSeries?.length || 0) >= 6,
      'Time-series buckets have exact continuous zero-filled lengths (7D=7, 30D=30, 90D=13, 12M=12, ALL>=6)'
    );
    assert(
      rProc.json?.data?.analytics?.kpis?.totalGroups === 1 &&
        rDraft.json?.data?.analytics?.kpis?.totalGroups === 1,
      'groupStatus=PROCESSING and groupStatus=DRAFT cross-filters partition Agency A groups accurately'
    );
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  } finally {
    // ------------------------------------------------------------------
    // Full Test Data Cleanup
    // ------------------------------------------------------------------
    try {
      for (const fPath of cleanup.uploadedFiles) {
        if (fs.existsSync(fPath)) fs.unlinkSync(fPath);
      }
      if (cleanup.dossierIds.length > 0) {
        await prisma.applicantQuestionAnswer.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.applicantDocument.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.additionalService.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.dossierStatusHistory.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.transaction.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.applicant.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.dossier.deleteMany({ where: { id: { in: cleanup.dossierIds } } });
      }
      if (cleanup.groupBatchIds.length > 0) {
        await prisma.appointment.deleteMany({ where: { groupBatchId: { in: cleanup.groupBatchIds } } });
        await prisma.groupBatch.deleteMany({ where: { id: { in: cleanup.groupBatchIds } } });
      }
      if (cleanup.userIds.length > 0) {
        await prisma.transaction.deleteMany({ where: { userId: { in: cleanup.userIds } } });
        const wallets = await prisma.wallet.findMany({ where: { userId: { in: cleanup.userIds } }, select: { id: true } });
        const wIds = wallets.map((w) => w.id);
        if (wIds.length > 0) {
          await prisma.payoutRequest.deleteMany({ where: { walletId: { in: wIds } } });
          await prisma.walletTransaction.deleteMany({ where: { walletId: { in: wIds } } });
          await prisma.wallet.deleteMany({ where: { id: { in: wIds } } });
        }
        await prisma.auditLog.deleteMany({ where: { userId: { in: cleanup.userIds } } });
        await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
      }
      if (cleanup.countryIds.length > 0) {
        const vts = await prisma.visaType.findMany({ where: { countryId: { in: cleanup.countryIds } }, select: { id: true } });
        const vtIds = vts.map((v) => v.id);
        if (vtIds.length > 0) {
          const purposes = await prisma.visaPurpose.findMany({ where: { visaTypeId: { in: vtIds } }, select: { id: true } });
          const pIds = purposes.map((p) => p.id);
          if (pIds.length > 0) {
            await prisma.purposeDocumentConfig.deleteMany({ where: { visaPurposeId: { in: pIds } } });
            await prisma.purposeQuestionConfig.deleteMany({ where: { visaPurposeId: { in: pIds } } });
            await prisma.questionCategory.deleteMany({ where: { visaPurposeId: { in: pIds } } });
            await prisma.visaPurpose.deleteMany({ where: { id: { in: pIds } } });
          }
          await prisma.visaType.deleteMany({ where: { id: { in: vtIds } } });
        }
        await prisma.visaCategory.deleteMany({ where: { countryId: { in: cleanup.countryIds } } });
        await prisma.country.deleteMany({ where: { id: { in: cleanup.countryIds } } });
      }
      if (cleanup.globalQuestionIds.length > 0) {
        await prisma.globalQuestion.deleteMany({ where: { id: { in: cleanup.globalQuestionIds } } });
      }
      if (cleanup.globalDocumentIds.length > 0) {
        await prisma.globalDocument.deleteMany({ where: { id: { in: cleanup.globalDocumentIds } } });
      }
    } catch (cleanErr) {
      console.warn('[CLEANUP WARN]', cleanErr.message);
    }

    await prisma.$disconnect();
    console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

run();

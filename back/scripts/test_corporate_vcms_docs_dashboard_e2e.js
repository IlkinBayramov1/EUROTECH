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
    console.log('=== Corporate Portal: VCMS Questions, Required Docs, Delegation Self-Link & Company-Scoped Dashboard E2E ===');

    // ------------------------------------------------------------------
    // 1. Setup 2 Custom VCMS Destination Countries (Nordia & Helvetia)
    // ------------------------------------------------------------------
    const countryNordia = await prisma.country.create({
      data: {
        code: `N${stamp.slice(-2)}`,
        nameAz: `Nordia Corp ${stamp}`,
        nameEn: `Nordia Corp ${stamp}`,
        nameRu: `Nordia Corp ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(countryNordia.id);

    const countryHelvetia = await prisma.country.create({
      data: {
        code: `H${stamp.slice(-2)}`,
        nameAz: `Helvetia Corp ${stamp}`,
        nameEn: `Helvetia Corp ${stamp}`,
        nameRu: `Helvetia Corp ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(countryHelvetia.id);

    const vtNordia = await prisma.visaType.create({
      data: {
        countryId: countryNordia.id,
        code: `NORDIA_BIZ_${stamp}`,
        nameEn: 'Nordia Business Short Stay',
        nameAz: 'Nordia Biznes Qisa',
        stayCategory: 'SHORT',
        defaultFeeEur: 85,
        status: 'ACTIVE',
      },
    });

    // INACTIVE purpose with displayOrder 0 to verify ACTIVE-only legacy fallback skips it
    await prisma.visaPurpose.create({
      data: {
        visaTypeId: vtNordia.id,
        code: `NORDIA_INACTIVE_${stamp}`,
        nameEn: 'Inactive Business Purpose',
        nameAz: 'Deaktiv Biznes',
        displayOrder: 0,
        status: 'INACTIVE',
      },
    });

    const purposeNordia = await prisma.visaPurpose.create({
      data: {
        visaTypeId: vtNordia.id,
        code: `NORDIA_CORP_${stamp}`,
        nameEn: 'Nordia Business Delegation',
        nameAz: 'Nordia Biznes Ezamiyyet',
        displayOrder: 1,
        status: 'ACTIVE',
      },
    });

    const visaCategoryNordia = await prisma.visaCategory.create({
      data: {
        countryId: countryNordia.id,
        code: `CAT_N_${stamp}`,
        nameAz: 'Nordia Korporativ',
        nameEn: 'Nordia Corporate',
        nameRu: 'Nordia Corporate',
        baseFee: 85,
      },
    });

    const vtHelvetia = await prisma.visaType.create({
      data: {
        countryId: countryHelvetia.id,
        code: `HELV_BIZ_${stamp}`,
        nameEn: 'Helvetia Business Short Stay',
        nameAz: 'Helvetia Biznes Qisa',
        stayCategory: 'SHORT',
        defaultFeeEur: 95,
        status: 'ACTIVE',
      },
    });

    const purposeHelvetia = await prisma.visaPurpose.create({
      data: {
        visaTypeId: vtHelvetia.id,
        code: `HELV_CORP_${stamp}`,
        nameEn: 'Helvetia Executive Summit',
        nameAz: 'Helvetia Biznes Sammiti',
        displayOrder: 1,
        status: 'ACTIVE',
      },
    });

    const visaCategoryHelvetia = await prisma.visaCategory.create({
      data: {
        countryId: countryHelvetia.id,
        code: `CAT_H_${stamp}`,
        nameAz: 'Helvetia Korporativ',
        nameEn: 'Helvetia Corporate',
        nameRu: 'Helvetia Corporate',
        baseFee: 95,
      },
    });

    // Nordia VCMS Categories & 2 Custom Questions
    const qCatNordia = await prisma.questionCategory.create({
      data: {
        visaPurposeId: purposeNordia.id,
        code: `CAT_CORP_N_${stamp}`,
        nameEn: 'Corporate Delegate Profile',
        nameAz: 'Korporativ Ezamiyyet Profili',
        displayOrder: 1,
        isActive: true,
      },
    });

    const gqCorpSurname = await prisma.globalQuestion.create({
      data: {
        questionCode: `Q_NORDIA_SURNAME_${stamp}`,
        titleEn: 'Official Passport Surname (Nordia Custom)',
        titleAz: 'Resmi Pasport Soyadi (Nordia Xususi)',
        officialTextEn: 'Official Passport Surname (Nordia Custom)',
        officialTextAz: 'Resmi Pasport Soyadi (Nordia Xususi)',
        answerType: 'TEXT',
        schengenPdfFieldKey: 'lastName',
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gqCorpSurname.id);

    const optExecCode = `EXEC_${stamp}`;
    const optEngCode = `ENGINEER_${stamp}`;

    const gqCorpRole = await prisma.globalQuestion.create({
      data: {
        questionCode: `Q_NORDIA_ROLE_${stamp}`,
        titleEn: 'Mission Role Track (Nordia Custom)',
        titleAz: 'Ezamiyyet Rolu (Nordia Xususi)',
        officialTextEn: 'Mission Role Track (Nordia Custom)',
        officialTextAz: 'Ezamiyyet Rolu (Nordia Xususi)',
        answerType: 'SINGLE_SELECT',
        status: 'ACTIVE',
        options: {
          create: [
            { optionCode: optExecCode, labelEn: 'Executive Management', labelAz: 'Idareetme', displayOrder: 1 },
            { optionCode: optEngCode, labelEn: 'Site Engineer', labelAz: 'Sahe Muhendisi', displayOrder: 2 },
          ],
        },
      },
    });
    cleanup.globalQuestionIds.push(gqCorpRole.id);

    const pqNordiaSurname = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeNordia.id,
        globalQuestionId: gqCorpSurname.id,
        categoryId: qCatNordia.id,
        isRequired: true,
        isActive: true,
        officialFormOrder: 1,
      },
    });

    const pqNordiaRole = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeNordia.id,
        globalQuestionId: gqCorpRole.id,
        categoryId: qCatNordia.id,
        isRequired: true,
        isActive: true,
        officialFormOrder: 2,
      },
    });

    // Helvetia VCMS Category & 1 Custom Question (distinct from Nordia!)
    const qCatHelv = await prisma.questionCategory.create({
      data: {
        visaPurposeId: purposeHelvetia.id,
        code: `CAT_CORP_H_${stamp}`,
        nameEn: 'Helvetia Summit Credentials',
        nameAz: 'Helvetia Sammit Melumatlari',
        displayOrder: 1,
        isActive: true,
      },
    });

    const gqHelvBadge = await prisma.globalQuestion.create({
      data: {
        questionCode: `Q_HELV_BADGE_${stamp}`,
        titleEn: 'Helvetia Summit Delegate Code',
        titleAz: 'Helvetia Sammit Kodu',
        officialTextEn: 'Helvetia Summit Delegate Code',
        officialTextAz: 'Helvetia Sammit Kodu',
        answerType: 'TEXT',
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gqHelvBadge.id);

    await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeHelvetia.id,
        globalQuestionId: gqHelvBadge.id,
        categoryId: qCatHelv.id,
        isRequired: true,
        isActive: true,
        officialFormOrder: 1,
      },
    });

    // VCMS Document Category + Nordia (2 docs: 1 mandatory + 1 conditional) + Helvetia (1 doc)
    let docCat = await prisma.documentCategory.findFirst();
    if (!docCat) {
      docCat = await prisma.documentCategory.create({
        data: { code: 'CORP_CUSTOM_TEST', nameEn: 'Corporate Custom Docs', nameAz: 'Korporativ Senedler', displayOrder: 1 },
      });
    }

    const gdNordiaMission = await prisma.globalDocument.create({
      data: {
        documentCode: `DOC_NORDIA_MISSION_${stamp}`,
        nameEn: 'Nordia Official Mission Assignment Decree',
        nameAz: 'Nordia Resmi Ezamiyyet Emri',
        descriptionEn: 'Country-specific official Nordia corporate mission decree.',
        descriptionAz: 'Nordia olkesi ucun resmi korporativ ezamiyyet emri.',
        documentCategoryId: docCat.id,
        status: 'ACTIVE',
      },
    });
    cleanup.globalDocumentIds.push(gdNordiaMission.id);

    const gdNordiaTech = await prisma.globalDocument.create({
      data: {
        documentCode: `DOC_NORDIA_TECH_${stamp}`,
        nameEn: 'Nordia Technical Site Clearance Certificate',
        nameAz: 'Nordia Texniki Sahe Icazesi',
        descriptionEn: 'Required only when delegate selects Site Engineer.',
        descriptionAz: 'Yalniz sahe muhendisi secildikde teleb olunur.',
        documentCategoryId: docCat.id,
        status: 'ACTIVE',
      },
    });
    cleanup.globalDocumentIds.push(gdNordiaTech.id);

    const gdHelvLetter = await prisma.globalDocument.create({
      data: {
        documentCode: `DOC_HELV_LETTER_${stamp}`,
        nameEn: 'Helvetia Chamber of Commerce Invitation',
        nameAz: 'Helvetia Ticaret Palatasi Deveti',
        descriptionEn: 'Required for Helvetia executive summit delegation.',
        descriptionAz: 'Helvetia sammiti ucun teleb olunur.',
        documentCategoryId: docCat.id,
        status: 'ACTIVE',
      },
    });
    cleanup.globalDocumentIds.push(gdHelvLetter.id);

    const pdNordiaMission = await prisma.purposeDocumentConfig.create({
      data: {
        visaPurposeId: purposeNordia.id,
        globalDocumentId: gdNordiaMission.id,
        isRequired: true,
        isActive: true,
        displayOrder: 1,
      },
    });

    await prisma.purposeDocumentConfig.create({
      data: {
        visaPurposeId: purposeNordia.id,
        globalDocumentId: gdNordiaTech.id,
        isRequired: false,
        isActive: true,
        displayOrder: 2,
        conditions: {
          create: [
            {
              groupOperator: 'AND',
              action: 'SHOW_AND_REQUIRE',
              triggerQuestionCode: gqCorpRole.questionCode,
              comparator: 'EQUALS',
              triggerValue: optEngCode,
            },
          ],
        },
      },
    });

    await prisma.purposeDocumentConfig.create({
      data: {
        visaPurposeId: purposeHelvetia.id,
        globalDocumentId: gdHelvLetter.id,
        isRequired: true,
        isActive: true,
        displayOrder: 1,
      },
    });

    // ------------------------------------------------------------------
    // 2. Create 2 Isolated Corporate Companies (A & B) + Individual C + Agent D
    // ------------------------------------------------------------------
    const companyA = await prisma.user.create({
      data: {
        email: `corp_a_e2e_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy',
        fullName: 'Leyla HR Director',
        companyName: `Caspian Energy Corp ${stamp}`,
        role: 'CORPORATE_HR',
        accountStatus: 'ACTIVE',
        isVerified: true,
      },
    });
    cleanup.userIds.push(companyA.id);

    const companyB = await prisma.user.create({
      data: {
        email: `corp_b_e2e_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy',
        fullName: 'Kamran HR Lead',
        companyName: `Baku Logistics LLC ${stamp}`,
        role: 'CORPORATE_HR',
        accountStatus: 'ACTIVE',
        isVerified: true,
      },
    });
    cleanup.userIds.push(companyB.id);

    const individualC = await prisma.user.create({
      data: {
        email: `corp_ind_c_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy',
        fullName: 'Tural Individual',
        role: 'INDIVIDUAL',
        accountStatus: 'ACTIVE',
        isVerified: true,
      },
    });
    cleanup.userIds.push(individualC.id);

    const agentD = await prisma.user.create({
      data: {
        email: `corp_agent_d_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy',
        fullName: 'Farid Agent',
        companyName: `SilkRoad Tours ${stamp}`,
        role: 'AGENT_TUR_OPERATOR',
        accountStatus: 'ACTIVE',
        isVerified: true,
      },
    });
    cleanup.userIds.push(agentD.id);

    const tokenA = mintToken(companyA);
    const tokenB = mintToken(companyB);
    const tokenC = mintToken(individualC);
    const tokenD = mintToken(agentD);

    // Seed real CorporateDepartment & CorporateEmployee rows for Company A and Company B
    const inTwoYears = new Date(Date.now() + 730 * 86400 * 1000);
    const in30Days = new Date(Date.now() + 30 * 86400 * 1000);
    const expiredAgo = new Date(Date.now() - 45 * 86400 * 1000);

    await prisma.corporateDepartment.create({
      data: {
        corporateUserId: companyA.id,
        name: 'Engineering',
        annualBudget: 20000,
        spentBudget: 4500,
        currency: 'EUR',
      },
    });

    await prisma.corporateDepartment.create({
      data: {
        corporateUserId: companyB.id,
        name: 'Sales B',
        annualBudget: 15000,
        spentBudget: 3000,
        currency: 'EUR',
      },
    });

    const empPassportA1 = `EC${stamp}01`;
    const corpEmpA1 = await prisma.corporateEmployee.create({
      data: {
        corporateUserId: companyA.id,
        firstName: 'Rashad',
        lastName: 'InitialSurname',
        jobTitle: 'Lead Engineer',
        department: 'Engineering',
        passportNumber: empPassportA1,
        passportExpiry: inTwoYears,
        nationality: 'AZ',
        email: `rashad_${stamp}@caspian.test`,
        phone: '+994501112233',
      },
    });

    await prisma.corporateEmployee.create({
      data: {
        corporateUserId: companyA.id,
        firstName: 'Nurlan',
        lastName: 'CriticalPassport',
        jobTitle: 'Project Manager',
        department: 'Engineering',
        passportNumber: `EC${stamp}02`,
        passportExpiry: in30Days,
        nationality: 'AZ',
      },
    });

    await prisma.corporateEmployee.create({
      data: {
        corporateUserId: companyB.id,
        firstName: 'Sabina',
        lastName: 'ExpiredPassportB',
        jobTitle: 'Account Exec',
        department: 'Sales B',
        passportNumber: `EB${stamp}01`,
        passportExpiry: expiredAgo,
        nationality: 'AZ',
      },
    });

    // ------------------------------------------------------------------
    // 3. Company A Creates 2 Batches (Nordia & Helvetia) Containing SAME Employee
    // ------------------------------------------------------------------
    const createBatchA1Res = await apiJson('POST', '/corporate/batches', {
      token: tokenA,
      body: {
        name: `Nordia Pipeline Audit ${stamp}`,
        destination: countryNordia.nameEn,
        countryId: countryNordia.id,
        visaTypeId: vtNordia.id,
        visaPurposeId: purposeNordia.id,
        travelDate: '2027-07-10',
        duration: 'short',
        projectReason: 'Business',
        package: 'standard',
        paymentMethod: 'BANK_TRANSFER',
        employees: [
          {
            firstName: 'Rashad',
            lastName: 'InitialSurname',
            passportNumber: empPassportA1,
            dob: '1991-06-15',
            jobTitle: 'Lead Engineer',
            department: 'Engineering',
          },
        ],
      },
    });
    assert(
      createBatchA1Res.status === 201,
      'Company A creates corporate batch A1 for custom VCMS country Nordia',
      JSON.stringify(createBatchA1Res.json)
    );
    const batchA1 = createBatchA1Res.json?.data?.batch;
    const dossierA1Id = batchA1?.dossierId;
    const applicantA1 = batchA1?.employees?.[0];
    if (batchA1?.id) cleanup.groupBatchIds.push(batchA1.id);
    if (dossierA1Id) cleanup.dossierIds.push(dossierA1Id);
    if (batchA1?.invoice?.pdfUrl) {
      cleanup.uploadedFiles.push(path.join(__dirname, '..', batchA1.invoice.pdfUrl.replace(/^\/+/, '')));
    }

    const createBatchA2Res = await apiJson('POST', '/corporate/batches', {
      token: tokenA,
      body: {
        name: `Helvetia Summit ${stamp}`,
        destination: countryHelvetia.nameEn,
        countryId: countryHelvetia.id,
        visaTypeId: vtHelvetia.id,
        visaPurposeId: purposeHelvetia.id,
        travelDate: '2027-08-20',
        duration: 'short',
        projectReason: 'Business',
        package: 'premium',
        paymentMethod: 'BANK_TRANSFER',
        employees: [
          {
            firstName: 'Rashad',
            lastName: 'InitialSurname',
            passportNumber: empPassportA1,
            dob: '1991-06-15',
            jobTitle: 'Lead Engineer',
            department: 'Engineering',
          },
        ],
      },
    });
    assert(
      createBatchA2Res.status === 201,
      'Company A creates second corporate batch A2 for Helvetia with same employee',
      JSON.stringify(createBatchA2Res.json)
    );
    const batchA2 = createBatchA2Res.json?.data?.batch;
    const dossierA2Id = batchA2?.dossierId;
    if (batchA2?.id) cleanup.groupBatchIds.push(batchA2.id);
    if (dossierA2Id) cleanup.dossierIds.push(dossierA2Id);
    if (batchA2?.invoice?.pdfUrl) {
      cleanup.uploadedFiles.push(path.join(__dirname, '..', batchA2.invoice.pdfUrl.replace(/^\/+/, '')));
    }

    // Verify GET /corporate/batches attaches exact VCMS doc & question counts (NOT hardcoded 4)
    const batchesListARes = await apiJson('GET', '/corporate/batches', { token: tokenA });
    const listedBatchA1 = (batchesListARes.json?.data?.batches || []).find((b) => b.id === batchA1.id);
    assert(
      listedBatchA1?.vcmsPurposeId === purposeNordia.id &&
        listedBatchA1?.vcmsRequiredDocsCount === 2 &&
        listedBatchA1?.vcmsTotalQuestionsCount === 2,
      'GET /corporate/batches attaches exact country VCMS question & document counts (not hardcoded 4)',
      JSON.stringify({
        purposeId: listedBatchA1?.vcmsPurposeId,
        docs: listedBatchA1?.vcmsRequiredDocsCount,
        qs: listedBatchA1?.vcmsTotalQuestionsCount,
      })
    );

    // Verify GET /corporate/batches/:batchId succeeds for owner and returns 403/404 for Company B
    const batchByIdA = await apiJson('GET', `/corporate/batches/${batchA1.id}`, { token: tokenA });
    assert(
      batchByIdA.status === 200 &&
        batchByIdA.json?.data?.batch?.dossierId === dossierA1Id &&
        batchByIdA.json?.data?.batch?.dossiers?.[0]?.countryId === countryNordia.id,
      'GET /corporate/batches/:batchId returns enriched corporate batch & dossier for owner'
    );

    const batchByIdForbidden = await apiJson('GET', `/corporate/batches/${batchA1.id}`, { token: tokenB });
    assert(
      batchByIdForbidden.status === 403 || batchByIdForbidden.status === 404,
      'GET /corporate/batches/:batchId blocks cross-company access from Company B',
      `status=${batchByIdForbidden.status}`
    );

    // Verify generateProformaInvoice cross-company security check (403)
    const invForbidden = await apiJson('POST', `/corporate/batches/${batchA1.id}/invoice`, {
      token: tokenB,
      body: {},
    });
    assert(
      invForbidden.status === 403,
      'POST /corporate/batches/:batchId/invoice returns 403 Forbidden for another corporate user',
      `status=${invForbidden.status}`
    );

    // ------------------------------------------------------------------
    // 4. Verify VCMS Application Form & Required Docs Endpoint Returns ONLY Nordia Config
    // ------------------------------------------------------------------
    const vcmsFormRes = await apiJson(
      'GET',
      `/vcms/dossiers/${dossierA1Id}/applicants/${applicantA1.id}/answers`,
      { token: tokenA }
    );
    const nordiaSchema = vcmsFormRes.json?.data?.schema;
    const returnedQCodes = (nordiaSchema?.questions || []).map((q) => q.questionCode);
    const returnedDocCodes = (nordiaSchema?.documents || []).map((d) => d.documentCode);
    const techDocBefore = (nordiaSchema?.documents || []).find((d) => d.documentCode === gdNordiaTech.documentCode);

    assert(
      returnedQCodes.length === 2 &&
        returnedQCodes.includes(gqCorpSurname.questionCode) &&
        returnedQCodes.includes(gqCorpRole.questionCode),
      'Corporate Application Form VCMS endpoint returns ONLY Nordia custom questions (0 hardcoded fields)',
      JSON.stringify(returnedQCodes)
    );
    assert(
      returnedDocCodes.length === 2 &&
        returnedDocCodes.includes(gdNordiaMission.documentCode) &&
        returnedDocCodes.includes(gdNordiaTech.documentCode),
      'Corporate Required Documents VCMS endpoint returns ONLY Nordia custom documents (0 hardcoded static docs)',
      JSON.stringify(returnedDocCodes)
    );
    assert(
      techDocBefore?.evaluatedVisibility === false,
      'Conditional Nordia Technical Site Clearance document is hidden before employee selects Site Engineer'
    );

    // ------------------------------------------------------------------
    // 5. Verify Employee Delegation Self-Link (batchId Disambiguation + VCMS Submit + Multipart Upload)
    // ------------------------------------------------------------------
    const genLinkRes = await apiJson('POST', `/corporate/employees/${corpEmpA1.id}/delegation-link`, {
      token: tokenA,
      body: { batchId: batchA1.id },
    });
    assert(genLinkRes.status === 200, 'POST /corporate/employees/:id/delegation-link generates batch-scoped link');
    const delegationUrl = genLinkRes.json?.data?.delegationUrl || '';
    const parsedUrl = new URL(delegationUrl);
    const delToken = parsedUrl.searchParams.get('token');
    const delBatchIdParam = parsedUrl.searchParams.get('batchId');
    assert(
      Boolean(delToken) && delBatchIdParam === batchA1.id,
      'Delegation URL carries both token and exact batchId query parameter',
      delegationUrl
    );

    // Load Self-Link with batchId = batchA1 -> MUST resolve Nordia VCMS (2 questions, 2 docs)
    const delProfNordia = await apiJson(
      'GET',
      `/corporate/delegation/profile?token=${encodeURIComponent(delToken)}&batchId=${encodeURIComponent(batchA1.id)}`
    );
    assert(
      delProfNordia.status === 200 &&
        delProfNordia.json?.data?.profile?.dossierId === dossierA1Id &&
        delProfNordia.json?.data?.profile?.vcms?.purposeId === purposeNordia.id &&
        (delProfNordia.json?.data?.profile?.vcms?.schema?.questions || []).length === 2 &&
        (delProfNordia.json?.data?.profile?.vcms?.schema?.documents || []).length === 2,
      'Delegation Self-Link GET with batchA1 resolves Nordia VCMS (2 questions, 2 docs)',
      JSON.stringify({
        dossierId: delProfNordia.json?.data?.profile?.dossierId,
        purposeId: delProfNordia.json?.data?.profile?.vcms?.purposeId,
      })
    );

    // Load Self-Link with SAME token but batchId = batchA2 -> MUST resolve Helvetia VCMS (1 question, 1 doc)!
    const delProfHelvetia = await apiJson(
      'GET',
      `/corporate/delegation/profile?token=${encodeURIComponent(delToken)}&batchId=${encodeURIComponent(batchA2.id)}`
    );
    assert(
      delProfHelvetia.status === 200 &&
        delProfHelvetia.json?.data?.profile?.dossierId === dossierA2Id &&
        delProfHelvetia.json?.data?.profile?.vcms?.purposeId === purposeHelvetia.id &&
        (delProfHelvetia.json?.data?.profile?.vcms?.schema?.questions || []).length === 1 &&
        (delProfHelvetia.json?.data?.profile?.vcms?.schema?.documents || []).length === 1,
      'Delegation Self-Link GET with batchA2 accurately switches to Helvetia VCMS (zero multi-batch mixup!)',
      JSON.stringify({
        dossierId: delProfHelvetia.json?.data?.profile?.dossierId,
        purposeId: delProfHelvetia.json?.data?.profile?.vcms?.purposeId,
      })
    );

    // Submit VCMS-only answers via Delegation Self-Link for batchA1 (NO hardcoded passportNumber field!)
    const delSubmitRes = await apiJson('POST', '/corporate/delegation/submit', {
      body: {
        token: delToken,
        batchId: batchA1.id,
        vcmsAnswers: [
          {
            purposeQuestionConfigId: pqNordiaSurname.id,
            questionCode: gqCorpSurname.questionCode,
            valueText: 'MammadovCustom',
          },
          {
            purposeQuestionConfigId: pqNordiaRole.id,
            questionCode: gqCorpRole.questionCode,
            selectedOptionCodes: [optEngCode],
          },
        ],
      },
    });
    assert(
      delSubmitRes.status === 200,
      'Delegation Self-Link POST succeeds with VCMS-only payload (no passportNumber gate)',
      JSON.stringify(delSubmitRes.json)
    );

    const refreshedAppA1 = await prisma.applicant.findUnique({ where: { id: applicantA1.id } });
    const refreshedCorpEmpA1 = await prisma.corporateEmployee.findUnique({ where: { id: corpEmpA1.id } });
    assert(
      refreshedAppA1?.lastName === 'MammadovCustom' && refreshedCorpEmpA1?.lastName === 'MammadovCustom',
      'Delegation VCMS submit syncs schengenPdfFieldKey=lastName to both Applicant and CorporateEmployee',
      JSON.stringify({ appLastName: refreshedAppA1?.lastName, empLastName: refreshedCorpEmpA1?.lastName })
    );
    assert(
      refreshedAppA1?.formDataJson?.lastName === 'MammadovCustom' &&
        Boolean(refreshedAppA1?.formDataJson?.delegationSubmittedAt),
      'Delegation submit preserves VCMS-synced formDataJson WITHOUT overwriting AND sets delegationSubmittedAt',
      JSON.stringify(refreshedAppA1?.formDataJson)
    );

    // Confirm conditional Nordia Technical Clearance document is NOW visible & required
    const vcmsAfterSubmit = await apiJson(
      'GET',
      `/vcms/dossiers/${dossierA1Id}/applicants/${applicantA1.id}/answers`,
      { token: tokenA }
    );
    const techDocAfter = (vcmsAfterSubmit.json?.data?.schema?.documents || []).find(
      (d) => d.documentCode === gdNordiaTech.documentCode
    );
    assert(
      techDocAfter?.evaluatedVisibility === true && techDocAfter?.evaluatedRequired === true,
      'Conditional Nordia Technical Site Clearance becomes visible & mandatory after Site Engineer answer'
    );

    // Upload Nordia custom VCMS document via Public Corporate Delegation Upload endpoint (valid PNG bytes)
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
    fd1.append('token', delToken);
    fd1.append('batchId', batchA1.id);
    fd1.append('file', new Blob([pngBytes], { type: 'image/png' }), 'nordia_mission_v1.png');
    fd1.append('requiredDocumentType', gdNordiaMission.documentCode);
    fd1.append('globalDocumentCode', gdNordiaMission.documentCode);
    fd1.append('purposeDocumentConfigId', pdNordiaMission.id);

    const up1Res = await fetch(`${API_BASE}/corporate/delegation/upload`, {
      method: 'POST',
      body: fd1,
    });
    const up1Json = await up1Res.json();
    const doc1 = up1Json?.data?.document;
    if (doc1?.fileUrl) cleanup.uploadedFiles.push(path.join(__dirname, '..', doc1.fileUrl.replace(/^\/+/, '')));

    assert(
      up1Res.status === 201 &&
        doc1?.purposeDocumentConfigId === pdNordiaMission.id &&
        doc1?.globalDocumentCode === gdNordiaMission.documentCode,
      'POST /corporate/delegation/upload persists VCMS purposeDocumentConfigId & globalDocumentCode',
      JSON.stringify(up1Json)
    );

    // Re-upload same VCMS document and confirm in-place replacement without duplication
    const fd2 = new FormData();
    fd2.append('token', delToken);
    fd2.append('batchId', batchA1.id);
    fd2.append('file', new Blob([pngBytes], { type: 'image/png' }), 'nordia_mission_v2.png');
    fd2.append('requiredDocumentType', gdNordiaMission.documentCode);
    fd2.append('globalDocumentCode', gdNordiaMission.documentCode);
    fd2.append('purposeDocumentConfigId', pdNordiaMission.id);

    const up2Res = await fetch(`${API_BASE}/corporate/delegation/upload`, {
      method: 'POST',
      body: fd2,
    });
    const up2Json = await up2Res.json();
    const doc2 = up2Json?.data?.document;
    if (doc2?.fileUrl) cleanup.uploadedFiles.push(path.join(__dirname, '..', doc2.fileUrl.replace(/^\/+/, '')));

    const appA1DocsCount = await prisma.applicantDocument.count({ where: { applicantId: applicantA1.id } });
    assert(
      appA1DocsCount === 1 && doc2?.originalFileName === 'nordia_mission_v2.png',
      'Re-uploading same VCMS purposeDocumentConfigId via Delegation Self-Link replaces without duplication',
      `count=${appA1DocsCount}`
    );

    // Check GET /corporate/batches reflects uploadedVcmsDocsCount = 1/2
    const batchesAfterUpload = await apiJson('GET', '/corporate/batches', { token: tokenA });
    const empAfterUpload = (batchesAfterUpload.json?.data?.batches || [])
      .find((b) => b.id === batchA1.id)
      ?.employees?.find((e) => e.id === applicantA1.id);
    assert(
      empAfterUpload?.uploadedVcmsDocsCount === 1 && empAfterUpload?.vcmsRequiredDocsCount === 2,
      'GET /corporate/batches updates employee uploadedVcmsDocsCount to 1/2 accurately',
      JSON.stringify({ uploaded: empAfterUpload?.uploadedVcmsDocsCount, required: empAfterUpload?.vcmsRequiredDocsCount })
    );

    // ------------------------------------------------------------------
    // 6. Verify Legacy Null-Purpose Corporate Dossier Resolves ACTIVE VCMS Purpose
    // ------------------------------------------------------------------
    const legacyBatch = await prisma.groupBatch.create({
      data: {
        code: `BCH-LEG-${stamp}`,
        portalType: 'CORPORATE',
        userId: companyA.id,
        name: `Legacy Nordia Batch ${stamp}`,
        destination: countryNordia.nameEn,
        duration: 'short',
        projectReason: 'Business',
        packageTier: 'standard',
        status: 'DRAFT',
      },
    });
    cleanup.groupBatchIds.push(legacyBatch.id);

    const legacyDossier = await prisma.dossier.create({
      data: {
        dossierNumber: `CORP-LEG-${stamp}`,
        portalType: 'CORPORATE',
        userId: companyA.id,
        groupBatchId: legacyBatch.id,
        countryId: countryNordia.id,
        visaCategoryId: visaCategoryNordia.id,
        visaTypeId: null,
        visaPurposeId: null,
        status: 'RECEIVED',
        paymentStatus: 'PENDING',
        totalAmount: 145,
      },
    });
    cleanup.dossierIds.push(legacyDossier.id);

    const legacyApp = await prisma.applicant.create({
      data: {
        dossierId: legacyDossier.id,
        firstName: 'Legacy',
        lastName: 'Employee',
        passportNumber: `CL${stamp}01`,
      },
    });

    const legacyVcmsRes = await apiJson(
      'GET',
      `/vcms/dossiers/${legacyDossier.id}/applicants/${legacyApp.id}/answers`,
      { token: tokenA }
    );
    assert(
      legacyVcmsRes.json?.data?.purposeId === purposeNordia.id &&
        (legacyVcmsRes.json?.data?.schema?.questions || []).length === 2,
      'Legacy null-purpose corporate dossier auto-resolves ACTIVE Nordia VCMS purpose (skips INACTIVE)',
      JSON.stringify({ resolved: legacyVcmsRes.json?.data?.purposeId, expected: purposeNordia.id })
    );

    // ------------------------------------------------------------------
    // 7. Corporate Executive Dashboard Analytics & Strict Multi-Tenant Company Isolation
    // ------------------------------------------------------------------
    // Top-up Company A wallet (+€3000 — must NOT be counted as net spend!) & pay Batch A1
    const topupARes = await apiJson('POST', '/corporate/wallet/topup', {
      token: tokenA,
      body: { amount: 3000, currency: 'EUR', method: 'CARD', reference: `CORP-TOPUP-A-${stamp}` },
    });
    assert(topupARes.status === 200 || topupARes.status === 201, 'Company A corporate wallet top-up succeeds');

    const payA1Res = await apiJson('POST', `/corporate/batches/${batchA1.id}/pay-wallet`, {
      token: tokenA,
      body: {},
    });
    assert(payA1Res.status === 200, 'Company A settles Batch A1 from Company Wallet', JSON.stringify(payA1Res.json));

    // Top-up Company B wallet (+€5000) and create + settle a 2-employee VIP batch (Batch B1) to Helvetia
    await apiJson('POST', '/corporate/wallet/topup', {
      token: tokenB,
      body: { amount: 5000, currency: 'EUR', method: 'CARD', reference: `CORP-TOPUP-B-${stamp}` },
    });

    const createBatchB1Res = await apiJson('POST', '/corporate/batches', {
      token: tokenB,
      body: {
        name: `Logistics Helvetia VIP ${stamp}`,
        destination: countryHelvetia.nameEn,
        countryId: countryHelvetia.id,
        visaTypeId: vtHelvetia.id,
        visaPurposeId: purposeHelvetia.id,
        travelDate: '2027-09-15',
        duration: 'short',
        projectReason: 'Business',
        package: 'vip',
        paymentMethod: 'WALLET',
        employees: [
          { firstName: 'BOne', lastName: 'Staff', passportNumber: `B${stamp}11` },
          { firstName: 'BTwo', lastName: 'Staff', passportNumber: `B${stamp}12` },
        ],
      },
    });
    assert(createBatchB1Res.status === 201, 'Company B creates & settles 2-employee VIP batch B1 to Helvetia');
    const batchB1 = createBatchB1Res.json?.data?.batch;
    if (batchB1?.id) cleanup.groupBatchIds.push(batchB1.id);
    if (batchB1?.dossierId) cleanup.dossierIds.push(batchB1.dossierId);
    if (batchB1?.invoice?.pdfUrl) {
      cleanup.uploadedFiles.push(path.join(__dirname, '..', batchB1.invoice.pdfUrl.replace(/^\/+/, '')));
    }

    // Create Individual C dossier & Tour Agent D group (must NEVER leak into Corporate Analytics!)
    const dossierC = await prisma.dossier.create({
      data: {
        dossierNumber: `CORP-IND-C-${stamp}`,
        portalType: 'INDIVIDUAL',
        userId: individualC.id,
        countryId: countryHelvetia.id,
        visaCategoryId: visaCategoryHelvetia.id,
        status: 'APPROVED',
        paymentStatus: 'PAID',
        totalAmount: 350,
      },
    });
    cleanup.dossierIds.push(dossierC.id);

    const agentBatchD = await prisma.groupBatch.create({
      data: {
        code: `AGT-D-${stamp}`,
        portalType: 'GROUP_AGENT',
        userId: agentD.id,
        name: `Agent D Tour ${stamp}`,
        destination: countryNordia.nameEn,
        duration: 'short',
        projectReason: 'Tourism',
        packageTier: 'standard',
        status: 'PROCESSING',
      },
    });
    cleanup.groupBatchIds.push(agentBatchD.id);

    // RBAC checks: INDIVIDUAL (C) & AGENT_TUR_OPERATOR (D) MUST get 403 on GET /corporate/analytics
    const [analyticsCRes, analyticsDRes] = await Promise.all([
      apiJson('GET', '/corporate/analytics?range=30D', { token: tokenC }),
      apiJson('GET', '/corporate/analytics?range=30D', { token: tokenD }),
    ]);
    assert(analyticsCRes.status === 403, 'INDIVIDUAL user receives 403 Forbidden on GET /api/v1/corporate/analytics');
    assert(
      analyticsDRes.status === 403,
      'AGENT_TUR_OPERATOR user receives 403 Forbidden on GET /api/v1/corporate/analytics'
    );

    // Fetch Corporate Executive Analytics for Company A (30D)
    const analyticsARes = await apiJson('GET', '/corporate/analytics?range=30D', { token: tokenA });
    const aData = analyticsARes.json?.data?.analytics;
    assert(analyticsARes.status === 200 && Boolean(aData), 'GET /api/v1/corporate/analytics returns 200 for Company A');
    assert(
      aData.meta.companyName === companyA.companyName,
      'Company A analytics header matches exact companyName'
    );
    assert(
      aData.kpis.totalBatches === 3 && aData.kpis.totalEmployeesInBatches === 3,
      'Company A sees ONLY its own 3 batches & 3 batch employees (0 leakage from Company B/Agent D/Individual C)',
      JSON.stringify({ batches: aData.kpis.totalBatches, emps: aData.kpis.totalEmployeesInBatches })
    );

    const paidA1Fee = Number(payA1Res.json?.data?.paidAmountEur || 0);
    assert(
      Math.abs(aData.kpis.netSpendEur - paidA1Fee) < 0.05 && aData.kpis.netSpendEur < 1000,
      `Company A netSpendEur (€${aData.kpis.netSpendEur}) matches exact Batch A1 fee (€${paidA1Fee}) and excludes €3000 wallet top-up & Company B spend`
    );
    assert(
      aData.documentHealth.total === 1,
      'Company A documentHealth counts ONLY Company A documents (1 uploaded)',
      `got ${aData.documentHealth.total}`
    );
    assert(
      aData.passportRadar.total === 2 &&
        aData.passportRadar.valid === 1 &&
        aData.passportRadar.critical === 1 &&
        aData.passportRadar.expired === 0,
      'Company A passportRadar counts ONLY Company A employees (2 total: 1 valid, 1 critical; 0 Company B expired leakage)',
      JSON.stringify(aData.passportRadar)
    );
    assert(
      aData.departments.length === 1 && aData.departments[0].name === 'Engineering',
      'Company A departments contains ONLY real Company A department (Engineering) — zero fake auto-seed or Company B leakage',
      JSON.stringify(aData.departments)
    );
    assert(
      aData.recentBatches.every((b) => b.code !== batchB1.code),
      'Company A recentBatches NEVER contains Company B batch codes'
    );

    // Fetch Corporate Executive Analytics for Company B (30D) — verify reverse isolation
    const analyticsBRes = await apiJson('GET', '/corporate/analytics?range=30D', { token: tokenB });
    const bData = analyticsBRes.json?.data?.analytics;
    assert(
      analyticsBRes.status === 200 &&
        bData.meta.companyName === companyB.companyName &&
        bData.kpis.totalBatches === 1 &&
        bData.kpis.totalEmployeesInBatches === 2 &&
        bData.topDestinations.every((d) => d.countryId === countryHelvetia.id) &&
        !bData.topDestinations.some((d) => d.countryId === countryNordia.id) &&
        bData.passportRadar.total === 3 &&
        bData.passportRadar.expired === 1 &&
        bData.passportRadar.valid === 0 &&
        bData.passportRadar.critical === 0 &&
        bData.passportRadar.unknown === 2 &&
        bData.departments.length === 1 &&
        bData.departments[0].name === 'Sales B' &&
        bData.documentHealth.total === 0,
      'Company B sees ONLY its own 1 batch, 2 employees, Helvetia destination, 3 directory staff (1 expired + 2 batch staff), Sales B dept & 0 Company A data',
      JSON.stringify({
        batches: bData?.kpis?.totalBatches,
        emps: bData?.kpis?.totalEmployeesInBatches,
        docs: bData?.documentHealth?.total,
        radar: bData?.passportRadar,
        depts: bData?.departments?.map((d) => d.name),
      })
    );

    // Verify all continuous time-series bucket lengths (7D, 30D, 90D, 12M, ALL) & batchStatus filters
    const [r7, r90, r12, rAll, rProc, rDraft] = await Promise.all([
      apiJson('GET', '/corporate/analytics?range=7D', { token: tokenA }),
      apiJson('GET', '/corporate/analytics?range=90D', { token: tokenA }),
      apiJson('GET', '/corporate/analytics?range=12M', { token: tokenA }),
      apiJson('GET', '/corporate/analytics?range=ALL', { token: tokenA }),
      apiJson('GET', '/corporate/analytics?range=30D&batchStatus=PROCESSING', { token: tokenA }),
      apiJson('GET', '/corporate/analytics?range=30D&batchStatus=DRAFT', { token: tokenA }),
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
      rProc.json?.data?.analytics?.kpis?.totalBatches === 1 &&
        rDraft.json?.data?.analytics?.kpis?.totalBatches === 2,
      'batchStatus=PROCESSING (1) and batchStatus=DRAFT (2) filters partition Company A batches accurately',
      JSON.stringify({
        proc: rProc.json?.data?.analytics?.kpis?.totalBatches,
        draft: rDraft.json?.data?.analytics?.kpis?.totalBatches,
      })
    );
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  } finally {
    // ------------------------------------------------------------------
    // Full Test Data & File Cleanup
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
        await prisma.corporateInvoice.deleteMany({ where: { groupBatchId: { in: cleanup.groupBatchIds } } });
        await prisma.appointment.deleteMany({ where: { groupBatchId: { in: cleanup.groupBatchIds } } });
        await prisma.groupBatch.deleteMany({ where: { id: { in: cleanup.groupBatchIds } } });
      }
      if (cleanup.userIds.length > 0) {
        await prisma.corporateInvoice.deleteMany({ where: { corporateUserId: { in: cleanup.userIds } } });
        await prisma.corporateEmployee.deleteMany({ where: { corporateUserId: { in: cleanup.userIds } } });
        await prisma.corporateDepartment.deleteMany({ where: { corporateUserId: { in: cleanup.userIds } } });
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

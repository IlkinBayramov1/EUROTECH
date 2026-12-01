/* eslint-disable no-console */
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
    docCategoryIds: [],
    dossierIds: [],
  };

  try {
    console.log('=== Admin Dossier Detail: Grouped Applicants, Documents & VCMS Forms E2E ===');

    // 1. Setup VCMS Country + Purpose + 2 Questions + 2 Required Documents
    const country = await prisma.country.create({
      data: {
        code: `G${stamp.slice(-2)}`,
        nameAz: `GroupedDetailTest ${stamp}`,
        nameEn: `GroupedDetailTest ${stamp}`,
        nameRu: `GroupedDetailTest ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(country.id);

    const visaCategory = await prisma.visaCategory.create({
      data: {
        countryId: country.id,
        code: `CAT_GD_${stamp}`,
        nameAz: 'Turizm',
        nameEn: 'Tourism',
        nameRu: 'Tourism',
        baseFee: 80,
      },
    });

    const visaType = await prisma.visaType.create({
      data: {
        countryId: country.id,
        code: `VT_GD_${stamp}`,
        nameEn: 'Short Stay',
        nameAz: 'Qisa',
        stayCategory: 'SHORT',
        defaultFeeEur: 80,
        status: 'ACTIVE',
      },
    });

    const visaPurpose = await prisma.visaPurpose.create({
      data: {
        visaTypeId: visaType.id,
        legacyVisaCategoryId: visaCategory.id,
        code: `VP_GD_${stamp}`,
        nameEn: 'Tourism',
        nameAz: 'Turizm',
        displayOrder: 1,
        status: 'ACTIVE',
      },
    });

    const qCat = await prisma.questionCategory.create({
      data: {
        visaPurposeId: visaPurpose.id,
        code: `QCAT_GD_${stamp}`,
        nameEn: 'Consular Profile',
        nameAz: 'Konsulluq Profili',
        displayOrder: 1,
        isActive: true,
      },
    });

    const gqJob = await prisma.globalQuestion.create({
      data: {
        questionCode: `Q_GD_JOB_${stamp}`,
        titleEn: 'Current Occupation',
        titleAz: 'Cari Mesguliyyet',
        officialTextEn: 'Current Occupation',
        answerType: 'TEXT',
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gqJob.id);

    const gqTrip = await prisma.globalQuestion.create({
      data: {
        questionCode: `Q_GD_TRIP_${stamp}`,
        titleEn: 'Entry Type',
        titleAz: 'Giris Novu',
        officialTextEn: 'Entry Type',
        answerType: 'SINGLE_SELECT',
        status: 'ACTIVE',
        options: {
          create: [
            { optionCode: 'SINGLE', labelEn: 'Single Entry', labelAz: 'Tek Giris', displayOrder: 1, isActive: true },
            { optionCode: 'MULTI', labelEn: 'Multiple Entries', labelAz: 'Cox Giris', displayOrder: 2, isActive: true },
          ],
        },
      },
    });
    cleanup.globalQuestionIds.push(gqTrip.id);

    const pqJob = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: visaPurpose.id,
        globalQuestionId: gqJob.id,
        categoryId: qCat.id,
        officialFormOrder: 1,
        isRequired: true,
        isActive: true,
      },
    });

    const pqTrip = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: visaPurpose.id,
        globalQuestionId: gqTrip.id,
        categoryId: qCat.id,
        officialFormOrder: 2,
        isRequired: true,
        isActive: true,
      },
    });

    const docCat = await prisma.documentCategory.create({
      data: {
        code: `DCAT_GD_${stamp}`,
        nameEn: 'Core Identity & Travel',
        nameAz: 'Esas Senedler',
        displayOrder: 1,
      },
    });
    cleanup.docCategoryIds.push(docCat.id);

    const gdPass = await prisma.globalDocument.create({
      data: {
        documentCode: `DOC_GD_PASS_${stamp}`,
        documentCategory: { connect: { id: docCat.id } },
        nameEn: 'Passport Bio Page',
        nameAz: 'Pasport Sehifesi',
        status: 'ACTIVE',
      },
    });
    cleanup.globalDocumentIds.push(gdPass.id);

    const gdHotel = await prisma.globalDocument.create({
      data: {
        documentCode: `DOC_GD_HOTEL_${stamp}`,
        documentCategory: { connect: { id: docCat.id } },
        nameEn: 'Hotel Reservation',
        nameAz: 'Otel Rezervasiyasi',
        status: 'ACTIVE',
      },
    });
    cleanup.globalDocumentIds.push(gdHotel.id);

    const pdPass = await prisma.purposeDocumentConfig.create({
      data: {
        visaPurposeId: visaPurpose.id,
        globalDocumentId: gdPass.id,
        isRequired: true,
        isActive: true,
        displayOrder: 1,
      },
    });

    const pdHotel = await prisma.purposeDocumentConfig.create({
      data: {
        visaPurposeId: visaPurpose.id,
        globalDocumentId: gdHotel.id,
        isRequired: true,
        isActive: true,
        displayOrder: 2,
      },
    });

    // 2. Create Client + Admin Users
    const clientUser = await prisma.user.create({
      data: {
        email: `gd_client_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Aysel Huseynova',
        phone: '+994501112233',
        passportNumber: `A${stamp}`,
        role: 'INDIVIDUAL',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(clientUser.id);

    const adminUser = await prisma.user.create({
      data: {
        email: `gd_admin_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Admin Examiner',
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(adminUser.id);

    const clientToken = mintToken(clientUser);
    const adminToken = mintToken(adminUser);

    // 3. Create Dossier + 2 Co-Applicants (Total 3 Applicants)
    const createRes = await apiJson('POST', '/dossiers', {
      token: clientToken,
      body: {
        portalType: 'INDIVIDUAL',
        countryId: country.id,
        visaCategoryId: visaCategory.id,
        visaTypeId: visaType.id,
        visaPurposeId: visaPurpose.id,
        primaryApplicant: {
          firstName: 'Aysel',
          lastName: 'Huseynova',
          passportNumber: `A${stamp}`,
          nationality: 'Azerbaijani',
          gender: 'FEMALE',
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
            firstName: 'Kamran',
            lastName: 'Huseynov',
            passportNumber: `K${stamp}`,
            nationality: 'Azerbaijani',
            gender: 'MALE',
            familyRole: 'SPOUSE',
          },
          {
            firstName: 'Laman',
            lastName: 'Huseynova',
            passportNumber: `L${stamp}`,
            nationality: 'Azerbaijani',
            gender: 'FEMALE',
            familyRole: 'CHILD',
          },
        ],
      },
    });
    assert(addCoRes.status === 200 && addCoRes.json?.data?.applicants?.length === 2, 'Added Spouse and Child co-applicants');
    const spouseAppId = addCoRes.json.data.applicants[0].id;
    const childAppId = addCoRes.json.data.applicants[1].id;

    // 4. Populate distinct VCMS answers & 37-point data per applicant
    const mainVcmsSave = await apiJson('PUT', `/vcms/dossiers/${dossierId}/applicants/${mainAppId}/answers`, {
      token: clientToken,
      body: {
        answers: [
          { purposeQuestionConfigId: pqJob.id, questionCode: gqJob.questionCode, valueText: 'Lead Architect' },
          { purposeQuestionConfigId: pqTrip.id, questionCode: gqTrip.questionCode, valueText: 'MULTI', selectedOptionCodes: ['MULTI'] },
        ],
      },
    });
    assert(mainVcmsSave.ok, 'Saved 2/2 VCMS answers for Main Applicant');

    const spouseVcmsSave = await apiJson('PUT', `/vcms/dossiers/${dossierId}/applicants/${spouseAppId}/answers`, {
      token: clientToken,
      body: {
        answers: [
          { purposeQuestionConfigId: pqJob.id, questionCode: gqJob.questionCode, valueText: 'Financial Analyst' },
        ],
      },
    });
    assert(spouseVcmsSave.ok, 'Saved 1/2 VCMS answers for Spouse');

    await apiJson('PATCH', `/dossiers/${dossierId}/applicants/${mainAppId}/form`, {
      token: clientToken,
      body: { formData: { employerName: 'Baku Design Studio', currentOccupation: 'Lead Architect' } },
    });
    await apiJson('PATCH', `/dossiers/${dossierId}/applicants/${spouseAppId}/form`, {
      token: clientToken,
      body: { formData: { employerName: 'Caspian Capital', currentOccupation: 'Financial Analyst' } },
    });

    // 5. Create distinct uploaded documents per applicant + 1 shared family doc + 1 unassigned doc
    await prisma.applicantDocument.createMany({
      data: [
        {
          dossierId,
          applicantId: mainAppId,
          purposeDocumentConfigId: pdPass.id,
          globalDocumentCode: gdPass.documentCode,
          requiredDocumentType: gdPass.documentCode,
          fileUrl: `/uploads/test_main_pass_${stamp}.pdf`,
          fileName: `aysel_passport_${stamp}.pdf`,
          fileSize: 120000,
          isMandatory: true,
          isSharedWithFamily: false,
          status: 'VERIFIED',
        },
        {
          dossierId,
          applicantId: mainAppId,
          purposeDocumentConfigId: pdHotel.id,
          globalDocumentCode: gdHotel.documentCode,
          requiredDocumentType: gdHotel.documentCode,
          fileUrl: `/uploads/test_shared_hotel_${stamp}.pdf`,
          fileName: `family_hotel_voucher_${stamp}.pdf`,
          fileSize: 95000,
          isMandatory: true,
          isSharedWithFamily: true,
          status: 'PENDING',
        },
        {
          dossierId,
          applicantId: spouseAppId,
          purposeDocumentConfigId: pdPass.id,
          globalDocumentCode: gdPass.documentCode,
          requiredDocumentType: gdPass.documentCode,
          fileUrl: `/uploads/test_spouse_pass_${stamp}.pdf`,
          fileName: `kamran_passport_${stamp}.pdf`,
          fileSize: 110000,
          isMandatory: true,
          isSharedWithFamily: false,
          status: 'NEEDS_CORRECTION',
          operatorNotes: 'Blur on MRZ zone',
        },
        {
          dossierId,
          applicantId: null,
          requiredDocumentType: 'CONSOLIDATED_PAYMENT_RECEIPT',
          fileUrl: `/uploads/test_unassigned_${stamp}.pdf`,
          fileName: `group_receipt_${stamp}.pdf`,
          fileSize: 55000,
          isMandatory: false,
          isSharedWithFamily: false,
          status: 'PENDING',
        },
      ],
    });

    // 6. Fetch Dossier Detail as Admin & assert complete per-applicant grouping
    const detailRes = await apiJson('GET', `/dossiers/${dossierId}`, { token: adminToken });
    assert(detailRes.status === 200 && detailRes.json?.data?.dossier, 'GET /dossiers/:id returned 200 for Admin');
    const detail = detailRes.json.data.dossier;

    assert(detail.applicants.length === 3, 'All 3 applicants returned in dossier detail');
    assert(
      detail.applicants[0].id === mainAppId &&
        detail.applicants[1].id === spouseAppId &&
        detail.applicants[2].id === childAppId,
      'Applicants strictly ordered Main -> Spouse -> Child'
    );

    // VCMS schema resolved once at dossier level
    assert(
      detail.vcmsSchema &&
        detail.vcmsSchema.purposeId === visaPurpose.id &&
        detail.vcmsSchema.questions.length === 2 &&
        detail.vcmsSchema.documents.length === 2,
      'dossier.vcmsSchema resolved once with 2 active questions and 2 active documents'
    );

    // Document accounting & zero drop / zero duplication
    assert(detail.documents.length === 4, 'Backward-compatible dossier.documents has all 4 documents');
    assert(
      Array.isArray(detail.unassignedDocuments) && detail.unassignedDocuments.length === 1 && detail.unassignedDocuments[0].applicantId === null,
      'dossier.unassignedDocuments captures the 1 dossier-level unassigned document'
    );

    const [aMain, aSpouse, aChild] = detail.applicants;
    const totalAccounted =
      aMain.documents.length + aSpouse.documents.length + aChild.documents.length + detail.unassignedDocuments.length;
    assert(
      totalAccounted === detail.documents.length,
      `Zero dropped or duplicated documents (${totalAccounted} === ${detail.documents.length})`
    );

    // Main Applicant assertions
    assert(
      aMain.documents.length === 2 &&
        aMain.documents.every((d) => d.applicantId === mainAppId) &&
        aMain.documentStats.total === 2 &&
        aMain.documentStats.verified === 1 &&
        aMain.documentStats.pending === 1,
      'Main Applicant has exact 2 own documents and accurate documentStats'
    );
    assert(
      aMain.vcmsProgress?.answeredVisibleQuestions === 2 &&
        aMain.vcmsProgress?.totalVisibleQuestions === 2 &&
        aMain.vcmsProgress?.progressPct === 100 &&
        aMain.vcmsAnswersByCode?.[gqJob.questionCode]?.valueText === 'Lead Architect',
      'Main Applicant VCMS progress is 2/2 (100%) with isolated answers'
    );
    assert(
      aMain.requiredDocuments.length === 2 && aMain.requiredDocuments.every((rd) => rd.isUploaded && rd.isSatisfied),
      'Main Applicant requiredDocuments shows both mandatory docs uploaded & satisfied'
    );

    // Spouse assertions
    assert(
      aSpouse.documents.length === 1 &&
        aSpouse.documents[0].applicantId === spouseAppId &&
        aSpouse.documentStats.total === 1 &&
        aSpouse.documentStats.needsCorrection === 1,
      'Spouse has exact 1 own document (NEEDS_CORRECTION) with zero leakage from Main Applicant'
    );
    assert(
      aSpouse.vcmsProgress?.answeredVisibleQuestions === 1 &&
        aSpouse.vcmsProgress?.totalVisibleQuestions === 2 &&
        aSpouse.vcmsProgress?.progressPct === 50 &&
        aSpouse.vcmsAnswersByCode?.[gqJob.questionCode]?.valueText === 'Financial Analyst' &&
        !aSpouse.vcmsAnswersByCode?.[gqTrip.questionCode],
      'Spouse VCMS progress is 1/2 (50%) with zero leakage from Main Applicant'
    );
    const spouseHotelReq = aSpouse.requiredDocuments.find((rd) => rd.documentCode === gdHotel.documentCode);
    const spousePassReq = aSpouse.requiredDocuments.find((rd) => rd.documentCode === gdPass.documentCode);
    assert(
      Boolean(spousePassReq?.isUploaded) &&
        spouseHotelReq?.isUploaded === false &&
        spouseHotelReq?.coveredBySharedDocument === true &&
        spouseHotelReq?.isSatisfied === true,
      'Spouse requiredDocuments recognizes own passport AND shared family hotel voucher coverage'
    );

    // Child assertions
    assert(
      aChild.documents.length === 0 && aChild.documentStats.total === 0,
      'Child has 0 own documents with zero leakage'
    );
    assert(
      aChild.vcmsProgress?.answeredVisibleQuestions === 0 && aChild.vcmsProgress?.progressPct === 0,
      'Child VCMS progress is 0/2 (0%)'
    );
    const childPassReq = aChild.requiredDocuments.find((rd) => rd.documentCode === gdPass.documentCode);
    const childHotelReq = aChild.requiredDocuments.find((rd) => rd.documentCode === gdHotel.documentCode);
    assert(
      childPassReq?.isSatisfied === false &&
        childHotelReq?.coveredBySharedDocument === true &&
        childHotelReq?.isSatisfied === true,
      'Child requiredDocuments flags missing mandatory Passport while accepting shared Hotel voucher'
    );

    // 7. Isolated Admin edit on Spouse must NOT touch Main Applicant or Child
    const adminEditVcms = await apiJson('PUT', `/vcms/dossiers/${dossierId}/applicants/${spouseAppId}/answers`, {
      token: adminToken,
      body: {
        answers: [
          { purposeQuestionConfigId: pqJob.id, questionCode: gqJob.questionCode, valueText: 'Senior Financial Analyst' },
          { purposeQuestionConfigId: pqTrip.id, questionCode: gqTrip.questionCode, valueText: 'SINGLE', selectedOptionCodes: ['SINGLE'] },
        ],
      },
    });
    const adminEdit37 = await apiJson('PATCH', `/dossiers/${dossierId}/applicants/${spouseAppId}/form`, {
      token: adminToken,
      body: { formData: { employerName: 'Caspian Capital Updated', currentOccupation: 'Senior Financial Analyst' } },
    });
    assert(adminEditVcms.ok && adminEdit37.ok, 'Admin edited Spouse VCMS answers and 37-point form');

    const refreshedRes = await apiJson('GET', `/dossiers/${dossierId}`, { token: adminToken });
    const [rMain, rSpouse, rChild] = refreshedRes.json.data.dossier.applicants;
    assert(
      rSpouse.vcmsProgress?.progressPct === 100 &&
        rSpouse.vcmsAnswersByCode?.[gqJob.questionCode]?.valueText === 'Senior Financial Analyst' &&
        rSpouse.formDataJson?.employerName === 'Caspian Capital Updated',
      'Spouse updated cleanly to 100% progress and updated employer'
    );
    assert(
      rMain.vcmsAnswersByCode?.[gqJob.questionCode]?.valueText === 'Lead Architect' &&
        rMain.formDataJson?.employerName === 'Baku Design Studio' &&
        rChild.vcmsProgress?.progressPct === 0,
      'Main Applicant and Child remained 100% isolated and untouched after Spouse edit'
    );
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  } finally {
    console.log('Cleaning up synthetic test data...');
    for (const dId of cleanup.dossierIds) {
      await prisma.dossier.delete({ where: { id: dId } }).catch(() => {});
    }
    for (const cId of cleanup.countryIds) {
      await prisma.country.delete({ where: { id: cId } }).catch(() => {});
    }
    for (const qId of cleanup.globalQuestionIds) {
      await prisma.globalQuestion.delete({ where: { id: qId } }).catch(() => {});
    }
    for (const gdId of cleanup.globalDocumentIds) {
      await prisma.globalDocument.delete({ where: { id: gdId } }).catch(() => {});
    }
    for (const dcId of cleanup.docCategoryIds) {
      await prisma.documentCategory.delete({ where: { id: dcId } }).catch(() => {});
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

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
    dossierIds: [],
  };

  try {
    console.log('=== Admin All Dossiers: Main Applicant vs Co-Applicant Order & Input Isolation E2E ===');

    // 1. Setup Custom VCMS Country + 1 Question
    const country = await prisma.country.create({
      data: {
        code: `P${stamp.slice(-2)}`,
        nameAz: `PrimaryOrderTest ${stamp}`,
        nameEn: `PrimaryOrderTest ${stamp}`,
        nameRu: `PrimaryOrderTest ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(country.id);

    const visaCategory = await prisma.visaCategory.create({
      data: {
        countryId: country.id,
        code: `CAT_PO_${stamp}`,
        nameAz: 'Turizm',
        nameEn: 'Tourism',
        nameRu: 'Tourism',
        baseFee: 80,
      },
    });

    const visaType = await prisma.visaType.create({
      data: {
        countryId: country.id,
        code: `VT_PO_${stamp}`,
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
        code: `VP_PO_${stamp}`,
        nameEn: 'Tourism',
        nameAz: 'Turizm',
        displayOrder: 1,
        status: 'ACTIVE',
      },
    });

    const qCat = await prisma.questionCategory.create({
      data: {
        visaPurposeId: visaPurpose.id,
        code: `QCAT_PO_${stamp}`,
        nameEn: 'Personal',
        nameAz: 'Sexsi',
        displayOrder: 1,
        isActive: true,
      },
    });

    const gqJob = await prisma.globalQuestion.create({
      data: {
        questionCode: `Q_PO_JOB_${stamp}`,
        titleEn: 'Applicant Profession',
        titleAz: 'Pese',
        officialTextEn: 'Applicant Profession',
        officialTextAz: 'Pese',
        answerType: 'TEXT',
        schengenPdfFieldKey: 'currentOccupation',
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gqJob.id);

    const pqJob = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: visaPurpose.id,
        globalQuestionId: gqJob.id,
        categoryId: qCat.id,
        isRequired: false,
        isActive: true,
        officialFormOrder: 1,
      },
    });

    // 2. Create Admin User + Individual Client User
    const adminUser = await prisma.user.create({
      data: {
        email: `admin_po_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy',
        fullName: 'Admin Examiner',
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
        isVerified: true,
      },
    });
    cleanup.userIds.push(adminUser.id);

    const clientUser = await prisma.user.create({
      data: {
        email: `client_po_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy',
        fullName: 'Aynur MainOwner',
        phone: '+994501234567',
        passportNumber: `MAIN${stamp}`,
        role: 'INDIVIDUAL',
        accountStatus: 'ACTIVE',
        isVerified: true,
      },
    });
    cleanup.userIds.push(clientUser.id);

    const adminToken = mintToken(adminUser);
    const clientToken = mintToken(clientUser);

    // 3. Create INDIVIDUAL Dossier via API -> Main Applicant created automatically
    const createRes = await apiJson('POST', '/dossiers', {
      token: clientToken,
      body: {
        portalType: 'INDIVIDUAL',
        countryId: country.id,
        visaCategoryId: visaCategory.id,
        visaTypeId: visaType.id,
        visaPurposeId: visaPurpose.id,
        primaryApplicant: {
          firstName: 'Aynur',
          lastName: 'MainOwner',
          passportNumber: `MAIN${stamp}`,
          nationality: 'AZ',
        },
      },
    });
    assert(createRes.status === 201, 'Client creates INDIVIDUAL dossier with Main Applicant', JSON.stringify(createRes.json));
    const dossier = createRes.json?.data?.dossier;
    if (dossier?.id) cleanup.dossierIds.push(dossier.id);

    const mainApplicant = dossier?.applicants?.[0];
    assert(
      mainApplicant?.firstName === 'Aynur' &&
        mainApplicant?.familyRole === 'PRIMARY' &&
        mainApplicant?.displayOrder === 0,
      'Main Applicant has familyRole=PRIMARY and displayOrder=0',
      JSON.stringify(mainApplicant)
    );

    // 4. Add Co-Applicant #1 WITHOUT passing familyRole (exact bug scenario from ClientApplication.tsx)
    //    AND Co-Applicant #2 deliberately passing familyRole='PRIMARY' (must be rejected/sanitized to OTHER!)
    const addCoRes = await apiJson('POST', `/dossiers/${dossier.id}/applicants`, {
      token: clientToken,
      body: {
        applicants: [
          {
            firstName: 'Zaur',
            lastName: 'CoNoRole',
            passportNumber: `CO1${stamp}`,
          },
          {
            firstName: 'Nigar',
            lastName: 'CoSpoofPrimary',
            passportNumber: `CO2${stamp}`,
            familyRole: 'PRIMARY',
          },
        ],
      },
    });
    assert(
      addCoRes.status === 200 || addCoRes.status === 201,
      'Adding Co-Applicants via POST /dossiers/:id/applicants succeeds',
      JSON.stringify(addCoRes.json)
    );
    const addedList = addCoRes.json?.data?.applicants || [];
    const co1 = addedList[0];
    const co2 = addedList[1];
    assert(
      co1?.familyRole === 'OTHER' && co1?.displayOrder === 1,
      'Co-Applicant without familyRole is forced to OTHER & displayOrder=1 (NEVER PRIMARY)',
      JSON.stringify(co1)
    );
    assert(
      co2?.familyRole === 'OTHER' && co2?.displayOrder === 2,
      'Co-Applicant attempting familyRole=PRIMARY is forced to OTHER & displayOrder=2',
      JSON.stringify(co2)
    );

    // 5. Deliberately insert a Co-Applicant #3 with a lexicographically SMALLER UUID ('00000000-...')
    //    to prove UUID alphabetical order can NEVER beat Main Applicant anywhere!
    const lowUuid = `00000000-0000-4000-8000-000000${stamp}`;
    const coLowUuid = await prisma.applicant.create({
      data: {
        id: lowUuid,
        dossierId: dossier.id,
        firstName: 'LowUuid',
        lastName: 'CoApplicant',
        passportNumber: `LOW${stamp}`,
        familyRole: 'SPOUSE',
        displayOrder: 3,
        formDataJson: {
          firstName: 'LowUuid',
          lastName: 'CoApplicant',
          passportNumber: `LOW${stamp}`,
        },
      },
    });

    // 6. Verify ALL read endpoints return Main Applicant ('Aynur MainOwner') at index [0]!
    const [adminListRes, adminDetailRes, myDossiersRes, primaryDetailsRes] = await Promise.all([
      apiJson('GET', `/admin/dossiers?search=${encodeURIComponent(dossier.dossierNumber)}`, { token: adminToken }),
      apiJson('GET', `/dossiers/${dossier.id}`, { token: adminToken }),
      apiJson('GET', '/dossiers/my', { token: clientToken }),
      apiJson('GET', `/dossiers/${dossier.id}/applicants/primary`, { token: adminToken }),
    ]);

    const adminListDossier = (adminListRes.json?.data?.dossiers || []).find((d) => d.id === dossier.id);
    assert(
      adminListRes.status === 200 &&
        adminListDossier?.applicants?.[0]?.id === mainApplicant.id &&
        adminListDossier?.applicants?.[0]?.firstName === 'Aynur',
      'GET /api/v1/admin/dossiers returns Main Applicant at applicants[0] (even when Co-Applicant UUID starts with 00000000)',
      JSON.stringify(adminListDossier?.applicants?.map((a) => ({ id: a.id.slice(0, 8), name: a.firstName, role: a.familyRole, ord: a.displayOrder })))
    );

    const detailApps = adminDetailRes.json?.data?.dossier?.applicants || [];
    assert(
      adminDetailRes.status === 200 &&
        detailApps.length === 4 &&
        detailApps[0]?.id === mainApplicant.id &&
        detailApps[1]?.id === co1.id &&
        detailApps[2]?.id === co2.id &&
        detailApps[3]?.id === coLowUuid.id,
      'GET /api/v1/dossiers/:id preserves exact [Main, Co1, Co2, LowUuidCo] order',
      JSON.stringify(detailApps.map((a) => ({ id: a.id.slice(0, 8), name: a.firstName, role: a.familyRole, ord: a.displayOrder })))
    );

    const myDossier = (myDossiersRes.json?.data?.dossiers || []).find((d) => d.id === dossier.id);
    assert(
      myDossier?.applicants?.[0]?.id === mainApplicant.id,
      'GET /api/v1/dossiers/my returns Main Applicant at applicants[0]'
    );

    assert(
      primaryDetailsRes.status === 200 &&
        primaryDetailsRes.json?.data?.applicant?.id === mainApplicant.id,
      'GET /api/v1/dossiers/:id/applicants/primary resolves true Main Applicant (not 00000000 Co-Applicant)'
    );

    // 7. Verify Admin All Dossiers Search finds dossier by BOTH Main Applicant AND Co-Applicant name/passport
    const [searchByCoName, searchByCoPass] = await Promise.all([
      apiJson('GET', `/admin/dossiers?search=${encodeURIComponent('CoNoRole')}`, { token: adminToken }),
      apiJson('GET', `/admin/dossiers?search=${encodeURIComponent(`LOW${stamp}`)}`, { token: adminToken }),
    ]);
    assert(
      (searchByCoName.json?.data?.dossiers || []).some((d) => d.id === dossier.id) &&
        (searchByCoPass.json?.data?.dossiers || []).some((d) => d.id === dossier.id),
      'GET /api/v1/admin/dossiers?search=... matches by Co-Applicant surname & passport while still displaying Main Applicant first'
    );

    // 8. Verify Editing Co-Applicant (even Low-UUID one) NEVER overwrites Main User's fullName/phone!
    const editCoRes = await apiJson('PATCH', `/dossiers/${dossier.id}/applicants/${coLowUuid.id}/form`, {
      token: adminToken,
      body: {
        firstName: 'LowUuidEdited',
        lastName: 'SpouseEdited',
        phone: '+994559998877',
      },
    });
    assert(editCoRes.status === 200, 'Admin updates Low-UUID Co-Applicant form inputs successfully');

    const userAfterCoEdit = await prisma.user.findUnique({ where: { id: clientUser.id } });
    assert(
      userAfterCoEdit?.fullName === 'Aynur MainOwner' && userAfterCoEdit?.phone === '+994501234567',
      'Editing Co-Applicant does NOT overwrite account owner User.fullName or User.phone',
      JSON.stringify({ fullName: userAfterCoEdit?.fullName, phone: userAfterCoEdit?.phone })
    );

    // 9. Verify VCMS Answers Isolation between Main Applicant and Co-Applicant
    const saveVcmsMain = await apiJson('PUT', `/vcms/dossiers/${dossier.id}/applicants/${mainApplicant.id}/answers`, {
      token: adminToken,
      body: {
        answers: [{ purposeQuestionConfigId: pqJob.id, questionCode: gqJob.questionCode, valueText: 'Senior Architect' }],
      },
    });
    const saveVcmsCo = await apiJson('PUT', `/vcms/dossiers/${dossier.id}/applicants/${coLowUuid.id}/answers`, {
      token: adminToken,
      body: {
        answers: [{ purposeQuestionConfigId: pqJob.id, questionCode: gqJob.questionCode, valueText: 'Dental Surgeon' }],
      },
    });
    assert(
      saveVcmsMain.status === 200 && saveVcmsCo.status === 200,
      'PUT /vcms/.../answers saves separate VCMS answers for Main & Co-Applicant'
    );

    const [vcmsMainRes, vcmsCoRes] = await Promise.all([
      apiJson('GET', `/vcms/dossiers/${dossier.id}/applicants/${mainApplicant.id}/answers`, { token: adminToken }),
      apiJson('GET', `/vcms/dossiers/${dossier.id}/applicants/${coLowUuid.id}/answers`, { token: adminToken }),
    ]);
    const mainJob = vcmsMainRes.json?.data?.savedAnswers?.[0]?.valueText;
    const coJob = vcmsCoRes.json?.data?.savedAnswers?.[0]?.valueText;
    assert(
      mainJob === 'Senior Architect' && coJob === 'Dental Surgeon',
      'VCMS answers stay 100% isolated per applicant (Main=Senior Architect, Co=Dental Surgeon)',
      JSON.stringify({ mainJob, coJob })
    );

    // 10. Verify deleteApplicant blocks deleting Main Applicant (400) and allows deleting Low-UUID Co-Applicant (200)
    const delMainRes = await apiJson('DELETE', `/dossiers/${dossier.id}/applicants/${mainApplicant.id}`, {
      token: adminToken,
    });
    assert(
      delMainRes.status === 400,
      'DELETE Main Applicant is blocked with 400 even when a Co-Applicant has a smaller UUID',
      `status=${delMainRes.status}`
    );

    const delCoRes = await apiJson('DELETE', `/dossiers/${dossier.id}/applicants/${coLowUuid.id}`, {
      token: adminToken,
    });
    assert(
      delCoRes.status === 200,
      'DELETE Low-UUID Co-Applicant succeeds with 200',
      `status=${delCoRes.status}`
    );
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  } finally {
    try {
      if (cleanup.dossierIds.length > 0) {
        await prisma.applicantQuestionAnswer.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.applicantDocument.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.additionalService.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.dossierStatusHistory.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.transaction.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.applicant.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.dossier.deleteMany({ where: { id: { in: cleanup.dossierIds } } });
      }
      if (cleanup.userIds.length > 0) {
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
    } catch (cleanErr) {
      console.warn('[CLEANUP WARN]', cleanErr.message);
    }

    await prisma.$disconnect();
    console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

run();

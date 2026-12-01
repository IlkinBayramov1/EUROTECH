/* eslint-disable no-console */
const prisma = require('../config/db');
const vcmsService = require('../modules/vcms/services/vcms.service');
const dossierApplicantService = require('../modules/dossier/services/dossierApplicant.service');
const dossierLifecycleService = require('../modules/dossier/services/dossierLifecycle.service');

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

async function run() {
  const stamp = Date.now().toString().slice(-6);
  const cleanup = {
    dossierIds: [],
    countryIds: [],
    globalQuestionIds: [],
    userIds: [],
  };

  try {
    console.log('=== Client Portal Applications: VCMS-Only Questions E2E Verification ===');

    // 1. Create isolated test user
    const user = await prisma.user.create({
      data: {
        email: `vcms_only_e2e_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy_password',
        fullName: 'Test Applicant',
        role: 'INDIVIDUAL',
        isVerified: true,
      },
    });
    cleanup.userIds.push(user.id);

    // 2. Create Country Alpha + VisaType + Purpose + VisaCategory
    const countryAlpha = await prisma.country.create({
      data: {
        code: `A${stamp.slice(-2)}`,
        nameAz: `Alpha Test ${stamp}`,
        nameEn: `Alpha Test ${stamp}`,
        nameRu: `Alpha Test ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(countryAlpha.id);

    const visaTypeAlpha = await prisma.visaType.create({
      data: {
        countryId: countryAlpha.id,
        code: `ALPHA_SHORT_${stamp}`,
        nameEn: 'Alpha Short Stay',
        nameAz: 'Alpha Qisa Muddet',
        stayCategory: 'SHORT',
        status: 'ACTIVE',
      },
    });

    const purposeAlpha = await prisma.visaPurpose.create({
      data: {
        visaTypeId: visaTypeAlpha.id,
        code: `ALPHA_TOUR_${stamp}`,
        nameEn: 'Alpha Tourism',
        nameAz: 'Alpha Turizm',
        status: 'ACTIVE',
      },
    });

    const visaCategoryAlpha = await prisma.visaCategory.create({
      data: {
        countryId: countryAlpha.id,
        code: `CAT_A_${stamp}`,
        nameAz: 'Alpha Turizm',
        nameEn: 'Alpha Tourism',
        nameRu: 'Alpha Tourism',
        baseFee: 80,
      },
    });

    // 3. Create Country Beta + VisaType + Purpose + VisaCategory
    const countryBeta = await prisma.country.create({
      data: {
        code: `B${stamp.slice(-2)}`,
        nameAz: `Beta Test ${stamp}`,
        nameEn: `Beta Test ${stamp}`,
        nameRu: `Beta Test ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(countryBeta.id);

    const visaTypeBeta = await prisma.visaType.create({
      data: {
        countryId: countryBeta.id,
        code: `BETA_WORK_${stamp}`,
        nameEn: 'Beta National Work',
        nameAz: 'Beta Milli Is',
        stayCategory: 'LONG',
        status: 'ACTIVE',
      },
    });

    const purposeBeta = await prisma.visaPurpose.create({
      data: {
        visaTypeId: visaTypeBeta.id,
        code: `BETA_EMP_${stamp}`,
        nameEn: 'Beta Employment',
        nameAz: 'Beta Mesgulluq',
        status: 'ACTIVE',
      },
    });

    const visaCategoryBeta = await prisma.visaCategory.create({
      data: {
        countryId: countryBeta.id,
        code: `CAT_B_${stamp}`,
        nameAz: 'Beta Is',
        nameEn: 'Beta Work',
        nameRu: 'Beta Work',
        baseFee: 120,
      },
    });

    // 4. Create custom categories on Alpha (2 active + 1 inactive) & 1 active on Beta
    const catAlphaId = await prisma.questionCategory.create({
      data: {
        visaPurposeId: purposeAlpha.id,
        code: `ALPHA_IDENTITY_${stamp}`,
        nameEn: 'Alpha Identity',
        nameAz: 'Alpha Sexsiyyet',
        displayOrder: 1,
        isActive: true,
      },
    });

    const catAlphaTravel = await prisma.questionCategory.create({
      data: {
        visaPurposeId: purposeAlpha.id,
        code: `ALPHA_TRAVEL_${stamp}`,
        nameEn: 'Alpha Travel Details',
        nameAz: 'Alpha Seyahet',
        displayOrder: 2,
        isActive: true,
      },
    });

    const catAlphaInactive = await prisma.questionCategory.create({
      data: {
        visaPurposeId: purposeAlpha.id,
        code: `ALPHA_HIDDEN_${stamp}`,
        nameEn: 'Alpha Deactivated Section',
        nameAz: 'Alpha Deaktiv',
        displayOrder: 3,
        isActive: false,
      },
    });

    const catBetaOnly = await prisma.questionCategory.create({
      data: {
        visaPurposeId: purposeBeta.id,
        code: `BETA_ONLY_${stamp}`,
        nameEn: 'Beta Exclusive Section',
        nameAz: 'Beta Xususi',
        displayOrder: 1,
        isActive: true,
      },
    });

    // 5. Create Global Questions & Attach to Alpha / Beta
    const gFirstName = await prisma.globalQuestion.create({
      data: {
        questionCode: `QA_FN_${stamp}`,
        titleEn: 'Applicant Given Name',
        officialTextEn: 'Enter your given name as shown in passport',
        answerType: 'TEXT',
        schengenPdfFieldKey: 'firstName',
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gFirstName.id);

    const gGender = await prisma.globalQuestion.create({
      data: {
        questionCode: `QA_GEN_${stamp}`,
        titleEn: 'Applicant Gender',
        officialTextEn: 'Select gender',
        answerType: 'SINGLE_SELECT',
        schengenPdfFieldKey: 'gender',
        status: 'ACTIVE',
        options: {
          create: [
            { optionCode: `OPT_M_${stamp}`, labelEn: 'Male', displayOrder: 1 },
            { optionCode: `OPT_F_${stamp}`, labelEn: 'Female', displayOrder: 2 },
          ],
        },
      },
    });
    cleanup.globalQuestionIds.push(gGender.id);

    const gMulti = await prisma.globalQuestion.create({
      data: {
        questionCode: `QA_LANG_${stamp}`,
        titleEn: 'Spoken Languages',
        officialTextEn: 'Select all spoken languages',
        answerType: 'MULTIPLE_SELECT',
        status: 'ACTIVE',
        options: {
          create: [
            { optionCode: `OPT_EN_${stamp}`, labelEn: 'English', displayOrder: 1 },
            { optionCode: `OPT_AZ_${stamp}`, labelEn: 'Azerbaijani', displayOrder: 2 },
          ],
        },
      },
    });
    cleanup.globalQuestionIds.push(gMulti.id);

    const gRepeater = await prisma.globalQuestion.create({
      data: {
        questionCode: `QA_TRIPS_${stamp}`,
        titleEn: 'Previous Trips',
        officialTextEn: 'List previous international trips',
        answerType: 'REPEATER',
        isRepeatable: true,
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gRepeater.id);

    const gCond = await prisma.globalQuestion.create({
      data: {
        questionCode: `QA_COND_${stamp}`,
        titleEn: 'Maiden Name Verification',
        officialTextEn: 'Provide maiden surname if applicable',
        answerType: 'TEXT',
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gCond.id);

    const gInactiveCfg = await prisma.globalQuestion.create({
      data: {
        questionCode: `QA_OFF_${stamp}`,
        titleEn: 'Disabled Question',
        officialTextEn: 'Must not show to clients',
        answerType: 'TEXT',
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gInactiveCfg.id);

    const gInactiveCatQ = await prisma.globalQuestion.create({
      data: {
        questionCode: `QA_CATOFF_${stamp}`,
        titleEn: 'Question Inside Disabled Category',
        officialTextEn: 'Must not show to clients',
        answerType: 'TEXT',
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gInactiveCatQ.id);

    const gBeta = await prisma.globalQuestion.create({
      data: {
        questionCode: `QB_WORK_${stamp}`,
        titleEn: 'Beta Work Permit Code',
        officialTextEn: 'Enter Beta work permit number',
        answerType: 'TEXT',
        status: 'ACTIVE',
      },
    });
    cleanup.globalQuestionIds.push(gBeta.id);

    const cfgFirstName = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeAlpha.id,
        categoryId: catAlphaId.id,
        globalQuestionId: gFirstName.id,
        isRequired: true,
        officialFormOrder: 1,
        isActive: true,
      },
    });

    const cfgGender = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeAlpha.id,
        categoryId: catAlphaId.id,
        globalQuestionId: gGender.id,
        isRequired: true,
        officialFormOrder: 2,
        isActive: true,
      },
    });

    const cfgMulti = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeAlpha.id,
        categoryId: catAlphaTravel.id,
        globalQuestionId: gMulti.id,
        isRequired: true,
        officialFormOrder: 3,
        isActive: true,
      },
    });

    const cfgRepeater = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeAlpha.id,
        categoryId: catAlphaTravel.id,
        globalQuestionId: gRepeater.id,
        isRequired: false,
        officialFormOrder: 4,
        isActive: true,
      },
    });

    const cfgCond = await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeAlpha.id,
        categoryId: catAlphaTravel.id,
        globalQuestionId: gCond.id,
        isRequired: false,
        officialFormOrder: 5,
        isActive: true,
        conditions: {
          create: [
            {
              groupOperator: 'AND',
              action: 'SHOW_AND_REQUIRE',
              triggerQuestionCode: gGender.questionCode,
              comparator: 'EQUALS',
              triggerValue: `OPT_F_${stamp}`,
              displayOrder: 1,
            },
          ],
        },
      },
    });

    // Deactivated config inside active category
    await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeAlpha.id,
        categoryId: catAlphaId.id,
        globalQuestionId: gInactiveCfg.id,
        isRequired: false,
        officialFormOrder: 6,
        isActive: false,
      },
    });

    // Active config inside deactivated category
    await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeAlpha.id,
        categoryId: catAlphaInactive.id,
        globalQuestionId: gInactiveCatQ.id,
        isRequired: false,
        officialFormOrder: 7,
        isActive: true,
      },
    });

    // Beta config
    await prisma.purposeQuestionConfig.create({
      data: {
        visaPurposeId: purposeBeta.id,
        categoryId: catBetaOnly.id,
        globalQuestionId: gBeta.id,
        isRequired: true,
        officialFormOrder: 1,
        isActive: true,
      },
    });

    // 6. Create Dossiers & Applicants for Alpha and Beta
    const dossierAlpha = await prisma.dossier.create({
      data: {
        dossierNumber: `E2E-A-${stamp}`,
        userId: user.id,
        countryId: countryAlpha.id,
        visaCategoryId: visaCategoryAlpha.id,
        visaTypeId: visaTypeAlpha.id,
        visaPurposeId: purposeAlpha.id,
        portalType: 'INDIVIDUAL',
        totalAmount: 80,
      },
    });
    cleanup.dossierIds.push(dossierAlpha.id);

    const applicantAlpha = await prisma.applicant.create({
      data: {
        dossierId: dossierAlpha.id,
        firstName: 'Initial',
        lastName: 'User',
        passportNumber: 'P0000001',
        nationality: 'AZ',
        gender: 'MALE',
        familyRole: 'PRIMARY',
        formDataJson: {},
      },
    });

    const dossierBeta = await prisma.dossier.create({
      data: {
        dossierNumber: `E2E-B-${stamp}`,
        userId: user.id,
        countryId: countryBeta.id,
        visaCategoryId: visaCategoryBeta.id,
        visaTypeId: visaTypeBeta.id,
        visaPurposeId: purposeBeta.id,
        portalType: 'INDIVIDUAL',
        totalAmount: 120,
      },
    });
    cleanup.dossierIds.push(dossierBeta.id);

    const applicantBeta = await prisma.applicant.create({
      data: {
        dossierId: dossierBeta.id,
        firstName: 'Beta',
        lastName: 'Applicant',
        passportNumber: 'P0000002',
        nationality: 'AZ',
        gender: 'MALE',
        familyRole: 'PRIMARY',
        formDataJson: {},
      },
    });

    // =========================================================================
    // TEST 1: Customer Schema Only Returns Active Country Categories & Questions
    // =========================================================================
    const initialAlpha = await vcmsService.getApplicantAnswersAndSchema({
      dossierId: dossierAlpha.id,
      applicantId: applicantAlpha.id,
    });
    const alphaCatNames = (initialAlpha.schema?.categories || []).map((c) => c.nameEn);
    const alphaQCodes = (initialAlpha.schema?.questions || []).map((q) => q.questionCode);

    assert(
      alphaCatNames.length === 2 &&
        alphaCatNames[0] === 'Alpha Identity' &&
        alphaCatNames[1] === 'Alpha Travel Details',
      'T1.1 Customer schema returns ONLY the 2 active country categories in order',
      `Got: ${JSON.stringify(alphaCatNames)}`
    );
    assert(
      alphaQCodes.length === 5 &&
        !alphaQCodes.includes(gInactiveCfg.questionCode) &&
        !alphaQCodes.includes(gInactiveCatQ.questionCode) &&
        !alphaQCodes.includes(gBeta.questionCode),
      'T1.2 Customer schema excludes deactivated questions, deactivated categories, and other countries',
      `Got: ${JSON.stringify(alphaQCodes)}`
    );

    // =========================================================================
    // TEST 2: Admin Workspace Retains Deactivated Items for Management
    // =========================================================================
    const adminWs = await vcmsService.getPurposeWorkspace(purposeAlpha.id);
    assert(
      adminWs.categories.length === 3 && adminWs.questions.length === 7,
      'T2 Admin getPurposeWorkspace preserves inactive categories & questions for admin control',
      `Got cats=${adminWs.categories.length}, qs=${adminWs.questions.length}`
    );

    // =========================================================================
    // TEST 3: Initial Progress Respects Conditional Visibility (Hidden Q_COND excluded)
    // =========================================================================
    const condQInitial = initialAlpha.schema.questions.find((q) => q.questionCode === gCond.questionCode);
    assert(
      condQInitial && condQInitial.evaluatedVisibility === false,
      'T3.1 Conditional question is initially hidden when trigger is unanswered'
    );
    assert(
      initialAlpha.progress.totalVisibleQuestions === 4 &&
        initialAlpha.progress.answeredVisibleQuestions === 0 &&
        initialAlpha.progress.progressPct === 0,
      'T3.2 Initial VCMS progress excludes hidden conditional questions (0/4 = 0%)',
      `Got: ${JSON.stringify(initialAlpha.progress)}`
    );

    // =========================================================================
    // TEST 4: Save TEXT, SINGLE_SELECT, MULTIPLE_SELECT (1 item), REPEATER + Sync
    // =========================================================================
    const saveRes = await vcmsService.saveApplicantQuestionAnswers({
      dossierId: dossierAlpha.id,
      applicantId: applicantAlpha.id,
      actorId: user.id,
      answers: [
        {
          purposeQuestionConfigId: cfgFirstName.id,
          questionCode: gFirstName.questionCode,
          valueText: 'Leyla',
        },
        {
          purposeQuestionConfigId: cfgGender.id,
          questionCode: gGender.questionCode,
          valueText: `OPT_F_${stamp}`,
          selectedOptionCodes: [`OPT_F_${stamp}`],
        },
        {
          purposeQuestionConfigId: cfgMulti.id,
          questionCode: gMulti.questionCode,
          valueText: `OPT_AZ_${stamp}`,
          selectedOptionCodes: [`OPT_AZ_${stamp}`],
          structuredValueJson: [`OPT_AZ_${stamp}`],
        },
        {
          purposeQuestionConfigId: cfgRepeater.id,
          questionCode: gRepeater.questionCode,
          valueText: 'Rome 2024\nVienna 2025',
          structuredValueJson: ['Rome 2024', 'Vienna 2025'],
        },
      ],
    });

    assert(saveRes.savedCount === 4, 'T4.1 All 4 VCMS answers saved cleanly', `savedCount=${saveRes.savedCount}`);
    assert(
      saveRes.syncedFormData.gender === 'Female',
      'T4.2 SINGLE_SELECT syncs human-readable option labelEn ("Female") to formDataJson instead of raw optionCode',
      `Got: ${saveRes.syncedFormData.gender}`
    );

    const updatedAppRow = await prisma.applicant.findUnique({ where: { id: applicantAlpha.id } });
    assert(
      updatedAppRow.firstName === 'Leyla' && updatedAppRow.gender === 'FEMALE',
      'T4.3 Core Applicant columns (firstName, gender) synced automatically from VCMS answers',
      `Got: firstName=${updatedAppRow.firstName}, gender=${updatedAppRow.gender}`
    );

    // Re-read answers & verify structuredValueJson hydration
    const afterSave = await vcmsService.getApplicantAnswersAndSchema({
      dossierId: dossierAlpha.id,
      applicantId: applicantAlpha.id,
    });
    const savedRepeater = afterSave.savedAnswers.find((a) => a.questionCode === gRepeater.questionCode);
    const savedMulti = afterSave.savedAnswers.find((a) => a.questionCode === gMulti.questionCode);
    assert(
      Array.isArray(savedRepeater?.structuredValueJson) &&
        savedRepeater.structuredValueJson.length === 2 &&
        savedRepeater.structuredValueJson[1] === 'Vienna 2025',
      'T4.4 REPEATER structuredValueJson persists and reloads intact',
      `Got: ${JSON.stringify(savedRepeater?.structuredValueJson)}`
    );
    assert(
      Array.isArray(savedMulti?.selectedOptionCodesJson) &&
        savedMulti.selectedOptionCodesJson.length === 1 &&
        savedMulti.selectedOptionCodesJson[0] === `OPT_AZ_${stamp}`,
      'T4.5 MULTIPLE_SELECT single selection persists in selectedOptionCodesJson',
      `Got: ${JSON.stringify(savedMulti?.selectedOptionCodesJson)}`
    );

    // =========================================================================
    // TEST 5: Conditional Question Revealed -> Progress Recalculates to 4/5 = 80%
    // =========================================================================
    assert(
      afterSave.progress.totalVisibleQuestions === 5 &&
        afterSave.progress.answeredVisibleQuestions === 4 &&
        afterSave.progress.progressPct === 80 &&
        afterSave.progress.missingRequiredQuestionCodes.includes(gCond.questionCode),
      'T5 Selecting trigger reveals SHOW_AND_REQUIRE question and recalculates progress (4/5 = 80%)',
      `Got: ${JSON.stringify(afterSave.progress)}`
    );

    // =========================================================================
    // TEST 6: Answering Conditional Question Reaches 100% and Syncs formProgress
    // =========================================================================
    const saveCond = await vcmsService.saveApplicantQuestionAnswers({
      dossierId: dossierAlpha.id,
      applicantId: applicantAlpha.id,
      actorId: user.id,
      answers: [
        {
          purposeQuestionConfigId: cfgCond.id,
          questionCode: gCond.questionCode,
          valueText: 'Mammadova',
        },
      ],
    });
    assert(
      saveCond.progress.progressPct === 100 &&
        saveCond.progress.missingRequiredQuestionCodes.length === 0 &&
        saveCond.syncedFormData.formProgress === 100,
      'T6 Completing all visible VCMS questions yields 100% progress and persists formProgress',
      `Got: ${JSON.stringify(saveCond.progress)}`
    );

    // =========================================================================
    // TEST 7: Deactivating an Active Question Immediately Removes It From Client
    // =========================================================================
    await prisma.purposeQuestionConfig.update({
      where: { id: cfgRepeater.id },
      data: { isActive: false },
    });
    const afterDeactivate = await vcmsService.getApplicantAnswersAndSchema({
      dossierId: dossierAlpha.id,
      applicantId: applicantAlpha.id,
    });
    assert(
      afterDeactivate.schema.questions.length === 4 &&
        !afterDeactivate.schema.questions.some((q) => q.questionCode === gRepeater.questionCode),
      'T7 Deactivating a question hides it immediately from client schema',
      `Count: ${afterDeactivate.schema.questions.length}`
    );

    // =========================================================================
    // TEST 8: Strict Country Beta Isolation
    // =========================================================================
    const betaData = await vcmsService.getApplicantAnswersAndSchema({
      dossierId: dossierBeta.id,
      applicantId: applicantBeta.id,
    });
    assert(
      betaData.schema.categories.length === 1 &&
        betaData.schema.categories[0].nameEn === 'Beta Exclusive Section' &&
        betaData.schema.questions.length === 1 &&
        betaData.schema.questions[0].questionCode === gBeta.questionCode,
      'T8 Country Beta returns ONLY Beta category & Beta question with zero Alpha leakage',
      `Got: cats=${betaData.schema.categories.length}, qs=${betaData.schema.questions.length}`
    );

    // =========================================================================
    // TEST 9: Dossier Services Include visaType, visaPurpose & questionAnswers
    // =========================================================================
    const appDetails = await dossierApplicantService.getApplicantDetails(dossierAlpha.id, applicantAlpha.id, {
      id: user.id,
      role: 'INDIVIDUAL',
    });
    assert(
      appDetails.dossier.visaType?.id === visaTypeAlpha.id &&
        appDetails.dossier.visaPurpose?.id === purposeAlpha.id,
      'T9.1 getApplicantDetails exposes visaType and visaPurpose metadata'
    );

    const userDossiers = await dossierLifecycleService.getUserDossiers(user.id);
    const matchedAlphaDossier = userDossiers.find((d) => d.id === dossierAlpha.id);
    assert(
      Array.isArray(matchedAlphaDossier?.applicants?.[0]?.questionAnswers) &&
        matchedAlphaDossier.applicants[0].questionAnswers.length === 5,
      'T9.2 getUserDossiers includes applicant questionAnswers for accurate list progress',
      `Got count: ${matchedAlphaDossier?.applicants?.[0]?.questionAnswers?.length}`
    );
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  } finally {
    // Cleanup in strict FK-safe order
    try {
      if (cleanup.dossierIds.length > 0) {
        await prisma.applicantQuestionAnswer.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.applicant.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.dossier.deleteMany({ where: { id: { in: cleanup.dossierIds } } });
      }
      if (cleanup.countryIds.length > 0) {
        await prisma.country.deleteMany({ where: { id: { in: cleanup.countryIds } } });
      }
      if (cleanup.globalQuestionIds.length > 0) {
        await prisma.globalQuestion.deleteMany({ where: { id: { in: cleanup.globalQuestionIds } } });
      }
      if (cleanup.userIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { userId: { in: cleanup.userIds } } });
        await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
      }
    } catch (cleanErr) {
      console.error('[CLEANUP WARNING]', cleanErr.message);
    }
    await prisma.$disconnect();
  }

  console.log(`\n=== SUMMARY: ${passed} PASSED, ${failed} FAILED ===`);
  if (failed > 0) process.exit(1);
}

run();

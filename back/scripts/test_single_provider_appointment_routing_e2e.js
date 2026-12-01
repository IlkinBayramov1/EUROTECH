/* eslint-disable no-console */
const prisma = require('../config/db');
const appointmentEngine = require('../modules/vcms/services/appointmentEngine.service');
const appointmentBookingService = require('../modules/appointment/services/appointmentBooking.service');
const dossierApplicantService = require('../modules/dossier/services/dossierApplicant.service');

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

async function assertRejects(fn, label) {
  try {
    await fn();
    failed += 1;
    console.error(`[FAIL] ${label} -> Expected rejection, but succeeded!`);
  } catch (err) {
    passed += 1;
    console.log(`[PASS] ${label} (Rejected: ${err.message})`);
  }
}

function addDaysUtc(baseDateStr, deltaDays) {
  const [y, m, d] = baseDateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 9, 0, 0));
  const y2 = dt.getUTCFullYear();
  const m2 = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d2 = String(dt.getUTCDate()).padStart(2, '0');
  return { dateStr: `${y2}-${m2}-${d2}`, utcDate: dt, monthKey: `${y2}-${m2}` };
}

async function run() {
  const stamp = Date.now().toString().slice(-6);
  const cleanup = {
    dossierIds: [],
    countryIds: [],
    userIds: [],
  };

  try {
    console.log('=== Single-Channel Biometric Appointment Routing (VAC vs Embassy) E2E Suite ===');

    const todayStr = appointmentEngine.getNowInTimezone('Asia/Baku').dateStr;
    const dayPlus3 = addDaysUtc(todayStr, 3);
    const dayPlus4 = addDaysUtc(todayStr, 4);
    const monthStart = new Date(`${dayPlus3.monthKey}-01T00:00:00.000Z`);
    const monthEnd = new Date(Date.UTC(Number(dayPlus3.monthKey.slice(0, 4)), Number(dayPlus3.monthKey.slice(5, 7)), 0, 23, 59, 59));

    // 1. Test User
    const user = await prisma.user.create({
      data: {
        email: `single_prov_e2e_${stamp}@eurotech.test`,
        passwordHash: 'hashed_dummy_password',
        fullName: 'Single Channel Tester',
        role: 'INDIVIDUAL',
        isVerified: true,
      },
    });
    cleanup.userIds.push(user.id);

    // 2. Country with BOTH Visa Application Centre & Embassy
    const countryDual = await prisma.country.create({
      data: {
        code: `D${stamp.slice(-2)}`,
        nameAz: `Dual Channel ${stamp}`,
        nameEn: `Dual Channel ${stamp}`,
        nameRu: `Dual Channel ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(countryDual.id);

    const vtShort = await prisma.visaType.create({
      data: {
        countryId: countryDual.id,
        code: `SHORT_C_${stamp}`,
        nameEn: 'Short Stay Visa (C)',
        nameAz: 'Qisa Muddet (C)',
        stayCategory: 'SHORT',
        status: 'ACTIVE',
      },
    });

    const vtLong = await prisma.visaType.create({
      data: {
        countryId: countryDual.id,
        code: `LONG_D_${stamp}`,
        nameEn: 'Long Stay National Visa (D)',
        nameAz: 'Uzun Muddet (D)',
        stayCategory: 'LONG',
        status: 'ACTIVE',
      },
    });

    const vcShortLegacy = await prisma.visaCategory.create({
      data: {
        countryId: countryDual.id,
        code: `SCHENGEN_TOURISM_${stamp}`,
        nameAz: 'Turizm',
        nameEn: 'Schengen Tourism',
        nameRu: 'Schengen Tourism',
        baseFee: 80,
      },
    });

    const vcLongLegacy = await prisma.visaCategory.create({
      data: {
        countryId: countryDual.id,
        code: `NATIONAL_WORK_D_${stamp}`,
        nameAz: 'Milli Is D',
        nameEn: 'National Work D',
        nameRu: 'National Work D',
        baseFee: 110,
      },
    });

    const purposeTourism = await prisma.visaPurpose.create({
      data: {
        visaTypeId: vtShort.id,
        code: `TOURISM_${stamp}`,
        nameEn: 'Tourism',
        nameAz: 'Turizm',
        legacyVisaCategoryId: vcShortLegacy.id,
        status: 'ACTIVE',
      },
    });

    const purposeDiplomatic = await prisma.visaPurpose.create({
      data: {
        visaTypeId: vtShort.id,
        code: `DIPLOMATIC_${stamp}`,
        nameEn: 'Official Diplomatic',
        nameAz: 'Resmi Diplomatik',
        status: 'ACTIVE',
      },
    });

    const purposeWork = await prisma.visaPurpose.create({
      data: {
        visaTypeId: vtLong.id,
        code: `WORK_${stamp}`,
        nameEn: 'Employment',
        nameAz: 'Is',
        legacyVisaCategoryId: vcLongLegacy.id,
        status: 'ACTIVE',
      },
    });

    const vacOffice = await prisma.visaApplicationCentre.create({
      data: {
        countryId: countryDual.id,
        providerName: 'VFS Global',
        centreName: 'VFS Baku',
        city: 'Baku',
        locationCountryCode: 'AZ',
        locationCountryName: 'Azerbaijan',
        address: '15 Nobel Ave, Baku',
        status: 'ACTIVE',
        isPrimary: true,
      },
    });

    const embassyOffice = await prisma.embassy.create({
      data: {
        countryId: countryDual.id,
        responsibleAuthority: `Embassy of Dual ${stamp}`,
        city: 'Baku',
        locationCountryCode: 'AZ',
        locationCountryName: 'Azerbaijan',
        address: '88 Diplomatic Row, Baku',
        status: 'ACTIVE',
        isPrimary: true,
      },
    });

    // VAC mapped to SHORT_C; Embassy mapped to LONG_D + explicit Purpose override for DIPLOMATIC
    const vacProvider = await prisma.appointmentProvider.create({
      data: {
        countryId: countryDual.id,
        providerType: 'VISA_APPLICATION_CENTRE',
        visaApplicationCentreId: vacOffice.id,
        displayName: `VFS Visa Centre (${stamp})`,
        applicantCountryCode: 'AZ',
        timezone: 'Asia/Baku',
        status: 'ACTIVE',
        servedVisaTypes: {
          create: [{ visaTypeId: vtShort.id, isDefault: true, isActive: true }],
        },
      },
    });

    const embassyProvider = await prisma.appointmentProvider.create({
      data: {
        countryId: countryDual.id,
        providerType: 'EMBASSY',
        embassyId: embassyOffice.id,
        displayName: `Embassy of Dual (${stamp})`,
        applicantCountryCode: 'AZ',
        timezone: 'Asia/Baku',
        status: 'ACTIVE',
        servedVisaTypes: {
          create: [{ visaTypeId: vtLong.id, isDefault: true, isActive: true }],
        },
        servedPurposes: {
          create: [{ visaPurposeId: purposeDiplomatic.id, isActive: true }],
        },
      },
    });

    // Publish slots ONLY for VAC first (Embassy has ZERO slots!)
    const vacSchedule = await prisma.appointmentSchedule.create({
      data: {
        countryId: countryDual.id,
        providerId: vacProvider.id,
        visaTypeId: vtShort.id,
        monthKey: dayPlus3.monthKey,
        startDate: monthStart,
        endDate: monthEnd,
        timezone: 'Asia/Baku',
        status: 'PUBLISHED',
      },
    });

    const vacSlot1 = await prisma.timeSlot.create({
      data: {
        date: dayPlus3.utcDate,
        slotDate: dayPlus3.dateStr,
        monthKey: dayPlus3.monthKey,
        startTime: '10:00',
        capacity: 5,
        bookedCount: 0,
        location: vacProvider.displayName,
        countryId: countryDual.id,
        providerId: vacProvider.id,
        scheduleId: vacSchedule.id,
        visaTypeId: vtShort.id,
        timezone: 'Asia/Baku',
        slotStatus: 'AVAILABLE',
        isActive: true,
      },
    });

    // Dossiers: Short-Stay Tourism (VAC), Long-Stay Work (Embassy), Short-Stay Diplomatic (Embassy via Purpose override), Legacy Long-Stay (null visaTypeId/visaPurposeId)
    const dossierShort = await prisma.dossier.create({
      data: {
        dossierNumber: `E2E-VAC-${stamp}`,
        userId: user.id,
        countryId: countryDual.id,
        visaCategoryId: vcShortLegacy.id,
        visaTypeId: vtShort.id,
        visaPurposeId: purposeTourism.id,
        portalType: 'INDIVIDUAL',
        totalAmount: 80,
      },
    });
    cleanup.dossierIds.push(dossierShort.id);

    const appShort = await prisma.applicant.create({
      data: {
        dossierId: dossierShort.id,
        firstName: 'Short',
        lastName: 'Traveler',
        passportNumber: 'S100001',
        familyRole: 'PRIMARY',
      },
    });

    const dossierLong = await prisma.dossier.create({
      data: {
        dossierNumber: `E2E-EMB-${stamp}`,
        userId: user.id,
        countryId: countryDual.id,
        visaCategoryId: vcLongLegacy.id,
        visaTypeId: vtLong.id,
        visaPurposeId: purposeWork.id,
        portalType: 'INDIVIDUAL',
        totalAmount: 110,
      },
    });
    cleanup.dossierIds.push(dossierLong.id);

    const dossierDiplomatic = await prisma.dossier.create({
      data: {
        dossierNumber: `E2E-DIP-${stamp}`,
        userId: user.id,
        countryId: countryDual.id,
        visaCategoryId: vcShortLegacy.id,
        visaTypeId: vtShort.id,
        visaPurposeId: purposeDiplomatic.id,
        portalType: 'INDIVIDUAL',
        totalAmount: 80,
      },
    });
    cleanup.dossierIds.push(dossierDiplomatic.id);

    const dossierLegacyLong = await prisma.dossier.create({
      data: {
        dossierNumber: `E2E-LEG-${stamp}`,
        userId: user.id,
        countryId: countryDual.id,
        visaCategoryId: vcLongLegacy.id,
        visaTypeId: null,
        visaPurposeId: null,
        portalType: 'INDIVIDUAL',
        totalAmount: 110,
      },
    });
    cleanup.dossierIds.push(dossierLegacyLong.id);

    // =========================================================================
    // T1: VAC-only slots NEVER leak into Embassy & ONLY 1 provider is returned
    // =========================================================================
    const resShort = await appointmentEngine.getCustomerPublishedSlots({
      dossierId: dossierShort.id,
      countryId: countryDual.id,
      visaTypeId: vtShort.id,
      visaPurposeId: purposeTourism.id,
    });
    assert(
      resShort.providers.length === 1 &&
        resShort.designatedProvider?.id === vacProvider.id &&
        resShort.designatedProvider?.providerType === 'VISA_APPLICATION_CENTRE' &&
        resShort.slots.length === 1 &&
        resShort.slots[0].id === vacSlot1.id,
      'T1.1 Short-Stay Tourism returns ONLY 1 provider (VISA_APPLICATION_CENTRE) and its open VAC slot',
      `provs=${resShort.providers.length}, type=${resShort.designatedProvider?.providerType}, slots=${resShort.slots.length}`
    );

    const resLongNoSlots = await appointmentEngine.getCustomerPublishedSlots({
      dossierId: dossierLong.id,
      countryId: countryDual.id,
      visaTypeId: vtLong.id,
      visaPurposeId: purposeWork.id,
    });
    assert(
      resLongNoSlots.providers.length === 1 &&
        resLongNoSlots.designatedProvider?.id === embassyProvider.id &&
        resLongNoSlots.designatedProvider?.providerType === 'EMBASSY' &&
        resLongNoSlots.slots.length === 0,
      'T1.2 Long-Stay Work returns ONLY 1 provider (EMBASSY) and 0 slots (VAC slots NEVER leak to Embassy)',
      `provs=${resLongNoSlots.providers.length}, type=${resLongNoSlots.designatedProvider?.providerType}, slots=${resLongNoSlots.slots.length}`
    );

    // =========================================================================
    // T2: Purpose-level override routes Diplomatic (under Short Stay C) -> EMBASSY
    // =========================================================================
    const resDip = await appointmentEngine.getCustomerPublishedSlots({
      dossierId: dossierDiplomatic.id,
      countryId: countryDual.id,
      visaTypeId: vtShort.id,
      visaPurposeId: purposeDiplomatic.id,
    });
    assert(
      resDip.providers.length === 1 &&
        resDip.designatedProvider?.id === embassyProvider.id &&
        resDip.routingReason === 'PURPOSE_MAPPING' &&
        resDip.slots.length === 0,
      'T2 Purpose-level mapping overrides VisaType and routes Diplomatic strictly to EMBASSY (0 VAC slots)',
      `prov=${resDip.designatedProvider?.providerType}, reason=${resDip.routingReason}, slots=${resDip.slots.length}`
    );

    // =========================================================================
    // T3: Query passing ONLY visaPurposeId (without visaTypeId) resolves single provider
    // =========================================================================
    const resPurposeOnly = await appointmentEngine.getCustomerPublishedSlots({
      countryId: countryDual.id,
      visaPurposeId: purposeTourism.id,
    });
    assert(
      resPurposeOnly.providers.length === 1 &&
        resPurposeOnly.designatedProvider?.id === vacProvider.id &&
        resPurposeOnly.slots.length === 1,
      'T3 Query with only visaPurposeId auto-resolves parent visaTypeId and returns ONLY VAC',
      `provs=${resPurposeOnly.providers.length}, id=${resPurposeOnly.designatedProvider?.id}`
    );

    // =========================================================================
    // T4: Legacy Dossier (visaTypeId=null, visaPurposeId=null) resolves single provider
    // =========================================================================
    const resLegacy = await appointmentEngine.getCustomerPublishedSlots({
      dossierId: dossierLegacyLong.id,
    });
    assert(
      resLegacy.providers.length === 1 &&
        resLegacy.designatedProvider?.id === embassyProvider.id &&
        resLegacy.slots.length === 0,
      'T4 Legacy dossier with null visaTypeId/visaPurposeId resolves via legacyVisaCategoryId strictly to EMBASSY',
      `provs=${resLegacy.providers.length}, id=${resLegacy.designatedProvider?.id}`
    );

    // =========================================================================
    // T5: Cross-provider tampered query (Embassy dossier + providerId=vacProvider.id) -> 0 slots
    // =========================================================================
    const resTampered = await appointmentEngine.getCustomerPublishedSlots({
      dossierId: dossierLong.id,
      providerId: vacProvider.id,
    });
    assert(
      resTampered.slots.length === 0 && resTampered.designatedProvider?.id === embassyProvider.id,
      'T5 Tampered cross-provider query (Embassy dossier requesting VAC providerId) returns 0 slots'
    );

    // =========================================================================
    // T6: Publish Embassy Slot -> Verify Strict Two-Way Isolation + Booking/Reschedule Guard
    // =========================================================================
    const embSchedule = await prisma.appointmentSchedule.create({
      data: {
        countryId: countryDual.id,
        providerId: embassyProvider.id,
        visaTypeId: vtLong.id,
        monthKey: dayPlus4.monthKey,
        startDate: monthStart,
        endDate: monthEnd,
        timezone: 'Asia/Baku',
        status: 'PUBLISHED',
      },
    });

    const embSlot1 = await prisma.timeSlot.create({
      data: {
        date: dayPlus4.utcDate,
        slotDate: dayPlus4.dateStr,
        monthKey: dayPlus4.monthKey,
        startTime: '14:30',
        capacity: 3,
        bookedCount: 0,
        location: embassyProvider.displayName,
        countryId: countryDual.id,
        providerId: embassyProvider.id,
        scheduleId: embSchedule.id,
        visaTypeId: vtLong.id,
        timezone: 'Asia/Baku',
        slotStatus: 'AVAILABLE',
        isActive: true,
      },
    });

    const resLongWithEmbSlot = await appointmentEngine.getCustomerPublishedSlots({
      dossierId: dossierLong.id,
    });
    const resShortWithBothSlots = await appointmentEngine.getCustomerPublishedSlots({
      dossierId: dossierShort.id,
    });
    assert(
      resLongWithEmbSlot.slots.length === 1 && resLongWithEmbSlot.slots[0].id === embSlot1.id,
      'T6.1 Long-Stay Embassy dossier sees ONLY the Embassy slot (never VAC slot)'
    );
    assert(
      resShortWithBothSlots.slots.length === 1 && resShortWithBothSlots.slots[0].id === vacSlot1.id,
      'T6.2 Short-Stay VAC dossier sees ONLY the VAC slot (never Embassy slot)'
    );

    // Booking guard: Embassy dossier attempting to book VAC slot MUST fail
    await assertRejects(
      () =>
        appointmentBookingService.bookAppointment({
          userId: user.id,
          dossierId: dossierLong.id,
          timeSlotId: vacSlot1.id,
        }),
      'T6.3 bookAppointment rejects booking VAC slot onto Long-Stay Embassy dossier'
    );

    // Booking Embassy slot onto Embassy dossier succeeds
    const bookedEmb = await appointmentBookingService.bookAppointment({
      userId: user.id,
      dossierId: dossierLong.id,
      timeSlotId: embSlot1.id,
    });
    assert(
      Boolean(bookedEmb?.id) && bookedEmb.providerId === embassyProvider.id,
      'T6.4 bookAppointment succeeds when Embassy dossier books designated Embassy slot'
    );

    // Reschedule guard: Embassy appointment attempting to reschedule onto VAC slot MUST fail
    await assertRejects(
      () =>
        appointmentBookingService.rescheduleAppointment({
          appointmentId: bookedEmb.id,
          newTimeSlotId: vacSlot1.id,
          currentUser: { id: user.id, role: 'INDIVIDUAL' },
        }),
      'T6.5 rescheduleAppointment rejects switching Embassy appointment to VAC slot'
    );

    // =========================================================================
    // T7: Embassy-Only Country Fallback (No VAC configured)
    // =========================================================================
    const countryEmbOnly = await prisma.country.create({
      data: {
        code: `E${stamp.slice(-2)}`,
        nameAz: `EmbOnly ${stamp}`,
        nameEn: `EmbOnly ${stamp}`,
        nameRu: `EmbOnly ${stamp}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    cleanup.countryIds.push(countryEmbOnly.id);

    const vtEmbOnlyShort = await prisma.visaType.create({
      data: {
        countryId: countryEmbOnly.id,
        code: `EO_SHORT_${stamp}`,
        nameEn: 'Short Stay',
        stayCategory: 'SHORT',
        status: 'ACTIVE',
      },
    });

    const eoProvider = await prisma.appointmentProvider.create({
      data: {
        countryId: countryEmbOnly.id,
        providerType: 'EMBASSY',
        displayName: `Embassy Only Mission (${stamp})`,
        applicantCountryCode: 'AZ',
        timezone: 'Asia/Baku',
        status: 'ACTIVE',
      },
    });

    const resEmbOnly = await appointmentEngine.getCustomerPublishedSlots({
      countryId: countryEmbOnly.id,
      visaTypeId: vtEmbOnlyShort.id,
    });
    assert(
      resEmbOnly.providers.length === 1 && resEmbOnly.designatedProvider?.id === eoProvider.id,
      'T7 Country with only Embassy configured safely routes Short-Stay to Embassy fallback'
    );

    // =========================================================================
    // T8: getApplicantDetails Exposes countryId, visaTypeId, visaPurposeId
    // =========================================================================
    const details = await dossierApplicantService.getApplicantDetails(dossierShort.id, appShort.id, {
      id: user.id,
      role: 'INDIVIDUAL',
    });
    assert(
      details.dossier.countryId === countryDual.id &&
        details.dossier.visaTypeId === vtShort.id &&
        details.dossier.visaPurposeId === purposeTourism.id,
      'T8 getApplicantDetails returns countryId, visaTypeId, and visaPurposeId for AppointmentDesk'
    );
  } catch (err) {
    failed += 1;
    console.error('[FATAL]', err);
  } finally {
    try {
      if (cleanup.dossierIds.length > 0) {
        await prisma.appointmentNotification.deleteMany({
          where: { appointment: { dossierId: { in: cleanup.dossierIds } } },
        });
        await prisma.appointment.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.applicant.deleteMany({ where: { dossierId: { in: cleanup.dossierIds } } });
        await prisma.dossier.deleteMany({ where: { id: { in: cleanup.dossierIds } } });
      }
      if (cleanup.countryIds.length > 0) {
        await prisma.timeSlot.deleteMany({ where: { countryId: { in: cleanup.countryIds } } });
        await prisma.appointmentSchedule.deleteMany({ where: { countryId: { in: cleanup.countryIds } } });
        await prisma.country.deleteMany({ where: { id: { in: cleanup.countryIds } } });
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

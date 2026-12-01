/* eslint-disable no-console */
const prisma = require('../config/db');
const appointmentEngine = require('../modules/vcms/services/appointmentEngine.service');
const appointmentBookingService = require('../modules/appointment/services/appointmentBooking.service');
const agentGroupService = require('../modules/agent/services/agentGroup.service');
const corporateBatchService = require('../modules/corporate/services/corporateBatch.service');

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

function formatMinutesAsHHMM(totalMins) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, totalMins));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

async function run() {
  const tag = `CAL${Date.now().toString().slice(-6)}`;
  const ids = {
    appointments: [],
    dossiers: [],
    groupBatches: [],
    exceptions: [],
    slots: [],
    schedules: [],
    providers: [],
    visaTypes: [],
    visaCategories: [],
    countries: [],
    users: [],
  };

  try {
    console.log('=== EuroTech Step 4 Appointment Calendar & Slot Engine E2E Suite ===');

    const nowBaku = appointmentEngine.getNowInTimezone('Asia/Baku');
    console.log(`Server Asia/Baku local clock: ${nowBaku.dateStr} (${formatMinutesAsHHMM(nowBaku.minutes)})`);

    // 1. Seed isolated Country, VisaCategory, 2 VisaTypes, 2 Providers, Users
    const country = await prisma.country.create({
      data: {
        code: `C${tag.slice(-3)}`.slice(0, 5),
        nameAz: `CalendarTestland ${tag}`,
        nameEn: `CalendarTestland ${tag}`,
        nameRu: `CalendarTestland ${tag}`,
        isActive: true,
        status: 'ACTIVE',
      },
    });
    ids.countries.push(country.id);

    const legacyCat = await prisma.visaCategory.create({
      data: {
        countryId: country.id,
        code: `CAT_${tag}`,
        nameAz: 'Tourist',
        nameEn: 'Tourist',
        nameRu: 'Tourist',
        baseFee: 80,
      },
    });
    ids.visaCategories.push(legacyCat.id);

    const vtShort = await prisma.visaType.create({
      data: {
        countryId: country.id,
        code: `SHORT_${tag}`,
        nameEn: 'Short Stay C',
        stayCategory: 'SHORT',
        status: 'ACTIVE',
      },
    });
    const vtLong = await prisma.visaType.create({
      data: {
        countryId: country.id,
        code: `LONG_${tag}`,
        nameEn: 'Long Stay D',
        stayCategory: 'LONG',
        status: 'ACTIVE',
      },
    });
    ids.visaTypes.push(vtShort.id, vtLong.id);

    const prov1 = await prisma.appointmentProvider.create({
      data: {
        countryId: country.id,
        providerType: 'VISA_APPLICATION_CENTRE',
        displayName: `Test VAC Provider 1 (${tag})`,
        applicantCountryCode: 'AZ',
        timezone: 'Asia/Baku',
        status: 'ACTIVE',
        servedVisaTypes: { create: [{ visaTypeId: vtShort.id, isActive: true }] },
      },
    });
    const prov2 = await prisma.appointmentProvider.create({
      data: {
        countryId: country.id,
        providerType: 'EMBASSY',
        displayName: `Test Embassy Provider 2 (${tag})`,
        applicantCountryCode: 'AZ',
        timezone: 'Asia/Baku',
        status: 'ACTIVE',
        servedVisaTypes: { create: [{ visaTypeId: vtShort.id, isActive: true }, { visaTypeId: vtLong.id, isActive: true }] },
      },
    });
    ids.providers.push(prov1.id, prov2.id);

    const indUser = await prisma.user.create({
      data: { email: `cal_ind_${tag.toLowerCase()}@eurotech.test`, fullName: 'Calendar Ind', role: 'INDIVIDUAL', accountStatus: 'ACTIVE' },
    });
    const agentUser = await prisma.user.create({
      data: { email: `cal_agent_${tag.toLowerCase()}@eurotech.test`, fullName: 'Calendar Agent', role: 'AGENT_TUR_OPERATOR', accountStatus: 'ACTIVE' },
    });
    const corpUser = await prisma.user.create({
      data: { email: `cal_corp_${tag.toLowerCase()}@eurotech.test`, fullName: 'Calendar Corp', role: 'CORPORATE_HR', accountStatus: 'ACTIVE' },
    });
    ids.users.push(indUser.id, agentUser.id, corpUser.id);

    const indDossier = await prisma.dossier.create({
      data: {
        dossierNumber: `DOS-${tag}-1`,
        portalType: 'INDIVIDUAL',
        userId: indUser.id,
        countryId: country.id,
        visaCategoryId: legacyCat.id,
        visaTypeId: vtShort.id,
      },
    });
    const indDossierLong = await prisma.dossier.create({
      data: {
        dossierNumber: `DOS-${tag}-LONG`,
        portalType: 'INDIVIDUAL',
        userId: indUser.id,
        countryId: country.id,
        visaCategoryId: legacyCat.id,
        visaTypeId: vtLong.id,
      },
    });
    ids.dossiers.push(indDossier.id, indDossierLong.id);

    // Date landmarks relative to Asia/Baku today
    const yesterday = addDaysUtc(nowBaku.dateStr, -1);
    const todayInfo = addDaysUtc(nowBaku.dateStr, 0);
    const dayPlus2 = addDaysUtc(nowBaku.dateStr, 2);
    const dayPlus3 = addDaysUtc(nowBaku.dateStr, 3);
    const dayPlus4 = addDaysUtc(nowBaku.dateStr, 4);
    const dayPlus5 = addDaysUtc(nowBaku.dateStr, 5);
    const dayUnopened = addDaysUtc(nowBaku.dateStr, 10);

    // Schedules: one PUBLISHED, one DRAFT
    const schedPublished = await prisma.appointmentSchedule.create({
      data: {
        countryId: country.id,
        providerId: prov1.id,
        visaTypeId: vtShort.id,
        monthKey: dayPlus2.monthKey,
        startDate: yesterday.utcDate,
        endDate: dayUnopened.utcDate,
        status: 'PUBLISHED',
        timezone: 'Asia/Baku',
      },
    });
    const schedDraft = await prisma.appointmentSchedule.create({
      data: {
        countryId: country.id,
        providerId: prov1.id,
        visaTypeId: vtShort.id,
        monthKey: dayPlus4.monthKey,
        startDate: yesterday.utcDate,
        endDate: dayUnopened.utcDate,
        status: 'DRAFT',
        timezone: 'Asia/Baku',
      },
    });
    ids.schedules.push(schedPublished.id, schedDraft.id);

    const makeSlot = async (overrides) => {
      const s = await prisma.timeSlot.create({
        data: {
          countryId: country.id,
          providerId: prov1.id,
          visaTypeId: vtShort.id,
          scheduleId: schedPublished.id,
          location: prov1.displayName,
          timezone: 'Asia/Baku',
          capacity: 5,
          bookedCount: 0,
          isActive: true,
          slotStatus: 'AVAILABLE',
          ...overrides,
        },
      });
      ids.slots.push(s.id);
      return s;
    };

    // Slot A: Yesterday (PAST date)
    const slotPastDay = await makeSlot({
      date: yesterday.utcDate,
      slotDate: yesterday.dateStr,
      monthKey: yesterday.monthKey,
      startTime: '11:00',
    });

    // Slot B: Today, 1 hour BEFORE current Baku time (only if nowBaku.minutes >= 65)
    let slotTodayPast = null;
    if (nowBaku.minutes >= 65) {
      slotTodayPast = await makeSlot({
        date: todayInfo.utcDate,
        slotDate: todayInfo.dateStr,
        monthKey: todayInfo.monthKey,
        startTime: formatMinutesAsHHMM(nowBaku.minutes - 60),
      });
    }

    // Slot C: Today, 90 min AFTER current Baku time (only if within today)
    let slotTodayFuture = null;
    if (nowBaku.minutes <= 22 * 60) {
      slotTodayFuture = await makeSlot({
        date: todayInfo.utcDate,
        slotDate: todayInfo.dateStr,
        monthKey: todayInfo.monthKey,
        startTime: formatMinutesAsHHMM(nowBaku.minutes + 90),
      });
    }

    // Slot D: Day+2, capacity 2, booked 0 (valid for groupSize=1..2, hidden for groupSize=3)
    const slotSmallCap = await makeSlot({
      date: dayPlus2.utcDate,
      slotDate: dayPlus2.dateStr,
      monthKey: dayPlus2.monthKey,
      startTime: '09:30',
      capacity: 2,
      bookedCount: 0,
    });

    // Slot E: Day+2, capacity 5, booked 0 (valid for groupSize=3)
    const slotLargeCap = await makeSlot({
      date: dayPlus2.utcDate,
      slotDate: dayPlus2.dateStr,
      monthKey: dayPlus2.monthKey,
      startTime: '14:00',
      capacity: 5,
      bookedCount: 0,
    });

    // Slot F: Day+3, FULL (bookedCount === capacity = 4) -> entire Day+3 must NOT appear in availableDates
    const slotFull = await makeSlot({
      date: dayPlus3.utcDate,
      slotDate: dayPlus3.dateStr,
      monthKey: dayPlus3.monthKey,
      startTime: '10:00',
      capacity: 4,
      bookedCount: 4,
      slotStatus: 'AVAILABLE', // even if status wasn't flipped to FULL yet, capacity filter must exclude it!
    });

    // Slot G: Day+4, inside DRAFT schedule (must be hidden & unbookable!)
    const slotInDraftSched = await makeSlot({
      date: dayPlus4.utcDate,
      slotDate: dayPlus4.dateStr,
      monthKey: dayPlus4.monthKey,
      startTime: '10:00',
      scheduleId: schedDraft.id,
      slotStatus: 'AVAILABLE',
    });

    // Slot H: Day+4, BLOCKED status (must be hidden & unbookable!)
    const slotBlocked = await makeSlot({
      date: dayPlus4.utcDate,
      slotDate: dayPlus4.dateStr,
      monthKey: dayPlus4.monthKey,
      startTime: '11:30',
      slotStatus: 'BLOCKED',
    });

    // Slot I: Day+5, Excluded Holiday via ScheduleException (must be hidden & unbookable!)
    const slotOnHoliday = await makeSlot({
      date: dayPlus5.utcDate,
      slotDate: dayPlus5.dateStr,
      monthKey: dayPlus5.monthKey,
      startTime: '10:30',
      capacity: 6,
      bookedCount: 1,
    });
    const holidayEx = await prisma.scheduleException.create({
      data: {
        countryId: country.id,
        providerId: prov1.id,
        excludedDate: dayPlus5.dateStr,
        monthKey: dayPlus5.monthKey,
        reason: 'PUBLIC_HOLIDAY',
        note: 'Test National Holiday',
      },
    });
    ids.exceptions.push(holidayEx.id);

    // Slot J: Provider 2 + Long Stay D ONLY (tests Prisma AND fix: must NOT appear under Short Stay C or Provider 1!)
    const slotProv2Long = await makeSlot({
      providerId: prov2.id,
      visaTypeId: vtLong.id,
      scheduleId: null,
      location: prov2.displayName,
      date: dayPlus2.utcDate,
      slotDate: dayPlus2.dateStr,
      monthKey: dayPlus2.monthKey,
      startTime: '15:30',
      capacity: 1,
      bookedCount: 0,
    });

    // =========================================================================
    // TEST ASSERTIONS
    // =========================================================================

    // Test 1: Standard query for Short Stay C, Provider 1, groupSize=1
    const resProv1 = await appointmentEngine.getCustomerPublishedSlots({
      countryId: country.id,
      visaTypeId: vtShort.id,
      providerId: prov1.id,
      groupSize: 1,
    });
    const returnedIds = new Set(resProv1.slots.map((s) => s.id));
    const returnedDates = new Set(resProv1.availableDates.map((d) => d.date));

    assert(
      !returnedIds.has(slotPastDay.id) && !returnedDates.has(yesterday.dateStr),
      '1. Past date slot & yesterday date strictly hidden from calendar & slots'
    );

    if (slotTodayPast) {
      assert(
        !returnedIds.has(slotTodayPast.id),
        '2. Today past time slot strictly hidden in Asia/Baku timezone'
      );
    } else {
      assert(true, '2. Today past time check skipped (near midnight)');
    }

    if (slotTodayFuture) {
      assert(
        returnedIds.has(slotTodayFuture.id) && returnedDates.has(todayInfo.dateStr),
        '3. Today upcoming future time slot IS visible in Asia/Baku timezone'
      );
    } else {
      assert(true, '3. Today future time check skipped (late evening)');
    }

    assert(
      !returnedIds.has(slotFull.id) && !returnedDates.has(dayPlus3.dateStr),
      '4. Fully booked slot & fully booked day (Day+3) strictly hidden from calendar'
    );

    assert(
      !returnedIds.has(slotInDraftSched.id) && !returnedIds.has(slotBlocked.id) && !returnedDates.has(dayPlus4.dateStr),
      '5. DRAFT schedule slot, BLOCKED slot, and Day+4 strictly hidden from calendar'
    );

    assert(
      !returnedIds.has(slotOnHoliday.id) && !returnedDates.has(dayPlus5.dateStr),
      '6. ScheduleException holiday date (Day+5) strictly hidden from calendar & slots'
    );

    assert(
      !returnedIds.has(slotProv2Long.id) && returnedIds.has(slotSmallCap.id) && returnedIds.has(slotLargeCap.id),
      '7. Prisma AND fix verified: Long Stay D / Provider 2 slot does NOT leak into Short Stay C / Provider 1'
    );

    // Test 8: Group capacity filter (groupSize=3 hides capacity=2 slot, keeps capacity=5 slot)
    const resGroup3 = await appointmentEngine.getCustomerPublishedSlots({
      countryId: country.id,
      visaTypeId: vtShort.id,
      providerId: prov1.id,
      groupSize: 3,
    });
    const g3Ids = new Set(resGroup3.slots.map((s) => s.id));
    assert(
      !g3Ids.has(slotSmallCap.id) && g3Ids.has(slotLargeCap.id),
      '8. GroupSize=3 filters out 2-seat slot and keeps 5-seat slot'
    );

    // Test 9: Backend transactional booking rejects Past, Draft Schedule, Blocked, Full, Holiday slots
    await assertRejects(
      () => appointmentBookingService.bookAppointment({ userId: indUser.id, dossierId: indDossier.id, timeSlotId: slotPastDay.id }),
      '9a. Booking PAST date slot rejected'
    );
    await assertRejects(
      () => appointmentBookingService.bookAppointment({ userId: indUser.id, dossierId: indDossier.id, timeSlotId: slotInDraftSched.id }),
      '9b. Booking DRAFT schedule slot rejected'
    );
    await assertRejects(
      () => appointmentBookingService.bookAppointment({ userId: indUser.id, dossierId: indDossier.id, timeSlotId: slotBlocked.id }),
      '9c. Booking BLOCKED slot rejected'
    );
    await assertRejects(
      () => appointmentBookingService.bookAppointment({ userId: indUser.id, dossierId: indDossier.id, timeSlotId: slotFull.id }),
      '9d. Booking FULL slot rejected'
    );
    await assertRejects(
      () => appointmentBookingService.bookAppointment({ userId: indUser.id, dossierId: indDossier.id, timeSlotId: slotOnHoliday.id }),
      '9e. Booking Holiday ScheduleException slot rejected'
    );

    // Test 10: Agent createGroup & Corporate createBatch NEVER fabricate fake TimeSlot on unopened date
    const slotsBeforeFakeAttempt = await prisma.timeSlot.count({ where: { countryId: country.id } });
    await assertRejects(
      () =>
        agentGroupService.createGroup({
          userId: agentUser.id,
          name: `Fake Slot Group ${tag}`,
          destination: country.nameEn,
          countryId: country.id,
          visaTypeId: vtShort.id,
          appointmentDate: dayUnopened.dateStr,
          appointmentTime: '10:00',
          paymentMethod: 'INVOICE',
          applicants: [{ firstName: 'A', lastName: 'B', passportNumber: `P${tag}1` }],
        }),
      '10a. Agent createGroup rejects unopened appointment date (no fake slot created)'
    );
    await assertRejects(
      () =>
        corporateBatchService.createBatch({
          userId: corpUser.id,
          name: `Fake Slot Batch ${tag}`,
          destination: country.nameEn,
          countryId: country.id,
          visaTypeId: vtShort.id,
          appointmentDate: dayUnopened.dateStr,
          appointmentTime: '10:00',
          paymentMethod: 'INVOICE',
          employees: [{ firstName: 'C', lastName: 'D', passportNumber: `P${tag}2` }],
        }),
      '10b. Corporate createBatch rejects unopened appointment date (no fake slot created)'
    );
    const slotsAfterFakeAttempt = await prisma.timeSlot.count({ where: { countryId: country.id } });
    assert(
      slotsBeforeFakeAttempt === slotsAfterFakeAttempt,
      '10c. Zero fake TimeSlot rows created in MySQL on rejected bookings',
      `before=${slotsBeforeFakeAttempt}, after=${slotsAfterFakeAttempt}`
    );

    // Test 11: Booking the last seat on Provider 2 Long Stay D immediately marks slot FULL and removes Day+2 from its calendar
    const resLongBefore = await appointmentEngine.getCustomerPublishedSlots({
      countryId: country.id,
      visaTypeId: vtLong.id,
      providerId: prov2.id,
      groupSize: 1,
    });
    assert(
      resLongBefore.slots.length === 1 && resLongBefore.availableDates.length === 1,
      '11a. Long Stay D / Provider 2 initially shows 1 open day and 1 open slot'
    );

    const booked = await appointmentBookingService.bookAppointment({
      userId: indUser.id,
      dossierId: indDossierLong.id,
      timeSlotId: slotProv2Long.id,
      groupSize: 1,
    });
    ids.appointments.push(booked.id);

    const resLongAfter = await appointmentEngine.getCustomerPublishedSlots({
      countryId: country.id,
      visaTypeId: vtLong.id,
      providerId: prov2.id,
      groupSize: 1,
    });
    assert(
      resLongAfter.slots.length === 0 && resLongAfter.availableDates.length === 0,
      '11b. After last seat booked, slot becomes FULL and BOTH time & date disappear immediately from calendar'
    );

    console.log(`\n=== SUMMARY: ${passed} PASSED, ${failed} FAILED ===`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    console.log('Cleaning up isolated Step 4 calendar test fixtures...');
    if (ids.appointments.length) {
      await prisma.appointmentNotification.deleteMany({ where: { appointmentId: { in: ids.appointments } } });
      await prisma.appointment.deleteMany({ where: { id: { in: ids.appointments } } });
    }
    if (ids.dossiers.length) {
      await prisma.dossier.deleteMany({ where: { id: { in: ids.dossiers } } });
    }
    if (ids.exceptions.length) {
      await prisma.scheduleException.deleteMany({ where: { id: { in: ids.exceptions } } });
    }
    if (ids.slots.length) {
      await prisma.timeSlot.deleteMany({ where: { id: { in: ids.slots } } });
    }
    if (ids.schedules.length) {
      await prisma.appointmentSchedule.deleteMany({ where: { id: { in: ids.schedules } } });
    }
    if (ids.providers.length) {
      await prisma.appointmentProvider.deleteMany({ where: { id: { in: ids.providers } } });
    }
    if (ids.visaTypes.length) {
      await prisma.visaType.deleteMany({ where: { id: { in: ids.visaTypes } } });
    }
    if (ids.visaCategories.length) {
      await prisma.visaCategory.deleteMany({ where: { id: { in: ids.visaCategories } } });
    }
    if (ids.countries.length) {
      await prisma.country.deleteMany({ where: { id: { in: ids.countries } } });
    }
    if (ids.users.length) {
      await prisma.user.deleteMany({ where: { id: { in: ids.users } } });
    }
    await prisma.$disconnect();
    console.log('Cleanup completed.');
  }
}

run().catch((err) => {
  console.error('Unhandled E2E error:', err);
  process.exit(1);
});

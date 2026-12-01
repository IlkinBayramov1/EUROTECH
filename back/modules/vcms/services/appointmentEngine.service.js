const prisma = require('../../../config/db');
const { nextBookingCode, buildUniqueSlotKey } = require('./codeGenerator.service');
const { normalizeSearchQuery, buildApplicantSearchWhere } = require('../../../utils/search.util');

async function recordAppointmentAudit(actorId, action, details, db = prisma) {
  try {
    await db.auditLog.create({
      data: {
        userId: actorId || null,
        action,
        details: details || {},
      },
    });
  } catch (_) {}
}

function getMonthDateStrings(monthKey) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthKey || '').trim());
  if (!match) {
    const err = new Error('Invalid monthKey format. Expected YYYY-MM (e.g. 2026-12).');
    err.statusCode = 400;
    throw err;
  }
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10); // 1..12
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const dates = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const utcDate = new Date(Date.UTC(year, month - 1, d, 9, 0, 0));
    const jsDay = utcDate.getUTCDay(); // 0=Sun..6=Sat
    const isoDayOfWeek = jsDay === 0 ? 7 : jsDay; // 1=Mon..7=Sun
    dates.push({
      dateStr,
      dayOfMonth: d,
      isoDayOfWeek,
      isLastDayOfMonth: d === daysInMonth,
      utcDate,
    });
  }

  return {
    year,
    month,
    daysInMonth,
    startDate: new Date(Date.UTC(year, month - 1, 1, 0, 0, 0)),
    endDate: new Date(Date.UTC(year, month - 1, daysInMonth, 23, 59, 59)),
    dates,
  };
}

// ============================================================================
// 1. APPOINTMENT PROVIDERS & DYNAMIC VISA TYPE / PURPOSE MAPPING
// ============================================================================

async function listAppointmentProviders({ countryId, providerType, applicantCountryCode, status } = {}) {
  const where = {};
  if (countryId && countryId !== 'ALL') where.countryId = countryId;
  if (providerType && providerType !== 'ALL') where.providerType = providerType;
  if (applicantCountryCode && applicantCountryCode !== 'ALL') {
    where.applicantCountryCode = String(applicantCountryCode).toUpperCase();
  }
  if (status && status !== 'ALL') where.status = status;

  return prisma.appointmentProvider.findMany({
    where,
    orderBy: [{ country: { displayOrder: 'asc' } }, { providerType: 'asc' }],
    include: {
      country: { select: { id: true, code: true, nameEn: true, nameAz: true, flagEmoji: true } },
      embassy: true,
      visaApplicationCentre: true,
      servedVisaTypes: {
        where: { isActive: true },
        include: { visaType: true },
      },
      servedPurposes: {
        where: { isActive: true },
        include: { visaPurpose: true },
      },
      _count: {
        select: { schedules: true, slots: true },
      },
    },
  });
}

async function saveAppointmentProvider(payload, actorId) {
  return await prisma.$transaction(async (tx) => {
    const data = {
      countryId: payload.countryId,
      providerType: payload.providerType || 'VISA_APPLICATION_CENTRE',
      embassyId: payload.embassyId || null,
      visaApplicationCentreId: payload.visaApplicationCentreId || null,
      displayName: String(payload.displayName || '').trim(),
      applicantCountryCode: String(payload.applicantCountryCode || 'AZ').trim().toUpperCase(),
      timezone: payload.timezone || 'Asia/Baku',
      defaultManagementMode: payload.defaultManagementMode || 'AUTOMATIC_GENERATION',
      status: payload.status || 'ACTIVE',
    };

    const provider = payload.id
      ? await tx.appointmentProvider.update({ where: { id: payload.id }, data })
      : await tx.appointmentProvider.create({ data });

    if (Array.isArray(payload.visaTypeIds)) {
      await tx.providerVisaType.deleteMany({ where: { providerId: provider.id } });
      for (const vtId of payload.visaTypeIds) {
        await tx.providerVisaType.create({
          data: {
            providerId: provider.id,
            visaTypeId: vtId,
            isDefault: true,
            isActive: true,
          },
        });
      }
    }

    if (Array.isArray(payload.visaPurposeIds)) {
      await tx.providerVisaPurpose.deleteMany({ where: { providerId: provider.id } });
      for (const vpId of payload.visaPurposeIds) {
        await tx.providerVisaPurpose.create({
          data: {
            providerId: provider.id,
            visaPurposeId: vpId,
            isActive: true,
          },
        });
      }
    }

    await recordAppointmentAudit(actorId, 'APPOINTMENT_PROVIDER_SAVED', { providerId: provider.id }, tx);
    return tx.appointmentProvider.findUnique({
      where: { id: provider.id },
      include: {
        country: true,
        embassy: true,
        visaApplicationCentre: true,
        servedVisaTypes: { include: { visaType: true } },
        servedPurposes: { include: { visaPurpose: true } },
      },
    });
  });
}

async function updateProviderVisaMappings(providerId, { visaTypeIds = [], visaPurposeIds = [] }, actorId) {
  return await prisma.$transaction(async (tx) => {
    await tx.providerVisaType.deleteMany({ where: { providerId } });
    for (const vtId of visaTypeIds) {
      await tx.providerVisaType.create({
        data: { providerId, visaTypeId: vtId, isDefault: true, isActive: true },
      });
    }

    await tx.providerVisaPurpose.deleteMany({ where: { providerId } });
    for (const vpId of visaPurposeIds) {
      await tx.providerVisaPurpose.create({
        data: { providerId, visaPurposeId: vpId, isActive: true },
      });
    }

    await recordAppointmentAudit(
      actorId,
      'APPOINTMENT_PROVIDER_MAPPINGS_UPDATED',
      { providerId, visaTypeIds, visaPurposeIds },
      tx
    );

    return tx.appointmentProvider.findUnique({
      where: { id: providerId },
      include: {
        servedVisaTypes: { include: { visaType: true } },
        servedPurposes: { include: { visaPurpose: true } },
      },
    });
  });
}

// ============================================================================
// 2. MONTHLY SCHEDULES & SLOT GENERATION RULES (DRAFT -> PUBLISHED -> CLOSED -> ARCHIVED)
// ============================================================================

async function listAppointmentSchedules({ countryId, providerId, visaTypeId, monthKey, status } = {}) {
  const where = {};
  if (countryId && countryId !== 'ALL') where.countryId = countryId;
  if (providerId && providerId !== 'ALL') where.providerId = providerId;
  if (visaTypeId && visaTypeId !== 'ALL') where.visaTypeId = visaTypeId;
  if (monthKey && monthKey !== 'ALL') where.monthKey = monthKey;
  if (status && status !== 'ALL') where.status = status;

  return prisma.appointmentSchedule.findMany({
    where,
    orderBy: [{ monthKey: 'desc' }, { createdAt: 'desc' }],
    include: {
      country: { select: { id: true, code: true, nameEn: true, nameAz: true, flagEmoji: true } },
      provider: { include: { embassy: true, visaApplicationCentre: true } },
      visaType: true,
      visaPurpose: true,
      generationRule: true,
      exceptions: { orderBy: { excludedDate: 'asc' } },
      _count: { select: { slots: true } },
    },
  });
}

async function createOrUpdateMonthlySchedule(payload, actorId) {
  const { startDate, endDate } = getMonthDateStrings(payload.monthKey);
  const provider = await prisma.appointmentProvider.findUnique({ where: { id: payload.providerId } });
  if (!provider) {
    const err = new Error('Appointment Provider not found');
    err.statusCode = 404;
    throw err;
  }

  return await prisma.$transaction(async (tx) => {
    let schedule = payload.id
      ? await tx.appointmentSchedule.findUnique({ where: { id: payload.id } })
      : await tx.appointmentSchedule.findFirst({
          where: {
            countryId: payload.countryId || provider.countryId,
            providerId: provider.id,
            visaTypeId: payload.visaTypeId,
            visaPurposeId: payload.visaPurposeId || null,
            monthKey: payload.monthKey,
          },
        });

    if (schedule) {
      schedule = await tx.appointmentSchedule.update({
        where: { id: schedule.id },
        data: {
          managementMode: payload.managementMode || schedule.managementMode,
          timezone: payload.timezone || provider.timezone || 'Asia/Baku',
          notes: payload.notes !== undefined ? payload.notes : schedule.notes,
        },
      });
    } else {
      schedule = await tx.appointmentSchedule.create({
        data: {
          countryId: payload.countryId || provider.countryId,
          providerId: provider.id,
          visaTypeId: payload.visaTypeId,
          visaPurposeId: payload.visaPurposeId || null,
          monthKey: payload.monthKey,
          startDate,
          endDate,
          timezone: payload.timezone || provider.timezone || 'Asia/Baku',
          managementMode: payload.managementMode || provider.defaultManagementMode || 'AUTOMATIC_GENERATION',
          status: 'DRAFT',
          createdByUserId: actorId || null,
          notes: payload.notes || null,
        },
      });
    }

    // Save or update SlotGenerationRule (separating appointmentsPerDay and capacityPerSlot!)
    const ruleInput = payload.rule || payload;
    const appointmentTimes = Array.isArray(ruleInput.appointmentTimesJson || ruleInput.appointmentTimes)
      ? ruleInput.appointmentTimesJson || ruleInput.appointmentTimes
      : ['09:00', '11:00'];
    const appointmentsPerDay =
      ruleInput.appointmentsPerDay !== undefined ? Number(ruleInput.appointmentsPerDay) : appointmentTimes.length;
    const capacityPerSlot = ruleInput.capacityPerSlot !== undefined ? Math.max(1, Number(ruleInput.capacityPerSlot)) : 1;
    const workingDays = Array.isArray(ruleInput.workingDaysJson || ruleInput.workingDays)
      ? (ruleInput.workingDaysJson || ruleInput.workingDays).map(Number)
      : [1, 2, 3, 4, 5];

    await tx.slotGenerationRule.upsert({
      where: { scheduleId: schedule.id },
      update: {
        appointmentsPerDay,
        appointmentTimesJson: appointmentTimes.slice(0, Math.max(1, appointmentsPerDay)),
        capacityPerSlot,
        workingDaysJson: workingDays,
        excludeWeekends: ruleInput.excludeWeekends !== undefined ? Boolean(ruleInput.excludeWeekends) : true,
        excludeLastDayOfMonth:
          ruleInput.excludeLastDayOfMonth !== undefined ? Boolean(ruleInput.excludeLastDayOfMonth) : true,
        excludePublicHolidays:
          ruleInput.excludePublicHolidays !== undefined ? Boolean(ruleInput.excludePublicHolidays) : true,
      },
      create: {
        scheduleId: schedule.id,
        appointmentsPerDay,
        appointmentTimesJson: appointmentTimes.slice(0, Math.max(1, appointmentsPerDay)),
        capacityPerSlot,
        workingDaysJson: workingDays,
        excludeWeekends: ruleInput.excludeWeekends !== undefined ? Boolean(ruleInput.excludeWeekends) : true,
        excludeLastDayOfMonth:
          ruleInput.excludeLastDayOfMonth !== undefined ? Boolean(ruleInput.excludeLastDayOfMonth) : true,
        excludePublicHolidays:
          ruleInput.excludePublicHolidays !== undefined ? Boolean(ruleInput.excludePublicHolidays) : true,
      },
    });

    await recordAppointmentAudit(
      actorId,
      'APPOINTMENT_SCHEDULE_CONFIGURED',
      { scheduleId: schedule.id, monthKey: schedule.monthKey, mode: schedule.managementMode },
      tx
    );

    return tx.appointmentSchedule.findUnique({
      where: { id: schedule.id },
      include: {
        country: true,
        provider: true,
        visaType: true,
        visaPurpose: true,
        generationRule: true,
        exceptions: true,
      },
    });
  });
}

async function computeScheduleGenerationPlan(scheduleId, overrideRule = null) {
  const schedule = await prisma.appointmentSchedule.findUnique({
    where: { id: scheduleId },
    include: {
      country: true,
      provider: true,
      visaType: true,
      visaPurpose: true,
      generationRule: true,
    },
  });
  if (!schedule) {
    const err = new Error('Appointment Schedule not found');
    err.statusCode = 404;
    throw err;
  }

  const rule = overrideRule || schedule.generationRule || {
    appointmentsPerDay: 2,
    appointmentTimesJson: ['09:00', '11:00'],
    capacityPerSlot: 1,
    workingDaysJson: [1, 2, 3, 4, 5],
    excludeWeekends: true,
    excludeLastDayOfMonth: true,
    excludePublicHolidays: true,
  };

  const times = Array.isArray(rule.appointmentTimesJson) ? rule.appointmentTimesJson : ['09:00', '11:00'];
  const workingDaysSet = new Set(
    (Array.isArray(rule.workingDaysJson) ? rule.workingDaysJson : [1, 2, 3, 4, 5]).map(Number)
  );
  const excludeWeekends = rule.excludeWeekends !== false;
  const excludeLastDayOfMonth = rule.excludeLastDayOfMonth !== false;
  const excludePublicHolidays = rule.excludePublicHolidays !== false;
  const capacityPerSlot = Math.max(1, Number(rule.capacityPerSlot || 1));

  // Load all matching ScheduleExceptions for this month (Global + Country + Provider + Schedule)
  const exceptions = await prisma.scheduleException.findMany({
    where: {
      monthKey: schedule.monthKey,
      OR: [
        { scheduleId: schedule.id },
        { providerId: schedule.providerId },
        { countryId: schedule.countryId, providerId: null },
        { countryId: null, providerId: null },
      ],
    },
  });
  const exceptionMap = new Map();
  for (const ex of exceptions) {
    exceptionMap.set(ex.excludedDate, ex);
  }

  // Load existing slots for this provider + visaType + monthKey to detect conflicts/duplicates
  const existingSlots = await prisma.timeSlot.findMany({
    where: {
      providerId: schedule.providerId,
      visaTypeId: schedule.visaTypeId,
      monthKey: schedule.monthKey,
    },
  });
  const existingByKey = new Map();
  for (const s of existingSlots) {
    if (s.uniqueSlotKey) existingByKey.set(s.uniqueSlotKey, s);
    existingByKey.set(`${s.slotDate}_${s.startTime}`, s);
  }

  const { dates } = getMonthDateStrings(schedule.monthKey);
  const calendarDays = [];
  const excludedDates = [];
  const slotsToGenerate = [];
  const potentialConflicts = [];

  for (const d of dates) {
    const isWeekend = d.isoDayOfWeek === 6 || d.isoDayOfWeek === 7;
    const isWorkingDay = workingDaysSet.has(d.isoDayOfWeek) && !(excludeWeekends && isWeekend);
    const ex = exceptionMap.get(d.dateStr);

    if (!isWorkingDay) {
      calendarDays.push({
        date: d.dateStr,
        dayOfMonth: d.dayOfMonth,
        isoDayOfWeek: d.isoDayOfWeek,
        status: 'WEEKEND',
        reason: isWeekend ? 'WEEKEND' : 'NON_WORKING_DAY',
        slotsCount: 0,
        times: [],
      });
      continue;
    }

    // Standalone Rule 3.5: Exclude Last Day of Month even if it falls on a weekday!
    if (excludeLastDayOfMonth && d.isLastDayOfMonth) {
      const reasonObj = {
        date: d.dateStr,
        reason: 'LAST_DAY_OF_MONTH',
        note: 'Do not generate appointments on the last calendar day of the month.',
      };
      excludedDates.push(reasonObj);
      calendarDays.push({
        date: d.dateStr,
        dayOfMonth: d.dayOfMonth,
        isoDayOfWeek: d.isoDayOfWeek,
        status: 'EXCLUDED',
        reason: 'LAST_DAY_OF_MONTH',
        note: reasonObj.note,
        slotsCount: 0,
        times: [],
      });

      // Check if an existing booked slot conflicts with this exclusion
      const bookedOnDay = existingSlots.filter((s) => s.slotDate === d.dateStr && s.bookedCount > 0);
      if (bookedOnDay.length > 0) {
        potentialConflicts.push({
          date: d.dateStr,
          type: 'BOOKED_SLOT_ON_EXCLUDED_DATE',
          message: `${bookedOnDay.length} booked slot(s) already exist on last day ${d.dateStr}`,
        });
      }
      continue;
    }

    // Check ScheduleException / Public Holidays
    if (ex && (excludePublicHolidays || !ex.isPublicHoliday)) {
      const reasonObj = {
        date: d.dateStr,
        reason: ex.reason,
        note: ex.note || ex.reason,
      };
      excludedDates.push(reasonObj);
      calendarDays.push({
        date: d.dateStr,
        dayOfMonth: d.dayOfMonth,
        isoDayOfWeek: d.isoDayOfWeek,
        status: 'EXCLUDED',
        reason: ex.reason,
        note: ex.note,
        slotsCount: 0,
        times: [],
      });

      const bookedOnDay = existingSlots.filter((s) => s.slotDate === d.dateStr && s.bookedCount > 0);
      if (bookedOnDay.length > 0) {
        potentialConflicts.push({
          date: d.dateStr,
          type: 'BOOKED_SLOT_ON_HOLIDAY',
          message: `${bookedOnDay.length} booked slot(s) exist on excluded date ${d.dateStr} (${ex.reason})`,
        });
      }
      continue;
    }

    // Valid Working Day -> Generate configured times
    for (const t of times) {
      const normTime = String(t).trim();
      const uniqueSlotKey = buildUniqueSlotKey({
        providerId: schedule.providerId,
        visaTypeId: schedule.visaTypeId,
        visaPurposeId: schedule.visaPurposeId,
        slotDate: d.dateStr,
        startTime: normTime,
      });

      const existing = existingByKey.get(uniqueSlotKey) || existingByKey.get(`${d.dateStr}_${normTime}`);
      if (existing) {
        potentialConflicts.push({
          date: d.dateStr,
          time: normTime,
          type: 'EXISTING_SLOT_PRESERVED',
          message: `Existing slot at ${d.dateStr} ${normTime} will be preserved (no duplicate created).`,
        });
      }

      slotsToGenerate.push({
        date: d.utcDate,
        slotDate: d.dateStr,
        monthKey: schedule.monthKey,
        startTime: normTime,
        capacity: capacityPerSlot,
        bookedCount: 0,
        location: schedule.provider.displayName,
        countryId: schedule.countryId,
        providerId: schedule.providerId,
        scheduleId: schedule.id,
        visaTypeId: schedule.visaTypeId,
        visaPurposeId: schedule.visaPurposeId,
        timezone: schedule.timezone || schedule.provider.timezone || 'Asia/Baku',
        // CRITICAL INVARIANT: Generated slots start in DRAFT status and isActive=false until Admin clicks Publish Schedule!
        slotStatus: schedule.status === 'PUBLISHED' ? 'AVAILABLE' : 'DRAFT',
        isActive: schedule.status === 'PUBLISHED',
        isManual: false,
        uniqueSlotKey,
      });
    }

    calendarDays.push({
      date: d.dateStr,
      dayOfMonth: d.dayOfMonth,
      isoDayOfWeek: d.isoDayOfWeek,
      status: 'GENERATED',
      reason: null,
      slotsCount: times.length,
      capacityPerSlot,
      times,
    });
  }

  const workingDaysWithSlots = calendarDays.filter((c) => c.status === 'GENERATED');
  const summary = {
    scheduleId: schedule.id,
    monthKey: schedule.monthKey,
    scheduleStatus: schedule.status,
    managementMode: schedule.managementMode,
    timezone: schedule.timezone,
    totalWorkingDays: workingDaysWithSlots.length,
    excludedDatesCount: excludedDates.length,
    excludedDates,
    totalGeneratedSlots: slotsToGenerate.length,
    capacityPerSlot,
    totalMonthlyApplicantCapacity: slotsToGenerate.length * capacityPerSlot,
    firstAppointmentDate: workingDaysWithSlots[0]?.date || null,
    lastAppointmentDate: workingDaysWithSlots[workingDaysWithSlots.length - 1]?.date || null,
    potentialConflicts,
    calendarDays,
  };

  return { schedule, rule, summary, slotsToGenerate };
}

/**
 * Generates slots in DRAFT state (never immediately exposing to customers unless schedule was already PUBLISHED)
 * and NEVER deletes existing slots (idempotent merge).
 */
async function generateMonthlyScheduleSlots(scheduleId, actorId) {
  const { schedule, summary, slotsToGenerate } = await computeScheduleGenerationPlan(scheduleId);

  let createdCount = 0;
  let preservedCount = 0;

  await prisma.$transaction(async (tx) => {
    for (const slotData of slotsToGenerate) {
      const existing = await tx.timeSlot.findFirst({
        where: {
          OR: [
            ...(slotData.uniqueSlotKey ? [{ uniqueSlotKey: slotData.uniqueSlotKey }] : []),
            {
              providerId: slotData.providerId,
              visaTypeId: slotData.visaTypeId,
              slotDate: slotData.slotDate,
              startTime: slotData.startTime,
            },
          ],
        },
      });

      if (existing) {
        preservedCount += 1;
        // Link scheduleId if not linked yet, without altering bookings or deleting
        if (!existing.scheduleId) {
          await tx.timeSlot.update({
            where: { id: existing.id },
            data: { scheduleId: schedule.id },
          });
        }
        continue;
      }

      await tx.timeSlot.create({ data: slotData });
      createdCount += 1;
    }

    if (schedule.generationRule) {
      await tx.slotGenerationRule.update({
        where: { scheduleId: schedule.id },
        data: {
          lastGeneratedAt: new Date(),
          lastSummaryJson: {
            ...summary,
            createdCount,
            preservedCount,
          },
        },
      });
    }

    await recordAppointmentAudit(
      actorId,
      'APPOINTMENT_SLOTS_GENERATED_DRAFT',
      {
        scheduleId: schedule.id,
        monthKey: schedule.monthKey,
        createdCount,
        preservedCount,
        status: schedule.status,
      },
      tx
    );
  });

  return {
    ...summary,
    createdCount,
    preservedCount,
  };
}

async function publishAppointmentSchedule(scheduleId, actorId) {
  return await prisma.$transaction(async (tx) => {
    const schedule = await tx.appointmentSchedule.findUnique({ where: { id: scheduleId } });
    if (!schedule) {
      const err = new Error('Schedule not found');
      err.statusCode = 404;
      throw err;
    }

    const updatedSchedule = await tx.appointmentSchedule.update({
      where: { id: scheduleId },
      data: {
        status: 'PUBLISHED',
        publishedAt: new Date(),
        publishedById: actorId || null,
      },
    });

    // Activate all DRAFT slots belonging to this schedule so customers can now book them
    const activated = await tx.timeSlot.updateMany({
      where: {
        scheduleId,
        slotStatus: 'DRAFT',
      },
      data: {
        slotStatus: 'AVAILABLE',
        isActive: true,
      },
    });

    await recordAppointmentAudit(
      actorId,
      'APPOINTMENT_SCHEDULE_PUBLISHED',
      { scheduleId, monthKey: schedule.monthKey, activatedSlotsCount: activated.count },
      tx
    );

    return {
      schedule: updatedSchedule,
      activatedSlotsCount: activated.count,
    };
  });
}

async function closeOrArchiveAppointmentSchedule(scheduleId, targetStatus, actorId) {
  if (!['CLOSED', 'ARCHIVED'].includes(targetStatus)) {
    const err = new Error('Invalid target schedule status. Must be CLOSED or ARCHIVED.');
    err.statusCode = 400;
    throw err;
  }

  return await prisma.$transaction(async (tx) => {
    const updated = await tx.appointmentSchedule.update({
      where: { id: scheduleId },
      data: {
        status: targetStatus,
        ...(targetStatus === 'CLOSED' ? { closedAt: new Date() } : {}),
      },
    });

    // Close unbooked slots while preserving booked ones
    await tx.timeSlot.updateMany({
      where: {
        scheduleId,
        bookedCount: 0,
        slotStatus: { in: ['DRAFT', 'AVAILABLE'] },
      },
      data: {
        slotStatus: 'CLOSED',
      },
    });

    await recordAppointmentAudit(actorId, `APPOINTMENT_SCHEDULE_${targetStatus}`, { scheduleId }, tx);
    return updated;
  });
}

// ============================================================================
// 3. APPOINTMENT CALENDAR, DAILY SLOT DETAILS, EXCLUDED DATES & MANUAL SLOTS
// ============================================================================

async function getAppointmentCalendar({
  countryId,
  providerId,
  providerType,
  visaTypeId,
  visaPurposeId,
  monthKey,
  slotStatus,
} = {}) {
  const activeMonth = monthKey || new Date().toISOString().slice(0, 7);
  const { dates } = getMonthDateStrings(activeMonth);

  const slotWhere = { monthKey: activeMonth };
  if (countryId && countryId !== 'ALL') slotWhere.countryId = countryId;
  if (providerId && providerId !== 'ALL') slotWhere.providerId = providerId;
  if (providerType && providerType !== 'ALL') {
    slotWhere.provider = { providerType };
  }
  if (visaTypeId && visaTypeId !== 'ALL') slotWhere.visaTypeId = visaTypeId;
  if (visaPurposeId && visaPurposeId !== 'ALL') slotWhere.visaPurposeId = visaPurposeId;
  if (slotStatus && slotStatus !== 'ALL') {
    if (slotStatus === 'BOOKED') {
      slotWhere.bookedCount = { gt: 0 };
    } else {
      slotWhere.slotStatus = slotStatus;
    }
  }

  const [slots, exceptions, schedules] = await Promise.all([
    prisma.timeSlot.findMany({
      where: slotWhere,
      orderBy: [{ slotDate: 'asc' }, { startTime: 'asc' }],
      include: {
        provider: true,
        visaType: true,
        visaPurpose: true,
        appointments: {
          where: { status: { not: 'CANCELLED' } },
          include: { user: { select: { id: true, fullName: true, email: true, role: true } } },
        },
      },
    }),
    prisma.scheduleException.findMany({
      where: {
        monthKey: activeMonth,
        ...(countryId && countryId !== 'ALL' ? { OR: [{ countryId }, { countryId: null }] } : {}),
        ...(providerId && providerId !== 'ALL' ? { OR: [{ providerId }, { providerId: null }] } : {}),
      },
      orderBy: { excludedDate: 'asc' },
    }),
    prisma.appointmentSchedule.findMany({
      where: {
        monthKey: activeMonth,
        ...(countryId && countryId !== 'ALL' ? { countryId } : {}),
        ...(providerId && providerId !== 'ALL' ? { providerId } : {}),
        ...(visaTypeId && visaTypeId !== 'ALL' ? { visaTypeId } : {}),
      },
      include: { generationRule: true, provider: true, visaType: true },
    }),
  ]);

  const exceptionByDate = new Map();
  for (const ex of exceptions) {
    exceptionByDate.set(ex.excludedDate, ex);
  }

  const excludeLastDay = schedules.some((s) => s.generationRule?.excludeLastDayOfMonth !== false);

  const days = dates.map((d) => {
    const daySlots = slots.filter((s) => s.slotDate === d.dateStr);
    const ex = exceptionByDate.get(d.dateStr);
    const isWeekend = d.isoDayOfWeek === 6 || d.isoDayOfWeek === 7;
    const isLastDayExcluded = excludeLastDay && d.isLastDayOfMonth && daySlots.length === 0;

    const openSlotsCount = daySlots.filter(
      (s) => s.slotStatus === 'AVAILABLE' && s.bookedCount < s.capacity
    ).length;
    const draftSlotsCount = daySlots.filter((s) => s.slotStatus === 'DRAFT').length;
    const bookedSlotsCount = daySlots.filter((s) => s.bookedCount > 0).length;
    const blockedSlotsCount = daySlots.filter((s) => s.slotStatus === 'BLOCKED').length;
    const totalCapacity = daySlots.reduce((sum, s) => sum + s.capacity, 0);
    const totalBooked = daySlots.reduce((sum, s) => sum + s.bookedCount, 0);

    let dayState = 'EMPTY';
    if (ex) dayState = 'CLOSED';
    else if (isLastDayExcluded) dayState = 'CLOSED';
    else if (daySlots.length > 0 && openSlotsCount > 0) dayState = 'OPEN';
    else if (daySlots.length > 0 && draftSlotsCount > 0) dayState = 'DRAFT';
    else if (daySlots.length > 0 && totalBooked >= totalCapacity && totalCapacity > 0) dayState = 'FULL';
    else if (daySlots.length > 0 && blockedSlotsCount === daySlots.length) dayState = 'BLOCKED';
    else if (isWeekend) dayState = 'WEEKEND';

    return {
      date: d.dateStr,
      dayOfMonth: d.dayOfMonth,
      isoDayOfWeek: d.isoDayOfWeek,
      isWeekend,
      isLastDayOfMonth: d.isLastDayOfMonth,
      dayState,
      exception: ex || (isLastDayExcluded ? { reason: 'LAST_DAY_OF_MONTH', note: 'Last calendar day excluded' } : null),
      openSlotsCount,
      draftSlotsCount,
      bookedSlotsCount,
      blockedSlotsCount,
      totalSlotsCount: daySlots.length,
      totalCapacity,
      totalBooked,
      slots: daySlots,
    };
  });

  return {
    monthKey: activeMonth,
    schedules,
    exceptions,
    days,
    totalSlotsInMonth: slots.length,
  };
}

async function listScheduleExceptions({ countryId, providerId, scheduleId, monthKey } = {}) {
  const where = {};
  if (monthKey && monthKey !== 'ALL') where.monthKey = monthKey;
  if (scheduleId) where.scheduleId = scheduleId;
  if (countryId && countryId !== 'ALL') where.countryId = countryId;
  if (providerId && providerId !== 'ALL') where.providerId = providerId;

  return prisma.scheduleException.findMany({
    where,
    orderBy: { excludedDate: 'asc' },
    include: {
      country: { select: { id: true, code: true, nameEn: true, flagEmoji: true } },
      provider: { select: { id: true, displayName: true, providerType: true } },
    },
  });
}

async function createScheduleException(payload, actorId) {
  const excludedDate = String(payload.excludedDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(excludedDate)) {
    const err = new Error('Valid excludedDate (YYYY-MM-DD) is required.');
    err.statusCode = 400;
    throw err;
  }
  const monthKey = excludedDate.slice(0, 7);

  return await prisma.$transaction(async (tx) => {
    const created = await tx.scheduleException.create({
      data: {
        scheduleId: payload.scheduleId || null,
        providerId: payload.providerId || null,
        countryId: payload.countryId || null,
        excludedDate,
        monthKey,
        reason: payload.reason || 'PUBLIC_HOLIDAY',
        note: payload.note || null,
        isPublicHoliday: payload.reason === 'PUBLIC_HOLIDAY' || Boolean(payload.isPublicHoliday),
        createdByUserId: actorId || null,
      },
    });

    // Check existing slots on this date
    const slotFilter = {
      slotDate: excludedDate,
      ...(payload.providerId ? { providerId: payload.providerId } : {}),
      ...(payload.countryId ? { countryId: payload.countryId } : {}),
    };

    const bookedSlots = await tx.timeSlot.findMany({
      where: { ...slotFilter, bookedCount: { gt: 0 } },
    });

    // Auto-close unbooked slots on this excluded date
    const closedResult = await tx.timeSlot.updateMany({
      where: { ...slotFilter, bookedCount: 0 },
      data: { slotStatus: 'CLOSED' },
    });

    await recordAppointmentAudit(
      actorId,
      'APPOINTMENT_EXCLUDED_DATE_ADDED',
      {
        exceptionId: created.id,
        excludedDate,
        reason: created.reason,
        closedUnbookedSlots: closedResult.count,
        bookedConflictsCount: bookedSlots.length,
      },
      tx
    );

    return {
      exception: created,
      closedUnbookedSlots: closedResult.count,
      bookedConflictsCount: bookedSlots.length,
      warning:
        bookedSlots.length > 0
          ? `${bookedSlots.length} slot(s) on ${excludedDate} already have customer bookings. Please reschedule them.`
          : null,
    };
  });
}

async function deleteScheduleException(exceptionId, actorId) {
  const existing = await prisma.scheduleException.findUnique({ where: { id: exceptionId } });
  if (!existing) {
    const err = new Error('Excluded date not found');
    err.statusCode = 404;
    throw err;
  }
  await prisma.scheduleException.delete({ where: { id: exceptionId } });
  await recordAppointmentAudit(actorId, 'APPOINTMENT_EXCLUDED_DATE_DELETED', {
    exceptionId,
    excludedDate: existing.excludedDate,
  });
  return { deleted: true };
}

/**
 * Manual Slot Management (+ Add Extra Slot & Real Availability Entry)
 */
async function createManualSlot(payload, actorId) {
  const slotDate = String(payload.slotDate || payload.date || '').slice(0, 10);
  const startTime = String(payload.startTime || payload.time || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate) || !startTime) {
    const err = new Error('Valid date (YYYY-MM-DD) and time (e.g. 15:00) are required.');
    err.statusCode = 400;
    throw err;
  }

  const provider = await prisma.appointmentProvider.findUnique({
    where: { id: payload.providerId },
  });
  if (!provider) {
    const err = new Error('Appointment Provider not found');
    err.statusCode = 404;
    throw err;
  }

  const monthKey = slotDate.slice(0, 7);
  const uniqueSlotKey = buildUniqueSlotKey({
    providerId: provider.id,
    visaTypeId: payload.visaTypeId,
    visaPurposeId: payload.visaPurposeId || null,
    slotDate,
    startTime,
  });

  // Technical Invariant #1: Prevent duplicate slot for same provider + visaType + date + time
  const duplicate = await prisma.timeSlot.findFirst({
    where: {
      OR: [
        ...(uniqueSlotKey ? [{ uniqueSlotKey }] : []),
        {
          providerId: provider.id,
          visaTypeId: payload.visaTypeId || null,
          slotDate,
          startTime,
        },
      ],
    },
  });
  if (duplicate) {
    const err = new Error(`A slot already exists for ${provider.displayName} on ${slotDate} at ${startTime}.`);
    err.statusCode = 409;
    throw err;
  }

  const [y, m, d] = slotDate.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, m - 1, d, 9, 0, 0));

  const created = await prisma.timeSlot.create({
    data: {
      date: utcDate,
      slotDate,
      monthKey,
      startTime,
      capacity: Math.max(1, Number(payload.capacity || 1)),
      bookedCount: 0,
      location: provider.displayName,
      countryId: payload.countryId || provider.countryId,
      providerId: provider.id,
      scheduleId: payload.scheduleId || null,
      visaTypeId: payload.visaTypeId || null,
      visaPurposeId: payload.visaPurposeId || null,
      timezone: provider.timezone || 'Asia/Baku',
      slotStatus: payload.slotStatus || payload.status || 'AVAILABLE',
      isActive: (payload.slotStatus || payload.status || 'AVAILABLE') === 'AVAILABLE',
      isManual: true,
      notes: payload.notes || null,
      uniqueSlotKey,
    },
    include: {
      provider: true,
      visaType: true,
      visaPurpose: true,
    },
  });

  await recordAppointmentAudit(actorId, 'APPOINTMENT_MANUAL_SLOT_CREATED', {
    slotId: created.id,
    providerId: provider.id,
    slotDate,
    startTime,
    capacity: created.capacity,
  });

  return created;
}

async function dispatchAppointmentCustomerNotification(tx, {
  appointment,
  type,
  title,
  message,
  previousSlotIso = null,
  newSlotIso = null,
}) {
  const notif = await tx.appointmentNotification.create({
    data: {
      appointmentId: appointment.id,
      userId: appointment.userId,
      type,
      channel: 'IN_APP_AND_EMAIL',
      title,
      message,
      previousSlotIso,
      newSlotIso,
      deliveryStatus: 'SENT',
    },
  });

  const user = await tx.user.findUnique({
    where: { id: appointment.userId },
    select: { email: true, fullName: true },
  });

  if (user?.email) {
    await tx.outboundMessageLog.create({
      data: {
        channel: 'EMAIL',
        recipient: user.email,
        subject: title,
        body: message,
        template: type,
        payloadJson: {
          bookingCode: appointment.bookingCode,
          appointmentId: appointment.id,
          previousSlotIso,
          newSlotIso,
        },
        status: 'SENT',
        provider: 'EUROTECH_CONCIERGE_MAILER',
      },
    });
  }

  return notif;
}

async function updateSlot(slotId, payload, actorId) {
  return await prisma.$transaction(async (tx) => {
    const existing = await tx.timeSlot.findUnique({
      where: { id: slotId },
      include: {
        provider: true,
        appointments: {
          where: { status: { not: 'CANCELLED' } },
        },
      },
    });
    if (!existing) {
      const err = new Error('Time slot not found');
      err.statusCode = 404;
      throw err;
    }

    const nextSlotDate = payload.slotDate ? String(payload.slotDate).slice(0, 10) : existing.slotDate;
    const nextStartTime = payload.startTime ? String(payload.startTime).trim() : existing.startTime;
    const nextCapacity = payload.capacity !== undefined ? Math.max(1, Number(payload.capacity)) : existing.capacity;

    if (nextCapacity < existing.bookedCount) {
      const err = new Error(
        `Cannot reduce capacity (${nextCapacity}) below current booked count (${existing.bookedCount}).`
      );
      err.statusCode = 400;
      throw err;
    }

    const timeOrDateChanged = nextSlotDate !== existing.slotDate || nextStartTime !== existing.startTime;
    const nextUniqueKey = existing.providerId
      ? buildUniqueSlotKey({
          providerId: existing.providerId,
          visaTypeId: existing.visaTypeId,
          visaPurposeId: existing.visaPurposeId,
          slotDate: nextSlotDate,
          startTime: nextStartTime,
        })
      : existing.uniqueSlotKey;

    if (timeOrDateChanged && nextUniqueKey) {
      const conflict = await tx.timeSlot.findFirst({
        where: {
          uniqueSlotKey: nextUniqueKey,
          id: { not: slotId },
        },
      });
      if (conflict) {
        const err = new Error(`Another slot already exists on ${nextSlotDate} at ${nextStartTime}.`);
        err.statusCode = 409;
        throw err;
      }
    }

    let nextUtcDate = existing.date;
    if (nextSlotDate && /^\d{4}-\d{2}-\d{2}$/.test(nextSlotDate)) {
      const [y, m, d] = nextSlotDate.split('-').map(Number);
      nextUtcDate = new Date(Date.UTC(y, m - 1, d, 9, 0, 0));
    }

    const nextStatus = payload.slotStatus || payload.status || existing.slotStatus;

    const updated = await tx.timeSlot.update({
      where: { id: slotId },
      data: {
        date: nextUtcDate,
        slotDate: nextSlotDate,
        monthKey: nextSlotDate ? nextSlotDate.slice(0, 7) : existing.monthKey,
        startTime: nextStartTime,
        capacity: nextCapacity,
        slotStatus: nextStatus,
        isActive: nextStatus !== 'BLOCKED' && nextStatus !== 'CLOSED',
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
        uniqueSlotKey: nextUniqueKey,
      },
      include: { provider: true, visaType: true, visaPurpose: true },
    });

    // Batch 3 Image 6 Requirement: When Admin modifies date or time of a booked slot, notify all affected customers!
    const notificationsSent = [];
    if (timeOrDateChanged && existing.appointments.length > 0) {
      const prevIso = `${existing.slotDate || existing.date.toISOString().slice(0, 10)} ${existing.startTime}`;
      const newIso = `${nextSlotDate} ${nextStartTime}`;
      for (const appt of existing.appointments) {
        const notif = await dispatchAppointmentCustomerNotification(tx, {
          appointment: appt,
          type: 'SLOT_RESCHEDULED',
          title: `Appointment Time Updated (${appt.bookingCode || 'EUROTECH'})`,
          message: `Your consular appointment at ${existing.location} has been updated by the Consular Desk from ${prevIso} to ${newIso} (${existing.timezone}).`,
          previousSlotIso: prevIso,
          newSlotIso: newIso,
        });
        notificationsSent.push(notif);
      }
    }

    await recordAppointmentAudit(
      actorId,
      'APPOINTMENT_SLOT_UPDATED',
      {
        slotId,
        previous: { slotDate: existing.slotDate, startTime: existing.startTime, status: existing.slotStatus },
        updated: { slotDate: nextSlotDate, startTime: nextStartTime, status: nextStatus },
        notificationsSentCount: notificationsSent.length,
      },
      tx
    );

    return {
      slot: updated,
      notificationsSentCount: notificationsSent.length,
    };
  });
}

async function deleteSlot(slotId, actorId) {
  const existing = await prisma.timeSlot.findUnique({
    where: { id: slotId },
    include: {
      appointments: {
        where: { status: { not: 'CANCELLED' } },
      },
    },
  });

  if (!existing) {
    const err = new Error('Time slot not found');
    err.statusCode = 404;
    throw err;
  }

  // Technical Invariant #3: Booked slot can NEVER be deleted!
  if (existing.bookedCount > 0 || existing.appointments.length > 0) {
    const err = new Error('Rezervasiya olunmuş slot silinə bilməz! (Booked slot cannot be deleted).');
    err.statusCode = 409;
    throw err;
  }

  await prisma.timeSlot.delete({ where: { id: slotId } });
  await recordAppointmentAudit(actorId, 'APPOINTMENT_SLOT_DELETED', {
    slotId,
    slotDate: existing.slotDate,
    startTime: existing.startTime,
  });

  return { deleted: true, slotId };
}

// ============================================================================
// 4. BOOKINGS MANAGEMENT, STATUS WORKFLOW & ADMIN RESCHEDULE WITH NOTIFICATION
// ============================================================================

async function listBookings({ countryId, providerId, status, search, monthKey } = {}) {
  const andConditions = [];
  if (status && status !== 'ALL') {
    andConditions.push({ status });
  }
  if (providerId && providerId !== 'ALL') {
    andConditions.push({ OR: [{ providerId }, { timeSlot: { providerId } }] });
  }
  if (countryId && countryId !== 'ALL') {
    andConditions.push({ timeSlot: { countryId } });
  }
  if (monthKey && monthKey !== 'ALL') {
    andConditions.push({ timeSlot: { monthKey } });
  }
  const { q, compact } = normalizeSearchQuery(search);
  if (q) {
    const applicantWhere = buildApplicantSearchWhere(q);
    andConditions.push({
      OR: [
        { bookingCode: { contains: compact || q } },
        { location: { contains: q } },
        { user: { fullName: { contains: q } } },
        { user: { email: { contains: q } } },
        { user: { companyName: { contains: q } } },
        { dossier: { dossierNumber: { contains: compact || q } } },
        { groupBatch: { code: { contains: compact || q } } },
        { groupBatch: { name: { contains: q } } },
        { dossier: { applicants: { some: applicantWhere } } },
        { groupBatch: { dossiers: { some: { applicants: { some: applicantWhere } } } } },
      ],
    });
  }

  const where = andConditions.length > 0 ? { AND: andConditions } : {};

  const applicantLiteSelect = {
    id: true,
    dossierId: true,
    firstName: true,
    lastName: true,
    passportNumber: true,
    familyRole: true,
    displayOrder: true,
  };

  const rows = await prisma.appointment.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      user: { select: { id: true, fullName: true, email: true, phone: true, role: true, companyName: true } },
      timeSlot: {
        include: {
          country: { select: { id: true, code: true, nameEn: true, nameAz: true, flagEmoji: true } },
          provider: true,
          visaType: true,
          visaPurpose: true,
        },
      },
      dossier: {
        select: {
          id: true,
          dossierNumber: true,
          portalType: true,
          status: true,
          paymentStatus: true,
          country: { select: { id: true, code: true, nameEn: true, flagEmoji: true } },
          applicants: {
            select: applicantLiteSelect,
            orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
          },
        },
      },
      groupBatch: {
        select: {
          id: true,
          code: true,
          name: true,
          portalType: true,
          status: true,
          dossiers: {
            select: {
              id: true,
              dossierNumber: true,
              applicants: {
                select: applicantLiteSelect,
                orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
              },
            },
          },
        },
      },
      notifications: {
        orderBy: { sentAt: 'desc' },
        take: 5,
      },
    },
  });

  return rows.map((b) => {
    const seen = new Set();
    const applicants = [];
    const pushApps = (list) => {
      for (const app of list || []) {
        if (app?.id && !seen.has(app.id)) {
          seen.add(app.id);
          applicants.push(app);
        }
      }
    };
    pushApps(b.dossier?.applicants);
    if (b.groupBatch && Array.isArray(b.groupBatch.dossiers)) {
      for (const d of b.groupBatch.dossiers) {
        pushApps(d?.applicants);
      }
    }
    return {
      ...b,
      applicants,
    };
  });
}

async function updateBookingStatus(appointmentId, { status, adminNotes }, actorId) {
  return await prisma.$transaction(async (tx) => {
    const existing = await tx.appointment.findUnique({
      where: { id: appointmentId },
      include: { timeSlot: true },
    });
    if (!existing) {
      const err = new Error('Appointment booking not found');
      err.statusCode = 404;
      throw err;
    }

    const wasActive = existing.status !== 'CANCELLED';
    const willBeCancelled = status === 'CANCELLED';

    if (wasActive && willBeCancelled && existing.timeSlot) {
      const dec = Math.min(existing.timeSlot.bookedCount, existing.groupSize || 1);
      if (dec > 0) {
        await tx.timeSlot.update({
          where: { id: existing.timeSlotId },
          data: {
            bookedCount: { decrement: dec },
            ...(existing.timeSlot.slotStatus === 'FULL' ? { slotStatus: 'AVAILABLE' } : {}),
          },
        });
      }
    }

    const updated = await tx.appointment.update({
      where: { id: appointmentId },
      data: {
        status,
        ...(adminNotes !== undefined ? { adminNotes } : {}),
      },
      include: {
        user: { select: { id: true, fullName: true, email: true } },
        timeSlot: { include: { country: true, provider: true, visaType: true } },
        dossier: true,
        groupBatch: true,
        notifications: { orderBy: { sentAt: 'desc' } },
      },
    });

    if (willBeCancelled && wasActive) {
      const slotIso = `${existing.timeSlot?.slotDate || ''} ${existing.timeSlot?.startTime || ''}`.trim();
      await dispatchAppointmentCustomerNotification(tx, {
        appointment: updated,
        type: 'BOOKING_CANCELLED',
        title: `Appointment Cancelled (${updated.bookingCode || 'EUROTECH'})`,
        message: `Your appointment (${updated.bookingCode || ''}) scheduled for ${slotIso} has been cancelled. ${adminNotes || ''}`.trim(),
        previousSlotIso: slotIso,
      });
    } else if (status === 'CONFIRMED' && existing.status === 'PENDING') {
      const slotIso = `${existing.timeSlot?.slotDate || ''} ${existing.timeSlot?.startTime || ''}`.trim();
      await dispatchAppointmentCustomerNotification(tx, {
        appointment: updated,
        type: 'BOOKING_CONFIRMED',
        title: `Appointment Confirmed (${updated.bookingCode || 'EUROTECH'})`,
        message: `Your consular appointment (${updated.bookingCode || ''}) for ${slotIso} is confirmed.`,
        newSlotIso: slotIso,
      });
    }

    await recordAppointmentAudit(
      actorId,
      'APPOINTMENT_BOOKING_STATUS_UPDATED',
      { appointmentId, bookingCode: existing.bookingCode, fromStatus: existing.status, toStatus: status },
      tx
    );

    return updated;
  });
}

async function adminRescheduleBooking(appointmentId, { newTimeSlotId, adminNotes, sendNotification = true }, actorId) {
  return await prisma.$transaction(async (tx) => {
    const existing = await tx.appointment.findUnique({
      where: { id: appointmentId },
      include: { timeSlot: true },
    });
    if (!existing) {
      const err = new Error('Booking not found');
      err.statusCode = 404;
      throw err;
    }

    const newSlot = await tx.timeSlot.findUnique({
      where: { id: newTimeSlotId },
      include: { provider: true },
    });
    if (!newSlot || !newSlot.isActive || ['BLOCKED', 'CLOSED', 'DRAFT'].includes(newSlot.slotStatus)) {
      const err = new Error('Target time slot is not available for booking.');
      err.statusCode = 400;
      throw err;
    }

    const neededSeats = existing.groupSize || 1;
    if (newSlot.bookedCount + neededSeats > newSlot.capacity) {
      const err = new Error(
        `Target slot does not have enough capacity (available: ${newSlot.capacity - newSlot.bookedCount}, needed: ${neededSeats}).`
      );
      err.statusCode = 409;
      throw err;
    }

    // Free seats on old slot
    if (existing.timeSlot && existing.status !== 'CANCELLED') {
      const dec = Math.min(existing.timeSlot.bookedCount, neededSeats);
      if (dec > 0) {
        await tx.timeSlot.update({
          where: { id: existing.timeSlotId },
          data: {
            bookedCount: { decrement: dec },
            ...(existing.timeSlot.slotStatus === 'FULL' ? { slotStatus: 'AVAILABLE' } : {}),
          },
        });
      }
    }

    // Reserve seats on new slot
    const newBookedCount = newSlot.bookedCount + neededSeats;
    await tx.timeSlot.update({
      where: { id: newSlot.id },
      data: {
        bookedCount: newBookedCount,
        slotStatus: newBookedCount >= newSlot.capacity ? 'FULL' : 'AVAILABLE',
      },
    });

    const updated = await tx.appointment.update({
      where: { id: appointmentId },
      data: {
        rescheduledFromSlotId: existing.timeSlotId,
        timeSlotId: newSlot.id,
        providerId: newSlot.providerId || existing.providerId,
        visaTypeId: newSlot.visaTypeId || existing.visaTypeId,
        location: newSlot.location,
        status: 'CONFIRMED',
        ...(adminNotes !== undefined ? { adminNotes } : {}),
      },
      include: {
        user: { select: { id: true, fullName: true, email: true } },
        timeSlot: { include: { country: true, provider: true, visaType: true } },
        dossier: true,
        groupBatch: true,
      },
    });

    if (updated.dossierId) {
      await tx.dossier.update({
        where: { id: updated.dossierId },
        data: {
          appointmentDate: newSlot.date,
          appointmentLocation: newSlot.location,
        },
      });
    }

    const prevIso = `${existing.timeSlot?.slotDate || existing.timeSlot?.date?.toISOString().slice(0, 10) || ''} ${existing.timeSlot?.startTime || ''}`.trim();
    const newIso = `${newSlot.slotDate || newSlot.date.toISOString().slice(0, 10)} ${newSlot.startTime}`.trim();

    let notification = null;
    if (sendNotification !== false) {
      notification = await dispatchAppointmentCustomerNotification(tx, {
        appointment: updated,
        type: 'SLOT_RESCHEDULED',
        title: `Appointment Rescheduled (${updated.bookingCode || 'EUROTECH'})`,
        message: `Your consular appointment (${updated.bookingCode || ''}) has been rescheduled from ${prevIso} to ${newIso} at ${newSlot.location} (${newSlot.timezone || 'Asia/Baku'}). ${adminNotes ? `Note: ${adminNotes}` : ''}`.trim(),
        previousSlotIso: prevIso,
        newSlotIso: newIso,
      });
    }

    await recordAppointmentAudit(
      actorId,
      'APPOINTMENT_BOOKING_RESCHEDULED_BY_ADMIN',
      {
        appointmentId,
        bookingCode: updated.bookingCode,
        fromSlotId: existing.timeSlotId,
        toSlotId: newSlot.id,
        prevIso,
        newIso,
        notificationSent: Boolean(notification),
      },
      tx
    );

    return {
      booking: updated,
      notification,
    };
  });
}

// ============================================================================
// TIMEZONE-AWARE SLOT AVAILABILITY & STRICT BOOKING GUARDS (SINGLE SOURCE OF TRUTH)
// ============================================================================

function parseTimeToMinutes(timeStr) {
  if (!timeStr) return null;
  const match = String(timeStr).trim().match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (!match) return null;
  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const ampm = (match[3] || '').toUpperCase();
  if (ampm === 'PM' && hours < 12) hours += 12;
  if (ampm === 'AM' && hours === 12) hours = 0;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function getNowInTimezone(timezone = 'Asia/Baku', referenceDate = new Date()) {
  const safeTz = timezone || 'Asia/Baku';
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(referenceDate);
  } catch {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Baku',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(referenceDate);
  }

  const map = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hour = Number(map.hour === '24' ? 0 : map.hour || 0);
  const minute = Number(map.minute || 0);
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    minutes: hour * 60 + minute,
  };
}

function resolveSlotDateStr(slot) {
  if (slot?.slotDate && /^\d{4}-\d{2}-\d{2}$/.test(String(slot.slotDate))) {
    return String(slot.slotDate);
  }
  if (!slot?.date) return '';
  return new Date(slot.date).toISOString().slice(0, 10);
}

function isSlotStrictlyInFuture(slot, referenceDate = new Date()) {
  const sDate = resolveSlotDateStr(slot);
  if (!sDate) return false;
  const tz = slot.timezone || slot.provider?.timezone || 'Asia/Baku';
  const nowLocal = getNowInTimezone(tz, referenceDate);
  if (sDate < nowLocal.dateStr) return false;
  if (sDate > nowLocal.dateStr) return true;
  const slotMinutes = parseTimeToMinutes(slot.startTime);
  if (slotMinutes === null) return false;
  return slotMinutes > nowLocal.minutes;
}

function isDateExcludedForSlot(slot, exceptions) {
  if (!exceptions || exceptions.length === 0) return false;
  const sDate = resolveSlotDateStr(slot);
  for (const ex of exceptions) {
    if (ex.excludedDate !== sDate) continue;
    if (ex.countryId && slot.countryId !== ex.countryId) continue;
    if (ex.providerId && slot.providerId !== ex.providerId) continue;
    if (ex.scheduleId && slot.scheduleId !== ex.scheduleId) continue;
    return true;
  }
  return false;
}

/**
 * Strictly validates that a TimeSlot is open, published, in the future, not excluded,
 * and has enough remaining seats for neededSeats before booking inside a transaction.
 */
async function assertSlotBookableInTx(tx, slot, neededSeats = 1) {
  if (!slot || !slot.isActive || slot.slotStatus !== 'AVAILABLE') {
    const err = new Error(
      'Selected appointment slot is not available for booking. Please select an open slot from the calendar.'
    );
    err.statusCode = 400;
    throw err;
  }

  if (slot.scheduleId) {
    const schedule =
      slot.schedule ||
      (await tx.appointmentSchedule.findUnique({
        where: { id: slot.scheduleId },
        select: { id: true, status: true },
      }));
    if (!schedule || schedule.status !== 'PUBLISHED') {
      const err = new Error('Selected appointment schedule is not published for customer bookings.');
      err.statusCode = 400;
      throw err;
    }
  }

  if (!isSlotStrictlyInFuture(slot)) {
    const err = new Error(
      'Selected appointment date or time has already passed. Please choose an upcoming open slot.'
    );
    err.statusCode = 400;
    throw err;
  }

  const sDate = resolveSlotDateStr(slot);
  if (sDate) {
    const matchingExceptions = await tx.scheduleException.findMany({
      where: {
        excludedDate: sDate,
        AND: [
          slot.countryId ? { OR: [{ countryId: slot.countryId }, { countryId: null }] } : { countryId: null },
          slot.providerId ? { OR: [{ providerId: slot.providerId }, { providerId: null }] } : { providerId: null },
        ],
      },
      select: { id: true, excludedDate: true, countryId: true, providerId: true, scheduleId: true, reason: true },
    });
    if (isDateExcludedForSlot(slot, matchingExceptions)) {
      const err = new Error(
        'Selected appointment date is closed due to a consular holiday or schedule exception. Please pick another date.'
      );
      err.statusCode = 400;
      throw err;
    }
  }

  const seatsRequired = Math.max(1, Number(neededSeats || 1));
  const remaining = Number(slot.capacity || 0) - Number(slot.bookedCount || 0);
  if (remaining < seatsRequired) {
    const err = new Error(
      `Selected time slot does not have enough capacity (Available: ${Math.max(0, remaining)}, Required: ${seatsRequired}).`
    );
    err.statusCode = 409;
    throw err;
  }

  return true;
}

// ============================================================================
// 5. CUSTOMER / PORTAL AVAILABLE SLOTS & DETERMINISTIC SINGLE-CHANNEL ROUTING
// ============================================================================

function inferStayCategoryFromLegacyCategory(visaCategory) {
  if (!visaCategory) return null;
  const hay = `${visaCategory.code || ''} ${visaCategory.nameEn || ''} ${visaCategory.nameAz || ''}`;
  if (/(LONG|NATIONAL|WORK|STUDY|RESIDEN|FAMILY_REUN|TYPE[_\s-]?D|\bD\b|_D\b)/i.test(hay)) {
    return 'LONG';
  }
  return 'SHORT';
}

/**
 * Deterministically resolves the SINGLE designated AppointmentProvider (either
 * VISA_APPLICATION_CENTRE or EMBASSY — never both) for a given dossier / visaType / visaPurpose.
 *
 * Priority order:
 *  1. Explicit Purpose mapping (ProviderVisaPurpose)
 *  2. Explicit VisaType mapping (ProviderVisaType)
 *  3. Consular stayCategory rule (LONG -> EMBASSY; SHORT/TRANSIT -> VISA_APPLICATION_CENTRE,
 *     falling back to the country's only available channel if the preferred channel does not exist)
 *  4. Deterministic single-winner tie-breaker (isDefault -> stayCategory -> isPrimary -> published schedule)
 */
async function resolveDesignatedProviderForVisa({
  dossierId,
  countryId,
  visaTypeId,
  visaPurposeId,
  applicantCountryCode = 'AZ',
} = {}) {
  let effectiveCountryId = countryId || null;
  let effectiveVisaTypeId = visaTypeId || null;
  let effectiveVisaPurposeId = visaPurposeId || null;
  let effectiveStayCategory = null;
  let legacyVisaCategory = null;

  // Step 1: Hydrate context from Dossier if dossierId is supplied
  if (dossierId) {
    const dossier = await prisma.dossier.findUnique({
      where: { id: dossierId },
      select: {
        id: true,
        countryId: true,
        visaTypeId: true,
        visaPurposeId: true,
        visaCategoryId: true,
        visaCategory: { select: { id: true, code: true, nameEn: true, nameAz: true } },
        visaType: { select: { id: true, stayCategory: true, code: true, nameEn: true } },
        visaPurpose: {
          select: {
            id: true,
            visaTypeId: true,
            visaType: { select: { id: true, stayCategory: true, code: true, nameEn: true } },
          },
        },
      },
    });
    if (dossier) {
      if (!effectiveCountryId) effectiveCountryId = dossier.countryId || null;
      if (!effectiveVisaPurposeId) effectiveVisaPurposeId = dossier.visaPurposeId || null;
      if (!effectiveVisaTypeId) {
        effectiveVisaTypeId = dossier.visaTypeId || dossier.visaPurpose?.visaTypeId || null;
      }
      if (dossier.visaType?.stayCategory) {
        effectiveStayCategory = dossier.visaType.stayCategory;
      } else if (dossier.visaPurpose?.visaType?.stayCategory) {
        effectiveStayCategory = dossier.visaPurpose.visaType.stayCategory;
      }
      legacyVisaCategory = dossier.visaCategory || null;

      // Legacy dossier fallback (visaTypeId & visaPurposeId both null -> match legacyVisaCategoryId)
      if (!effectiveVisaPurposeId && !effectiveVisaTypeId && dossier.visaCategoryId) {
        const matchedPurpose = await prisma.visaPurpose.findFirst({
          where: {
            legacyVisaCategoryId: dossier.visaCategoryId,
            ...(effectiveCountryId ? { visaType: { countryId: effectiveCountryId } } : {}),
          },
          include: { visaType: true },
          orderBy: { displayOrder: 'asc' },
        });
        if (matchedPurpose) {
          effectiveVisaPurposeId = matchedPurpose.id;
          effectiveVisaTypeId = matchedPurpose.visaTypeId;
          effectiveStayCategory = matchedPurpose.visaType?.stayCategory || null;
        }
      }
    }
  }

  // Step 2: If visaPurposeId is present without visaTypeId / stayCategory, resolve parent VisaType
  if (effectiveVisaPurposeId && (!effectiveVisaTypeId || !effectiveStayCategory || !effectiveCountryId)) {
    const purposeRow = await prisma.visaPurpose.findUnique({
      where: { id: effectiveVisaPurposeId },
      include: { visaType: true },
    });
    if (purposeRow) {
      if (!effectiveVisaTypeId) effectiveVisaTypeId = purposeRow.visaTypeId;
      if (!effectiveStayCategory) effectiveStayCategory = purposeRow.visaType?.stayCategory || null;
      if (!effectiveCountryId) effectiveCountryId = purposeRow.visaType?.countryId || null;
    }
  }

  // Step 3: If visaTypeId is present without stayCategory / countryId, resolve VisaType
  if (effectiveVisaTypeId && (!effectiveStayCategory || !effectiveCountryId)) {
    const vtRow = await prisma.visaType.findUnique({
      where: { id: effectiveVisaTypeId },
      select: { id: true, countryId: true, stayCategory: true },
    });
    if (vtRow) {
      if (!effectiveStayCategory) effectiveStayCategory = vtRow.stayCategory || null;
      if (!effectiveCountryId) effectiveCountryId = vtRow.countryId || null;
    }
  }

  // Step 4: Fallback stayCategory heuristic for legacy dossiers with only VisaCategory
  if (!effectiveStayCategory && legacyVisaCategory) {
    effectiveStayCategory = inferStayCategoryFromLegacyCategory(legacyVisaCategory);
  }

  const providerWhere = {
    status: 'ACTIVE',
    ...(effectiveCountryId ? { countryId: effectiveCountryId } : {}),
    ...(applicantCountryCode ? { applicantCountryCode: String(applicantCountryCode).toUpperCase() } : {}),
  };

  const allCountryProviders = await prisma.appointmentProvider.findMany({
    where: providerWhere,
    include: {
      country: true,
      embassy: true,
      visaApplicationCentre: true,
      servedVisaTypes: { where: { isActive: true }, include: { visaType: true } },
      servedPurposes: { where: { isActive: true }, include: { visaPurpose: true } },
    },
    orderBy: [{ providerType: 'desc' }, { displayName: 'asc' }],
  });

  const isScopedQuery = Boolean(dossierId || effectiveVisaTypeId || effectiveVisaPurposeId || effectiveStayCategory);

  const resolvedContext = {
    countryId: effectiveCountryId,
    visaTypeId: effectiveVisaTypeId,
    visaPurposeId: effectiveVisaPurposeId,
    stayCategory: effectiveStayCategory,
  };

  if (allCountryProviders.length === 0) {
    return {
      designatedProvider: null,
      allCountryProviders: [],
      routingReason: 'NO_ACTIVE_PROVIDER',
      isScopedQuery,
      resolvedContext,
    };
  }

  if (!isScopedQuery) {
    return {
      designatedProvider: allCountryProviders[0],
      allCountryProviders,
      routingReason: 'UNSCOPED_COUNTRY_QUERY',
      isScopedQuery: false,
      resolvedContext,
    };
  }

  // 4-Tier Deterministic Channel Resolution
  let candidates = [];
  let routingReason = 'PRIMARY_FALLBACK';

  // Tier 1: Explicit Purpose Mapping (overrides VisaType default when configured)
  if (effectiveVisaPurposeId) {
    const purposeMatches = allCountryProviders.filter((p) =>
      p.servedPurposes.some((sp) => sp.visaPurposeId === effectiveVisaPurposeId)
    );
    if (purposeMatches.length > 0) {
      candidates = purposeMatches;
      routingReason = 'PURPOSE_MAPPING';
    }
  }

  // Tier 2: Explicit VisaType Mapping
  if (candidates.length === 0 && effectiveVisaTypeId) {
    const typeMatches = allCountryProviders.filter((p) =>
      p.servedVisaTypes.some((svt) => svt.visaTypeId === effectiveVisaTypeId)
    );
    if (typeMatches.length > 0) {
      candidates = typeMatches;
      routingReason = 'VISA_TYPE_MAPPING';
    }
  }

  // Tier 3: Consular Stay Category Default (LONG -> EMBASSY; SHORT/TRANSIT -> VAC)
  const preferredChannelType =
    String(effectiveStayCategory || '').toUpperCase() === 'LONG' ? 'EMBASSY' : 'VISA_APPLICATION_CENTRE';

  if (candidates.length === 0) {
    const channelMatches = allCountryProviders.filter((p) => p.providerType === preferredChannelType);
    if (channelMatches.length > 0) {
      candidates = channelMatches;
      routingReason = 'STAY_CATEGORY_DEFAULT';
    } else {
      // Country has only the opposite channel configured (e.g., Embassy-only country for Short Stay)
      candidates = [...allCountryProviders];
      routingReason = 'SINGLE_CHANNEL_COUNTRY_FALLBACK';
    }
  }

  // Tier 4: Deterministic Single Winner Tie-Breaker (guarantee STRICTLY ONE provider)
  let designatedProvider = candidates[0];
  if (candidates.length > 1) {
    let pool = [...candidates];

    // 4a. Prefer provider explicitly flagged isDefault for this visaTypeId
    if (effectiveVisaTypeId) {
      const defaultMapped = pool.filter((p) =>
        p.servedVisaTypes.some((svt) => svt.visaTypeId === effectiveVisaTypeId && svt.isDefault)
      );
      if (defaultMapped.length > 0) pool = defaultMapped;
    }

    // 4b. Prefer matching stayCategory channel (avoid mixing EMBASSY and VAC)
    if (pool.length > 1 && effectiveStayCategory) {
      const byStay = pool.filter((p) => p.providerType === preferredChannelType);
      if (byStay.length > 0) pool = byStay;
    }

    // 4c. Prefer primary office flag
    if (pool.length > 1) {
      const primaries = pool.filter(
        (p) => Boolean(p.visaApplicationCentre?.isPrimary) || Boolean(p.embassy?.isPrimary)
      );
      if (primaries.length > 0) pool = primaries;
    }

    // 4d. Prefer provider with a PUBLISHED schedule for this visaType / purpose
    if (pool.length > 1) {
      const publishedSchedules = await prisma.appointmentSchedule.findMany({
        where: {
          providerId: { in: pool.map((p) => p.id) },
          status: 'PUBLISHED',
          ...(effectiveVisaTypeId ? { visaTypeId: effectiveVisaTypeId } : {}),
        },
        select: { providerId: true, visaPurposeId: true },
      });
      if (publishedSchedules.length > 0) {
        const exactPurposeSch = effectiveVisaPurposeId
          ? publishedSchedules.find((s) => s.visaPurposeId === effectiveVisaPurposeId)
          : null;
        const winId = (exactPurposeSch || publishedSchedules[0]).providerId;
        const matched = pool.find((p) => p.id === winId);
        if (matched) pool = [matched];
      }
    }

    designatedProvider = pool[0];
  }

  return {
    designatedProvider,
    allCountryProviders,
    routingReason,
    isScopedQuery: true,
    resolvedContext,
  };
}

async function getCustomerPublishedSlots({
  dossierId,
  countryId,
  visaTypeId,
  visaPurposeId,
  providerId,
  applicantCountryCode = 'AZ',
  monthKey,
  groupSize = 1,
} = {}) {
  const minSeats = Math.max(1, Number(groupSize || 1));
  const serverToday = getNowInTimezone('Asia/Baku').dateStr;

  // 1. Deterministically resolve the SINGLE designated AppointmentProvider (VAC or Embassy)
  const resolution = await resolveDesignatedProviderForVisa({
    dossierId,
    countryId,
    visaTypeId,
    visaPurposeId,
    applicantCountryCode,
  });

  const {
    designatedProvider,
    allCountryProviders,
    routingReason,
    isScopedQuery,
    resolvedContext,
  } = resolution;

  const effectiveCountryId = resolvedContext.countryId || countryId || null;
  const effectiveVisaTypeId = resolvedContext.visaTypeId || visaTypeId || null;
  const effectiveVisaPurposeId = resolvedContext.visaPurposeId || visaPurposeId || null;

  // When scoped by dossier/visaType/visaPurpose, strictly lock to the SINGLE designated provider
  const providers = isScopedQuery
    ? designatedProvider
      ? [designatedProvider]
      : []
    : allCountryProviders;

  // Never leak orphan legacy slots if a country/visa has no active configured provider
  if ((effectiveCountryId || isScopedQuery) && providers.length === 0) {
    return {
      designatedProvider: null,
      routingReason,
      resolvedContext,
      providers: [],
      slots: [],
      availableDates: [],
      availableMonths: [],
      serverToday,
    };
  }

  const providerIds = providers.map((p) => p.id);

  // 2. Query ONLY PUBLISHED / AVAILABLE slots strictly scoped to resolved provider(s)
  const andClauses = [
    {
      OR: [
        { scheduleId: null },
        { schedule: { status: 'PUBLISHED' } },
      ],
    },
  ];
  if (effectiveVisaTypeId) {
    andClauses.push({ OR: [{ visaTypeId: effectiveVisaTypeId }, { visaTypeId: null }] });
  }
  if (effectiveVisaPurposeId) {
    andClauses.push({ OR: [{ visaPurposeId: effectiveVisaPurposeId }, { visaPurposeId: null }] });
  }

  const slotWhere = {
    isActive: true,
    slotStatus: 'AVAILABLE',
    ...(monthKey ? { monthKey } : {}),
    ...(effectiveCountryId ? { countryId: effectiveCountryId } : {}),
    ...(providerIds.length > 0 ? { providerId: { in: providerIds } } : {}),
    AND: andClauses,
  };

  const exceptionWhere = {
    excludedDate: { gte: serverToday },
    ...(monthKey ? { monthKey } : {}),
    AND: [
      effectiveCountryId ? { OR: [{ countryId: effectiveCountryId }, { countryId: null }] } : {},
      providerIds.length > 0 ? { OR: [{ providerId: { in: providerIds } }, { providerId: null }] } : {},
    ],
  };

  const [rawSlots, exceptions] = await Promise.all([
    prisma.timeSlot.findMany({
      where: slotWhere,
      include: {
        provider: {
          include: {
            embassy: true,
            visaApplicationCentre: true,
          },
        },
        visaType: true,
        visaPurpose: true,
      },
    }),
    prisma.scheduleException.findMany({
      where: exceptionWhere,
      select: { id: true, excludedDate: true, countryId: true, providerId: true, scheduleId: true, reason: true },
    }),
  ]);

  const nowRef = new Date();

  // 3. Strictly filter out past dates, today's already-passed times, excluded holidays, and full/under-capacity slots
  const allEligibleOpenSlots = rawSlots
    .filter((s) => {
      if (s.capacity - s.bookedCount < minSeats) return false;
      if (!isSlotStrictlyInFuture(s, nowRef)) return false;
      if (isDateExcludedForSlot(s, exceptions)) return false;
      return true;
    })
    .map((s) => {
      const sDate = resolveSlotDateStr(s);
      return {
        ...s,
        slotDate: sDate,
        availableCapacity: Math.max(0, s.capacity - s.bookedCount),
        isFull: false,
      };
    })
    .sort((a, b) => {
      if (a.slotDate !== b.slotDate) return a.slotDate.localeCompare(b.slotDate);
      const ma = parseTimeToMinutes(a.startTime) ?? 0;
      const mb = parseTimeToMinutes(b.startTime) ?? 0;
      return ma - mb;
    });

  // 4. Annotate each provider with its real open slot & open date counts
  const enrichedProviders = providers.map((p) => {
    const pSlots = allEligibleOpenSlots.filter((s) => s.providerId === p.id);
    const pDates = new Set(pSlots.map((s) => s.slotDate));
    return {
      ...p,
      openSlotsCount: pSlots.length,
      openDatesCount: pDates.size,
    };
  });

  const enrichedDesignated = isScopedQuery ? enrichedProviders[0] || null : enrichedProviders[0] || null;

  // 5. Enforce providerId scoping (if caller explicitly requests a non-designated providerId, return empty slots)
  const slots = providerId
    ? allEligibleOpenSlots.filter((s) => s.providerId === providerId)
    : allEligibleOpenSlots;

  const dateMap = new Map();
  const monthSet = new Set();
  for (const s of slots) {
    const dKey = s.slotDate;
    monthSet.add(dKey.slice(0, 7));
    if (!dateMap.has(dKey)) {
      dateMap.set(dKey, {
        date: dKey,
        openSlotsCount: 0,
        totalAvailableSeats: 0,
      });
    }
    const entry = dateMap.get(dKey);
    entry.openSlotsCount += 1;
    entry.totalAvailableSeats += s.availableCapacity;
  }

  return {
    designatedProvider: enrichedDesignated,
    routingReason,
    resolvedContext,
    providers: enrichedProviders,
    slots,
    availableDates: Array.from(dateMap.values()),
    availableMonths: Array.from(monthSet).sort(),
    serverToday,
  };
}

async function listUserAppointmentNotifications(userId) {
  return prisma.appointmentNotification.findMany({
    where: { userId },
    orderBy: { sentAt: 'desc' },
    take: 30,
    include: {
      appointment: {
        include: {
          timeSlot: {
            include: { country: true, provider: true },
          },
        },
      },
    },
  });
}

async function markAppointmentNotificationRead(notificationId, userId) {
  return prisma.appointmentNotification.updateMany({
    where: { id: notificationId, userId },
    data: { readAt: new Date() },
  });
}

module.exports = {
  listAppointmentProviders,
  saveAppointmentProvider,
  updateProviderVisaMappings,
  listAppointmentSchedules,
  createOrUpdateMonthlySchedule,
  computeScheduleGenerationPlan,
  generateMonthlyScheduleSlots,
  publishAppointmentSchedule,
  closeOrArchiveAppointmentSchedule,
  getAppointmentCalendar,
  listScheduleExceptions,
  createScheduleException,
  deleteScheduleException,
  createManualSlot,
  updateSlot,
  deleteSlot,
  listBookings,
  updateBookingStatus,
  adminRescheduleBooking,
  getCustomerPublishedSlots,
  resolveDesignatedProviderForVisa,
  listUserAppointmentNotifications,
  markAppointmentNotificationRead,
  nextBookingCode,
  parseTimeToMinutes,
  getNowInTimezone,
  resolveSlotDateStr,
  isSlotStrictlyInFuture,
  isDateExcludedForSlot,
  assertSlotBookableInTx,
};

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

async function api(method, endpoint, { token, body } = {}) {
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
    json = null;
  }
  return { status: res.status, ok: res.ok, text, json };
}

async function run() {
  const stamp = Date.now().toString().slice(-6);
  const cleanup = {
    userIds: [],
    groupBatchIds: [],
    dossierIds: [],
    applicantIds: [],
    appointmentIds: [],
    slotIds: [],
    promoIds: [],
  };

  try {
    console.log('=== Admin Unified Global Search & Cross-Module Group Passport/Full-Name Search E2E ===');

    // 1. Seed Executive Admin + Restricted Operator (ONLY dossiers.view) + Tour Operator & Corporate Partner
    const adminUser = await prisma.user.create({
      data: {
        email: `usearch_admin_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Unified Search Admin',
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(adminUser.id);
    const adminToken = mintToken(adminUser);

    const restrictedOp = await prisma.user.create({
      data: {
        email: `usearch_op_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Dossiers Only Officer',
        role: 'OPERATOR',
        accountStatus: 'ACTIVE',
        adminPermissionsJson: {
          dashboard: { view: false, manage: false },
          dossiers: { view: true, manage: false },
          destinations: { view: false, manage: false },
          appointments: { view: false, manage: false },
          financials: { view: false, manage: false },
          promo_codes: { view: false, manage: false },
          users: { view: false, manage: false },
          audit_logs: { view: false, manage: false },
          settings: { view: false, manage: false },
        },
      },
    });
    cleanup.userIds.push(restrictedOp.id);
    const opToken = mintToken(restrictedOp);

    const agentUser = await prisma.user.create({
      data: {
        email: `usearch_agent_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Elnur Travel Director',
        phone: `+9945077${stamp}`,
        companyName: `Caspian Voyages ${stamp}`,
        role: 'AGENT_TUR_OPERATOR',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(agentUser.id);

    const corpUser = await prisma.user.create({
      data: {
        email: `usearch_corp_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Sevinc HR Lead',
        phone: `+9945588${stamp}`,
        companyName: `Nordic Energy Baku ${stamp}`,
        role: 'CORPORATE_HR',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(corpUser.id);

    // 2. Seed Country, Category, Open Slot, Promo Code, Tour Group (3 members), Corporate Batch (2 members)
    const country = await prisma.country.findFirst();
    const category = await prisma.visaCategory.findFirst({ where: { countryId: country.id } });
    const futureDate = new Date(Date.now() + 25 * 86400 * 1000);
    const slotDateStr = futureDate.toISOString().slice(0, 10);

    const slot = await prisma.timeSlot.create({
      data: {
        country: { connect: { id: country.id } },
        date: futureDate,
        slotDate: slotDateStr,
        monthKey: slotDateStr.slice(0, 7),
        startTime: '14:00',
        location: 'EuroTech Search Test Center',
        capacity: 15,
        bookedCount: 5,
        slotStatus: 'AVAILABLE',
        isActive: true,
      },
    });
    cleanup.slotIds.push(slot.id);

    const promo = await prisma.promoCode.create({
      data: {
        code: `USRCH${stamp}`,
        title: `Global Search Campaign ${stamp}`,
        discountType: 'PERCENTAGE',
        discountValue: 15,
        status: 'ACTIVE',
        applicableScope: 'ALL',
      },
    });
    cleanup.promoIds.push(promo.id);

    const tourBatch = await prisma.groupBatch.create({
      data: {
        code: `GRP-SRCH-${stamp}`,
        portalType: 'GROUP_AGENT',
        userId: agentUser.id,
        name: `Prague Discovery Group ${stamp}`,
        destination: country.nameEn || 'Hungary',
        status: 'PROCESSING',
      },
    });
    cleanup.groupBatchIds.push(tourBatch.id);

    const tourDossier = await prisma.dossier.create({
      data: {
        dossierNumber: `DOSS-GRP-${stamp}`,
        portalType: 'GROUP_AGENT',
        userId: agentUser.id,
        groupBatchId: tourBatch.id,
        countryId: country.id,
        visaCategoryId: category.id,
        status: 'UNDER_REVIEW',
        appliedPromoCode: promo.code,
        totalAmount: 540,
      },
    });
    cleanup.dossierIds.push(tourDossier.id);

    const targetPassport = `AZ99${stamp}`;
    const tourMembers = [
      { firstName: 'Ramin', lastName: `Mammadli_${stamp}`, passportNumber: `AZ11${stamp}`, familyRole: 'PRIMARY', displayOrder: 0 },
      { firstName: 'Nargiz', lastName: `Quliyeva_${stamp}`, passportNumber: `AZ22${stamp}`, familyRole: 'OTHER', displayOrder: 1 },
      { firstName: 'Farhad', lastName: `Rustamov_${stamp}`, passportNumber: targetPassport, familyRole: 'OTHER', displayOrder: 2 },
    ];
    const createdTourApps = [];
    for (const m of tourMembers) {
      const app = await prisma.applicant.create({
        data: { dossierId: tourDossier.id, ...m, nationality: 'AZ' },
      });
      createdTourApps.push(app);
      cleanup.applicantIds.push(app.id);
    }
    const targetMember = createdTourApps[2];

    const tourBooking = await prisma.appointment.create({
      data: {
        bookingCode: `AP-SRCH-${stamp}`,
        userId: agentUser.id,
        timeSlotId: slot.id,
        dossierId: tourDossier.id,
        groupBatchId: tourBatch.id,
        groupSize: 3,
        status: 'CONFIRMED',
        location: slot.location,
      },
    });
    cleanup.appointmentIds.push(tourBooking.id);

    // Corporate group
    const corpBatch = await prisma.groupBatch.create({
      data: {
        code: `BCH-SRCH-${stamp}`,
        portalType: 'CORPORATE',
        userId: corpUser.id,
        name: `Vienna Executive Forum ${stamp}`,
        destination: country.nameEn || 'Hungary',
        status: 'PROCESSING',
      },
    });
    cleanup.groupBatchIds.push(corpBatch.id);

    const corpDossier = await prisma.dossier.create({
      data: {
        dossierNumber: `DOSS-CORP-${stamp}`,
        portalType: 'CORPORATE',
        userId: corpUser.id,
        groupBatchId: corpBatch.id,
        countryId: country.id,
        visaCategoryId: category.id,
        status: 'RECEIVED',
        totalAmount: 420,
      },
    });
    cleanup.dossierIds.push(corpDossier.id);

    const corpPassport = `AZ88${stamp}`;
    const corpApps = [
      { firstName: 'Vugar', lastName: `Haciyev_${stamp}`, passportNumber: `AZ77${stamp}`, familyRole: 'PRIMARY', displayOrder: 0 },
      { firstName: 'Lamiya', lastName: `Abbasova_${stamp}`, passportNumber: corpPassport, familyRole: 'OTHER', displayOrder: 1 },
    ];
    let targetCorpMember = null;
    for (const m of corpApps) {
      const app = await prisma.applicant.create({
        data: { dossierId: corpDossier.id, ...m, nationality: 'AZ' },
      });
      if (m.passportNumber === corpPassport) targetCorpMember = app;
      cleanup.applicantIds.push(app.id);
    }

    // 3. Test All Dossiers search by 3rd Tour Group member's passport (exact + spaced lowercase!)
    const byExactPassport = await api('GET', `/admin/dossiers?search=${encodeURIComponent(targetPassport)}`, {
      token: adminToken,
    });
    const matchedTourExact = (byExactPassport.json?.data?.dossiers || []).find((d) => d.id === tourDossier.id);
    assert(
      byExactPassport.status === 200 &&
        matchedTourExact &&
        matchedTourExact.applicants.length === 3 &&
        Array.isArray(matchedTourExact.matchedApplicantIds) &&
        matchedTourExact.matchedApplicantIds.includes(targetMember.id),
      'All Dossiers search by 3rd group member passport returns full group dossier and flags matchedApplicantIds',
      `found=${Boolean(matchedTourExact)}, matched=${JSON.stringify(matchedTourExact?.matchedApplicantIds)}`
    );

    const spacedLowerPassport = `az 99 ${stamp}`;
    const bySpacedPassport = await api('GET', `/admin/dossiers?search=${encodeURIComponent(spacedLowerPassport)}`, {
      token: adminToken,
    });
    const matchedSpaced = (bySpacedPassport.json?.data?.dossiers || []).find((d) => d.id === tourDossier.id);
    assert(
      bySpacedPassport.status === 200 && Boolean(matchedSpaced) && matchedSpaced.matchedApplicantIds.includes(targetMember.id),
      'All Dossiers search tolerates whitespace and lowercase in passport numbers ("az 99 ...")',
      `found=${Boolean(matchedSpaced)}`
    );

    // 4. Test All Dossiers search by multi-word FULL NAME ("First Last" and reversed "Last First") of non-primary members
    const fullNameQuery = `Farhad Rustamov_${stamp}`;
    const byFullName = await api('GET', `/admin/dossiers?search=${encodeURIComponent(fullNameQuery)}`, {
      token: adminToken,
    });
    const matchedFullName = (byFullName.json?.data?.dossiers || []).find((d) => d.id === tourDossier.id);
    assert(
      byFullName.status === 200 &&
        Boolean(matchedFullName) &&
        matchedFullName.matchedApplicantIds.includes(targetMember.id),
      'All Dossiers search by non-primary member FULL NAME ("First Last") returns their group dossier',
      `found=${Boolean(matchedFullName)}`
    );

    const reversedCorpName = `Abbasova_${stamp} Lamiya`;
    const byReversedName = await api('GET', `/admin/dossiers?search=${encodeURIComponent(reversedCorpName)}`, {
      token: adminToken,
    });
    const matchedReversed = (byReversedName.json?.data?.dossiers || []).find((d) => d.id === corpDossier.id);
    assert(
      byReversedName.status === 200 &&
        Boolean(matchedReversed) &&
        matchedReversed.matchedApplicantIds.includes(targetCorpMember.id),
      'All Dossiers search by reversed Corporate member full name ("Last First") returns Corporate group dossier',
      `found=${Boolean(matchedReversed)}`
    );

    // 5. Test All Dossiers search by Booking Code and Promo Code
    const byBookingCode = await api('GET', `/admin/dossiers?search=${encodeURIComponent(tourBooking.bookingCode)}`, {
      token: adminToken,
    });
    const byPromoCode = await api('GET', `/admin/dossiers?search=${encodeURIComponent(promo.code)}`, {
      token: adminToken,
    });
    assert(
      (byBookingCode.json?.data?.dossiers || []).some((d) => d.id === tourDossier.id) &&
        (byPromoCode.json?.data?.dossiers || []).some((d) => d.id === tourDossier.id),
      'All Dossiers search resolves dossiers by linked appointment bookingCode and appliedPromoCode',
      `bookingFound=${(byBookingCode.json?.data?.dossiers || []).some((d) => d.id === tourDossier.id)}, promoFound=${(byPromoCode.json?.data?.dossiers || []).some((d) => d.id === tourDossier.id)}`
    );

    // 6. Test Unified Global Search endpoint (GET /admin/search) for passport, full name, promo, user phone
    const globalPassport = await api('GET', `/admin/search?q=${encodeURIComponent(targetPassport)}`, {
      token: adminToken,
    });
    const gsDossier = (globalPassport.json?.data?.sections?.dossiers || []).find((d) => d.id === tourDossier.id);
    const gsBooking = (globalPassport.json?.data?.sections?.appointments || []).find((b) => b.id === tourBooking.id);
    assert(
      globalPassport.status === 200 &&
        Boolean(gsDossier) &&
        gsDossier.matchedApplicants.some((m) => m.id === targetMember.id && m.passportNumber === targetPassport) &&
        Boolean(gsBooking),
      'GET /admin/search by group member passport returns BOTH the group dossier (with matchedApplicants) AND group booking',
      `dossier=${Boolean(gsDossier)}, booking=${Boolean(gsBooking)}`
    );

    const globalPromo = await api('GET', `/admin/search?q=${encodeURIComponent(promo.code)}`, {
      token: adminToken,
    });
    assert(
      globalPromo.status === 200 &&
        (globalPromo.json?.data?.sections?.promoCodes || []).some((p) => p.id === promo.id) &&
        (globalPromo.json?.data?.sections?.dossiers || []).some((d) => d.id === tourDossier.id),
      'GET /admin/search by promo code finds both the promo campaign and linked dossier',
      `promos=${globalPromo.json?.data?.sections?.promoCodes?.length}, dossiers=${globalPromo.json?.data?.sections?.dossiers?.length}`
    );

    const globalPhone = await api('GET', `/admin/search?q=${encodeURIComponent(agentUser.phone)}`, {
      token: adminToken,
    });
    assert(
      globalPhone.status === 200 &&
        (globalPhone.json?.data?.sections?.users || []).some((u) => u.id === agentUser.id),
      'GET /admin/search by phone number locates the partner account cleanly',
      `users=${globalPhone.json?.data?.sections?.users?.length}`
    );

    // 7. Permission isolation on GET /admin/search: restricted Operator (ONLY dossiers.view) sees dossiers ONLY!
    const opGlobalPromo = await api('GET', `/admin/search?q=${encodeURIComponent(promo.code)}`, {
      token: opToken,
    });
    const opGlobalPhone = await api('GET', `/admin/search?q=${encodeURIComponent(agentUser.phone)}`, {
      token: opToken,
    });
    assert(
      opGlobalPromo.status === 200 &&
        (opGlobalPromo.json?.data?.sections?.dossiers || []).some((d) => d.id === tourDossier.id) &&
        (opGlobalPromo.json?.data?.sections?.promoCodes || []).length === 0 &&
        opGlobalPhone.status === 200 &&
        (opGlobalPhone.json?.data?.sections?.users || []).length === 0,
      'GET /admin/search strictly enforces granular permissions (dossiers-only operator never sees promoCodes or users)',
      `opPromos=${opGlobalPromo.json?.data?.sections?.promoCodes?.length}, opUsers=${opGlobalPhone.json?.data?.sections?.users?.length}`
    );

    // 8. Bookings search by full name ("First Last") & Users search by phone
    const bookingsByFullName = await api(
      'GET',
      `/admin/vcms/appointments/bookings?search=${encodeURIComponent(fullNameQuery)}`,
      { token: adminToken }
    );
    const usersByPhone = await api(
      'GET',
      `/admin/vcms/users?category=PORTAL_USERS&search=${encodeURIComponent(corpUser.phone)}`,
      { token: adminToken }
    );
    assert(
      bookingsByFullName.status === 200 &&
        (bookingsByFullName.json?.data?.bookings || []).some((b) => b.id === tourBooking.id) &&
        usersByPhone.status === 200 &&
        (usersByPhone.json?.data?.users || []).some((u) => u.id === corpUser.id),
      'Appointments bookings full-name search and Users phone search both return exact matches',
      `bookingMatch=${(bookingsByFullName.json?.data?.bookings || []).some((b) => b.id === tourBooking.id)}, userMatch=${(usersByPhone.json?.data?.users || []).some((u) => u.id === corpUser.id)}`
    );
  } finally {
    if (cleanup.appointmentIds.length > 0) {
      await prisma.appointment.deleteMany({ where: { id: { in: cleanup.appointmentIds } } }).catch(() => {});
    }
    if (cleanup.applicantIds.length > 0) {
      await prisma.applicant.deleteMany({ where: { id: { in: cleanup.applicantIds } } }).catch(() => {});
    }
    if (cleanup.dossierIds.length > 0) {
      await prisma.dossier.deleteMany({ where: { id: { in: cleanup.dossierIds } } }).catch(() => {});
    }
    if (cleanup.groupBatchIds.length > 0) {
      await prisma.groupBatch.deleteMany({ where: { id: { in: cleanup.groupBatchIds } } }).catch(() => {});
    }
    if (cleanup.slotIds.length > 0) {
      await prisma.timeSlot.deleteMany({ where: { id: { in: cleanup.slotIds } } }).catch(() => {});
    }
    if (cleanup.promoIds.length > 0) {
      await prisma.promoCode.deleteMany({ where: { id: { in: cleanup.promoIds } } }).catch(() => {});
    }
    if (cleanup.userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } }).catch(() => {});
    }
    await prisma.$disconnect();
  }

  console.log(`\n=== SUMMARY: ${passed} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Unhandled E2E error:', err);
  process.exit(1);
});

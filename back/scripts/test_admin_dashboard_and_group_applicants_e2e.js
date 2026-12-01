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
  };

  try {
    console.log('=== Admin Dashboard Resilience & Corporate/Tour Operator Group Applicants E2E ===');

    // 1. Seed Executive Admin + Corporate HR + Tour Operator users
    const adminUser = await prisma.user.create({
      data: {
        email: `dashgrp_admin_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Executive Analytics Admin',
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(adminUser.id);
    const adminToken = mintToken(adminUser);

    const corpUser = await prisma.user.create({
      data: {
        email: `dashgrp_corp_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Nigar Corporate HR',
        companyName: `AzTech Mobility ${stamp}`,
        role: 'CORPORATE_HR',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(corpUser.id);

    const agentUser = await prisma.user.create({
      data: {
        email: `dashgrp_agent_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Orkhan Tour Agent',
        companyName: `Baku Silkway Tours ${stamp}`,
        role: 'AGENT_TUR_OPERATOR',
        accountStatus: 'ACTIVE',
      },
    });
    cleanup.userIds.push(agentUser.id);

    // 2. Verify ALL 20 (range x portalType) dashboard analytics requests + StrictMode burst succeed cleanly
    const ranges = ['7D', '30D', '90D', '12M', 'ALL'];
    const portals = ['ALL', 'INDIVIDUAL', 'GROUP_AGENT', 'CORPORATE'];
    let matrixOk = 0;
    for (const r of ranges) {
      for (const p of portals) {
        const res = await api('GET', `/admin/analytics?range=${r}&portalType=${p}`, { token: adminToken });
        if (res.status === 200 && res.json?.data?.analytics?.kpis) {
          matrixOk += 1;
        }
      }
    }
    assert(
      matrixOk === 20,
      'GET /admin/analytics succeeds across all 20 range x portalType combinations',
      `ok=${matrixOk}/20`
    );

    const burstRes = await Promise.all([
      api('GET', '/admin/analytics?range=30D', { token: adminToken }),
      api('GET', '/admin/analytics?range=30D', { token: adminToken }),
      api('GET', '/admin/dossiers?limit=8', { token: adminToken }),
      api('GET', '/admin/dossiers?limit=8', { token: adminToken }),
      api('GET', '/admin/metrics', { token: adminToken }),
    ]);
    assert(
      burstRes.every((r) => r.status === 200),
      'Concurrent StrictMode-style Admin Dashboard burst returns 200 for all calls',
      `statuses=${JSON.stringify(burstRes.map((r) => r.status))}`
    );

    // 3. Resolve an active country & visaCategory + create open TimeSlot for booking verification
    const country = await prisma.country.findFirst();
    const category = await prisma.visaCategory.findFirst({ where: { countryId: country.id } });
    const futureDate = new Date(Date.now() + 20 * 86400 * 1000);
    const slotDateStr = futureDate.toISOString().slice(0, 10);

    const slot = await prisma.timeSlot.create({
      data: {
        country: { connect: { id: country.id } },
        date: futureDate,
        slotDate: slotDateStr,
        monthKey: slotDateStr.slice(0, 7),
        startTime: '10:30',
        location: 'EuroTech Central Biometrics Desk',
        capacity: 20,
        bookedCount: 9,
        slotStatus: 'AVAILABLE',
        isActive: true,
      },
    });
    cleanup.slotIds.push(slot.id);

    // 4. Create 4-employee CORPORATE GroupBatch (3 on main dossier + 1 on sibling dossier to verify multi-dossier aggregation!)
    const corpBatch = await prisma.groupBatch.create({
      data: {
        code: `BCH-TEST-${stamp}`,
        portalType: 'CORPORATE',
        userId: corpUser.id,
        name: `Frankfurt Tech Summit ${stamp}`,
        destination: country.nameEn || 'Hungary',
        status: 'PROCESSING',
        packageTier: 'premium',
      },
    });
    cleanup.groupBatchIds.push(corpBatch.id);

    const corpMainDossier = await prisma.dossier.create({
      data: {
        dossierNumber: `CORP-MAIN-${stamp}`,
        portalType: 'CORPORATE',
        userId: corpUser.id,
        groupBatchId: corpBatch.id,
        countryId: country.id,
        visaCategoryId: category.id,
        status: 'UNDER_REVIEW',
        totalAmount: 920,
      },
    });
    cleanup.dossierIds.push(corpMainDossier.id);

    const corpSiblingDossier = await prisma.dossier.create({
      data: {
        dossierNumber: `CORP-SIB-${stamp}`,
        portalType: 'CORPORATE',
        userId: corpUser.id,
        groupBatchId: corpBatch.id,
        countryId: country.id,
        visaCategoryId: category.id,
        status: 'UNDER_REVIEW',
        totalAmount: 230,
      },
    });
    cleanup.dossierIds.push(corpSiblingDossier.id);

    const corpEmps = [
      { dossierId: corpMainDossier.id, firstName: 'Kamran', lastName: `Veliyev_${stamp}`, passportNumber: `AZC1${stamp}`, familyRole: 'PRIMARY', displayOrder: 0 },
      { dossierId: corpMainDossier.id, firstName: 'Aysel', lastName: `Huseynova_${stamp}`, passportNumber: `AZC2${stamp}`, familyRole: 'OTHER', displayOrder: 1 },
      { dossierId: corpMainDossier.id, firstName: 'Tural', lastName: `Qasimov_${stamp}`, passportNumber: `AZC3${stamp}`, familyRole: 'OTHER', displayOrder: 2 },
      { dossierId: corpSiblingDossier.id, firstName: 'Gunel', lastName: `Safarova_${stamp}`, passportNumber: `AZC4${stamp}`, familyRole: 'OTHER', displayOrder: 3 },
    ];
    for (const emp of corpEmps) {
      const created = await prisma.applicant.create({
        data: {
          ...emp,
          nationality: 'AZ',
          formDataJson: { department: 'Engineering', jobTitle: 'Senior Architect' },
        },
      });
      cleanup.applicantIds.push(created.id);
    }

    const corpBooking = await prisma.appointment.create({
      data: {
        bookingCode: `AP-CORP-${stamp}`,
        userId: corpUser.id,
        timeSlotId: slot.id,
        dossierId: corpMainDossier.id,
        groupBatchId: corpBatch.id,
        groupSize: 4,
        status: 'CONFIRMED',
        location: slot.location,
      },
    });
    cleanup.appointmentIds.push(corpBooking.id);

    // 5. Create 5-traveler TOUR OPERATOR (GROUP_AGENT) GroupBatch
    const agentBatch = await prisma.groupBatch.create({
      data: {
        code: `GRP-TEST-${stamp}`,
        portalType: 'GROUP_AGENT',
        userId: agentUser.id,
        name: `Danube Autumn Tour ${stamp}`,
        destination: country.nameEn || 'Hungary',
        status: 'PROCESSING',
        packageTier: 'standard',
      },
    });
    cleanup.groupBatchIds.push(agentBatch.id);

    const agentDossier = await prisma.dossier.create({
      data: {
        dossierNumber: `AGENT-GRP-${stamp}`,
        portalType: 'GROUP_AGENT',
        userId: agentUser.id,
        groupBatchId: agentBatch.id,
        countryId: country.id,
        visaCategoryId: category.id,
        status: 'UNDER_REVIEW',
        totalAmount: 750,
      },
    });
    cleanup.dossierIds.push(agentDossier.id);

    const agentTravelers = [
      { firstName: 'Elvin', lastName: `Rzayev_${stamp}`, passportNumber: `AZG1${stamp}`, familyRole: 'PRIMARY', displayOrder: 0 },
      { firstName: 'Sabina', lastName: `Karimova_${stamp}`, passportNumber: `AZG2${stamp}`, familyRole: 'OTHER', displayOrder: 1 },
      { firstName: 'Murad', lastName: `Babayev_${stamp}`, passportNumber: `AZG3${stamp}`, familyRole: 'OTHER', displayOrder: 2 },
      { firstName: 'Lala', lastName: `Ismailova_${stamp}`, passportNumber: `AZG4${stamp}`, familyRole: 'OTHER', displayOrder: 3 },
      { firstName: 'Rashad', lastName: `Taghiyev_${stamp}`, passportNumber: `AZG5${stamp}`, familyRole: 'OTHER', displayOrder: 4 },
    ];
    for (const trav of agentTravelers) {
      const created = await prisma.applicant.create({
        data: {
          dossierId: agentDossier.id,
          ...trav,
          nationality: 'AZ',
        },
      });
      cleanup.applicantIds.push(created.id);
    }

    const agentBooking = await prisma.appointment.create({
      data: {
        bookingCode: `AP-GRP-${stamp}`,
        userId: agentUser.id,
        timeSlotId: slot.id,
        dossierId: agentDossier.id,
        groupBatchId: agentBatch.id,
        groupSize: 5,
        status: 'CONFIRMED',
        location: slot.location,
      },
    });
    cleanup.appointmentIds.push(agentBooking.id);

    // 6. Verify GET /admin/dossiers returns ALL applicants for Corporate & Tour Operator groups + group search
    const corpSearchByBatchName = await api(
      'GET',
      `/admin/dossiers?portalType=CORPORATE&search=${encodeURIComponent(`Frankfurt Tech Summit ${stamp}`)}`,
      { token: adminToken }
    );
    const foundCorpDossier = (corpSearchByBatchName.json?.data?.dossiers || []).find(
      (d) => d.id === corpMainDossier.id
    );
    const corpNamesInList = (foundCorpDossier?.applicants || []).map((a) => `${a.firstName} ${a.lastName}`);
    assert(
      corpSearchByBatchName.status === 200 &&
        foundCorpDossier &&
        corpNamesInList.length === 4 &&
        corpNamesInList.includes(`Kamran Veliyev_${stamp}`) &&
        corpNamesInList.includes(`Aysel Huseynova_${stamp}`) &&
        corpNamesInList.includes(`Tural Qasimov_${stamp}`) &&
        corpNamesInList.includes(`Gunel Safarova_${stamp}`),
      'GET /admin/dossiers searches by Corporate batch name and returns ALL 4 employees (including sibling dossier member)',
      `found=${Boolean(foundCorpDossier)}, names=${JSON.stringify(corpNamesInList)}`
    );

    const corpSearchBySiblingMember = await api(
      'GET',
      `/admin/dossiers?search=${encodeURIComponent(`AZC4${stamp}`)}`,
      { token: adminToken }
    );
    assert(
      corpSearchBySiblingMember.status === 200 &&
        (corpSearchBySiblingMember.json?.data?.dossiers || []).some((d) => d.id === corpMainDossier.id),
      'GET /admin/dossiers finds Corporate group dossier when searching by any non-primary member passport',
      `count=${corpSearchBySiblingMember.json?.data?.dossiers?.length}`
    );

    const agentSearchByGroupCode = await api(
      'GET',
      `/admin/dossiers?portalType=GROUP_AGENT&search=${encodeURIComponent(`GRP-TEST-${stamp}`)}`,
      { token: adminToken }
    );
    const foundAgentDossier = (agentSearchByGroupCode.json?.data?.dossiers || []).find(
      (d) => d.id === agentDossier.id
    );
    const agentNamesInList = (foundAgentDossier?.applicants || []).map((a) => `${a.firstName} ${a.lastName}`);
    assert(
      agentSearchByGroupCode.status === 200 &&
        foundAgentDossier &&
        agentNamesInList.length === 5 &&
        agentNamesInList.includes(`Elvin Rzayev_${stamp}`) &&
        agentNamesInList.includes(`Rashad Taghiyev_${stamp}`),
      'GET /admin/dossiers searches by Tour Operator group code and returns ALL 5 travelers',
      `found=${Boolean(foundAgentDossier)}, names=${JSON.stringify(agentNamesInList)}`
    );

    // 7. Verify GET /dossiers/:id returns ALL group applicants (including multi-dossier Corporate batch aggregation)
    const corpDetailRes = await api('GET', `/dossiers/${corpMainDossier.id}`, { token: adminToken });
    const corpDetailApps = corpDetailRes.json?.data?.dossier?.applicants || [];
    assert(
      corpDetailRes.status === 200 &&
        corpDetailApps.length === 4 &&
        corpDetailApps.some((a) => a.passportNumber === `AZC4${stamp}` && a.dossierId === corpSiblingDossier.id),
      'GET /dossiers/:id returns ALL 4 Corporate group applicants with exact owning dossierId preserved',
      `status=${corpDetailRes.status}, count=${corpDetailApps.length}`
    );

    const agentDetailRes = await api('GET', `/dossiers/${agentDossier.id}`, { token: adminToken });
    const agentDetailApps = agentDetailRes.json?.data?.dossier?.applicants || [];
    assert(
      agentDetailRes.status === 200 && agentDetailApps.length === 5,
      'GET /dossiers/:id returns ALL 5 Tour Operator group applicants',
      `status=${agentDetailRes.status}, count=${agentDetailApps.length}`
    );

    // 8. Verify GET /admin/vcms/appointments/bookings returns ALL group applicants + applicant search
    const corpBookingsRes = await api(
      'GET',
      `/admin/vcms/appointments/bookings?search=${encodeURIComponent(`Safarova_${stamp}`)}`,
      { token: adminToken }
    );
    const foundCorpBooking = (corpBookingsRes.json?.data?.bookings || []).find(
      (b) => b.id === corpBooking.id
    );
    assert(
      corpBookingsRes.status === 200 &&
        foundCorpBooking &&
        Array.isArray(foundCorpBooking.applicants) &&
        foundCorpBooking.applicants.length === 4,
      'GET /admin/vcms/appointments/bookings searches by member surname and returns ALL 4 Corporate attendees',
      `found=${Boolean(foundCorpBooking)}, attendees=${foundCorpBooking?.applicants?.length}`
    );

    const agentBookingsRes = await api(
      'GET',
      `/admin/vcms/appointments/bookings?search=${encodeURIComponent(`AZG5${stamp}`)}`,
      { token: adminToken }
    );
    const foundAgentBooking = (agentBookingsRes.json?.data?.bookings || []).find(
      (b) => b.id === agentBooking.id
    );
    assert(
      agentBookingsRes.status === 200 &&
        foundAgentBooking &&
        Array.isArray(foundAgentBooking.applicants) &&
        foundAgentBooking.applicants.length === 5,
      'GET /admin/vcms/appointments/bookings searches by 5th traveler passport and returns ALL 5 Tour Operator attendees',
      `found=${Boolean(foundAgentBooking)}, attendees=${foundAgentBooking?.applicants?.length}`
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

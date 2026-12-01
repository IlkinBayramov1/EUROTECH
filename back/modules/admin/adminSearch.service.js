const prisma = require('../../config/db');
const { hasAdminPermission, isStaffRole } = require('../../utils/adminPermissions.util');
const { APPLICANT_ORDER_BY, sortDossierApplicants } = require('../../utils/applicantOrder.util');
const {
  normalizeSearchQuery,
  buildApplicantSearchWhere,
  doesApplicantMatchQuery,
} = require('../../utils/search.util');

async function safeSearch(label, fn) {
  try {
    return await fn();
  } catch (err) {
    console.error(`[AdminGlobalSearch] "${label}" query failed:`, err?.message || err);
    return [];
  }
}

/**
 * Unified permission-aware global search across Admin modules:
 * - Applications & Groups (Dossiers + every group member's full name / passport)
 * - Appointments & Bookings
 * - Users & Admin Staff
 * - Promo Codes
 * - Destinations
 */
async function globalAdminSearch({ user, query, limit = 6 }) {
  const { q, compact } = normalizeSearchQuery(query);
  const take = Math.min(15, Math.max(1, Number(limit) || 6));

  if (!q) {
    return {
      query: '',
      totalMatches: 0,
      sections: {
        dossiers: [],
        appointments: [],
        users: [],
        promoCodes: [],
        destinations: [],
      },
    };
  }

  const canDossiers = hasAdminPermission(user, 'dossiers', 'view');
  const canAppointments = hasAdminPermission(user, 'appointments', 'view');
  const canUsers = hasAdminPermission(user, 'users', 'view');
  const canPromoCodes = hasAdminPermission(user, 'promo_codes', 'view');
  const canDestinations = hasAdminPermission(user, 'destinations', 'view');

  const applicantWhere = buildApplicantSearchWhere(q);

  const [dossiers, appointments, users, promoCodes, destinations] = await Promise.all([
    canDossiers
      ? safeSearch('dossiers', async () => {
          const codeOrCompact = (field) =>
            compact && compact !== q
              ? [{ [field]: { contains: q } }, { [field]: { contains: compact } }]
              : [{ [field]: { contains: q } }];

          const rawRows = await prisma.dossier.findMany({
            where: {
              OR: [
                ...codeOrCompact('dossierNumber'),
                ...codeOrCompact('appliedPromoCode'),
                { user: { fullName: { contains: q } } },
                { user: { email: { contains: q } } },
                { user: { phone: { contains: q } } },
                { user: { username: { contains: q } } },
                { user: { companyName: { contains: q } } },
                { groupBatch: { name: { contains: q } } },
                ...(compact && compact !== q
                  ? [
                      { groupBatch: { code: { contains: q } } },
                      { groupBatch: { code: { contains: compact } } },
                    ]
                  : [{ groupBatch: { code: { contains: q } } }]),
                { country: { nameEn: { contains: q } } },
                { country: { nameAz: { contains: q } } },
                { country: { code: { contains: q } } },
                { appointments: { some: { bookingCode: { contains: compact || q } } } },
                { applicants: { some: applicantWhere } },
                { groupBatch: { dossiers: { some: { applicants: { some: applicantWhere } } } } },
              ],
            },
            include: {
              user: { select: { id: true, fullName: true, email: true, companyName: true } },
              country: { select: { id: true, code: true, nameEn: true, nameAz: true } },
              applicants: {
                orderBy: APPLICANT_ORDER_BY,
                select: {
                  id: true,
                  dossierId: true,
                  firstName: true,
                  lastName: true,
                  passportNumber: true,
                  familyRole: true,
                  displayOrder: true,
                  createdAt: true,
                },
              },
              groupBatch: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  portalType: true,
                  dossiers: {
                    select: {
                      id: true,
                      applicants: {
                        orderBy: APPLICANT_ORDER_BY,
                        select: {
                          id: true,
                          dossierId: true,
                          firstName: true,
                          lastName: true,
                          passportNumber: true,
                          familyRole: true,
                          displayOrder: true,
                          createdAt: true,
                        },
                      },
                    },
                  },
                },
              },
            },
            orderBy: { createdAt: 'desc' },
            take,
          });

          return rawRows.map((d) => {
            const seen = new Set();
            const mergedApps = [];
            for (const a of d.applicants || []) {
              if (a?.id && !seen.has(a.id)) {
                seen.add(a.id);
                mergedApps.push(a);
              }
            }
            if (d.groupBatch && Array.isArray(d.groupBatch.dossiers)) {
              for (const sib of d.groupBatch.dossiers) {
                for (const a of sib?.applicants || []) {
                  if (a?.id && !seen.has(a.id)) {
                    seen.add(a.id);
                    mergedApps.push(a);
                  }
                }
              }
            }
            const sortedApps = sortDossierApplicants(mergedApps, d.user);
            const matchedApplicants = sortedApps
              .filter((a) => doesApplicantMatchQuery(a, q))
              .map((a) => ({
                id: a.id,
                dossierId: a.dossierId,
                fullName: `${a.firstName || ''} ${a.lastName || ''}`.trim() || 'Applicant',
                passportNumber: a.passportNumber || '',
                familyRole: a.familyRole || 'OTHER',
              }));

            return {
              id: d.id,
              dossierNumber: d.dossierNumber,
              portalType: d.portalType,
              status: d.status,
              countryCode: d.country?.code || '',
              countryName: d.country?.nameEn || d.country?.nameAz || 'Schengen',
              groupName: d.groupBatch?.name || null,
              groupCode: d.groupBatch?.code || null,
              ownerName: d.user?.companyName || d.user?.fullName || '',
              ownerEmail: d.user?.email || '',
              applicantsCount: sortedApps.length,
              primaryApplicantName: sortedApps[0]
                ? `${sortedApps[0].firstName || ''} ${sortedApps[0].lastName || ''}`.trim()
                : d.user?.fullName || 'Applicant',
              matchedApplicants,
            };
          });
        })
      : Promise.resolve([]),

    canAppointments
      ? safeSearch('appointments', async () => {
          const rows = await prisma.appointment.findMany({
            where: {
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
            },
            include: {
              user: { select: { fullName: true, email: true, companyName: true } },
              timeSlot: {
                select: {
                  slotDate: true,
                  date: true,
                  startTime: true,
                  country: { select: { nameEn: true, code: true } },
                  provider: { select: { displayName: true } },
                },
              },
              dossier: {
                select: {
                  id: true,
                  dossierNumber: true,
                  applicants: {
                    select: { id: true, firstName: true, lastName: true, passportNumber: true },
                  },
                },
              },
              groupBatch: {
                select: {
                  code: true,
                  name: true,
                  dossiers: {
                    select: {
                      applicants: {
                        select: { id: true, firstName: true, lastName: true, passportNumber: true },
                      },
                    },
                  },
                },
              },
            },
            orderBy: { createdAt: 'desc' },
            take,
          });

          return rows.map((b) => {
            const seen = new Set();
            const apps = [];
            const addList = (list) => {
              for (const a of list || []) {
                if (a?.id && !seen.has(a.id)) {
                  seen.add(a.id);
                  apps.push(a);
                }
              }
            };
            addList(b.dossier?.applicants);
            for (const d of b.groupBatch?.dossiers || []) addList(d?.applicants);
            const matchedApplicants = apps
              .filter((a) => doesApplicantMatchQuery(a, q))
              .map((a) => ({
                id: a.id,
                fullName: `${a.firstName || ''} ${a.lastName || ''}`.trim(),
                passportNumber: a.passportNumber || '',
              }));

            return {
              id: b.id,
              bookingCode: b.bookingCode || 'AP---',
              status: b.status,
              groupSize: Math.max(b.groupSize || 1, apps.length || 1),
              slotDate:
                b.timeSlot?.slotDate ||
                (b.timeSlot?.date ? new Date(b.timeSlot.date).toISOString().slice(0, 10) : ''),
              startTime: b.timeSlot?.startTime || '',
              countryName: b.timeSlot?.country?.nameEn || 'Destination',
              providerName: b.timeSlot?.provider?.displayName || b.location || '',
              ownerName: b.groupBatch?.name || b.user?.companyName || b.user?.fullName || 'Applicant',
              dossierId: b.dossier?.id || null,
              dossierNumber: b.dossier?.dossierNumber || b.groupBatch?.code || null,
              matchedApplicants,
            };
          });
        })
      : Promise.resolve([]),

    canUsers
      ? safeSearch('users', async () => {
          const rows = await prisma.user.findMany({
            where: {
              OR: [
                { fullName: { contains: q } },
                { email: { contains: q } },
                { username: { contains: q } },
                { phone: { contains: q } },
                { companyName: { contains: q } },
                { passportNumber: { contains: compact || q } },
              ],
            },
            select: {
              id: true,
              fullName: true,
              email: true,
              username: true,
              phone: true,
              companyName: true,
              role: true,
              accountStatus: true,
            },
            orderBy: { createdAt: 'desc' },
            take,
          });

          return rows.map((u) => ({
            ...u,
            accountCategory: isStaffRole(u.role) ? 'STAFF' : 'PORTAL_USER',
          }));
        })
      : Promise.resolve([]),

    canPromoCodes
      ? safeSearch('promoCodes', async () => {
          return prisma.promoCode.findMany({
            where: {
              OR: [
                { code: { contains: compact || q } },
                { title: { contains: q } },
                { description: { contains: q } },
              ],
            },
            select: {
              id: true,
              code: true,
              title: true,
              discountType: true,
              discountValue: true,
              status: true,
              applicableScope: true,
            },
            orderBy: { createdAt: 'desc' },
            take,
          });
        })
      : Promise.resolve([]),

    canDestinations
      ? safeSearch('destinations', async () => {
          return prisma.country.findMany({
            where: {
              OR: [
                { code: { contains: compact || q } },
                { nameEn: { contains: q } },
                { nameAz: { contains: q } },
                { nameRu: { contains: q } },
              ],
            },
            select: {
              id: true,
              code: true,
              nameEn: true,
              nameAz: true,
              isActive: true,
              isSchengen: true,
            },
            orderBy: { nameEn: 'asc' },
            take,
          });
        })
      : Promise.resolve([]),
  ]);

  const totalMatches =
    dossiers.length + appointments.length + users.length + promoCodes.length + destinations.length;

  return {
    query: q,
    totalMatches,
    sections: {
      dossiers,
      appointments,
      users,
      promoCodes,
      destinations,
    },
  };
}

module.exports = {
  globalAdminSearch,
};

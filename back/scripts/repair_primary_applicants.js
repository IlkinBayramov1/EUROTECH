/* eslint-disable no-console */
const prisma = require('../config/db');
const {
  scorePrimaryCandidate,
  sanitizeCoApplicantRole,
} = require('../utils/applicantOrder.util');

async function repairPrimaryApplicants() {
  const dossiers = await prisma.dossier.findMany({
    include: {
      user: {
        select: {
          id: true,
          fullName: true,
          email: true,
          phone: true,
          passportNumber: true,
        },
      },
      applicants: {
        include: {
          documents: { select: { createdAt: true }, orderBy: { createdAt: 'asc' }, take: 1 },
          questionAnswers: { select: { createdAt: true }, orderBy: { createdAt: 'asc' }, take: 1 },
        },
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      },
    },
  });

  let dossiersChecked = 0;
  let dossiersRepaired = 0;
  let applicantsUpdated = 0;

  for (const dossier of dossiers) {
    dossiersChecked += 1;
    const apps = dossier.applicants || [];
    if (apps.length === 0) continue;

    // Identify the true primary applicant deterministically
    const ranked = [...apps].sort((a, b) => {
      // Non-primary roles already explicitly marked SPOUSE/CHILD/DEPENDENT/OTHER stay behind PRIMARY
      const aPrim = a.familyRole === 'PRIMARY' ? 0 : 1;
      const bPrim = b.familyRole === 'PRIMARY' ? 0 : 1;
      if (aPrim !== bPrim) return aPrim - bPrim;

      // For INDIVIDUAL dossiers with multiple PRIMARYs, score against account owner metadata
      if (dossier.portalType === 'INDIVIDUAL' && aPrim === 0 && bPrim === 0) {
        const aScore = scorePrimaryCandidate(a, dossier.user);
        const bScore = scorePrimaryCandidate(b, dossier.user);
        if (aScore !== bScore) return bScore - aScore;
      }

      // Compare displayOrder if already non-zero / distinct
      const aOrd = Number(a.displayOrder || 0);
      const bOrd = Number(b.displayOrder || 0);
      if (aOrd !== bOrd) return aOrd - bOrd;

      // Compare earliest activity timestamp (document/answer/createdAt)
      const earliestOf = (item) => {
        const times = [
          item.documents?.[0]?.createdAt,
          item.questionAnswers?.[0]?.createdAt,
          item.createdAt,
        ]
          .filter(Boolean)
          .map((dt) => new Date(dt).getTime())
          .filter((t) => Number.isFinite(t));
        return times.length > 0 ? Math.min(...times) : Number.MAX_SAFE_INTEGER;
      };
      const aEarliest = earliestOf(a);
      const bEarliest = earliestOf(b);
      if (aEarliest !== bEarliest) return aEarliest - bEarliest;

      return String(a.id).localeCompare(String(b.id));
    });

    const updates = [];
    for (let idx = 0; idx < ranked.length; idx += 1) {
      const app = ranked[idx];
      const desiredOrder = idx;
      const desiredRole =
        idx === 0
          ? 'PRIMARY'
          : app.familyRole === 'PRIMARY'
            ? sanitizeCoApplicantRole(app.familyRole, 'OTHER')
            : app.familyRole;

      if (app.displayOrder !== desiredOrder || app.familyRole !== desiredRole) {
        updates.push({
          id: app.id,
          name: `${app.firstName} ${app.lastName}`.trim(),
          fromRole: app.familyRole,
          toRole: desiredRole,
          fromOrder: app.displayOrder,
          toOrder: desiredOrder,
        });
      }
    }

    if (updates.length > 0) {
      dossiersRepaired += 1;
      console.log(
        `[REPAIR] Dossier ${dossier.dossierNumber} (${dossier.portalType}, owner=${dossier.user?.email || 'N/A'}):`
      );
      for (const u of updates) {
        await prisma.applicant.update({
          where: { id: u.id },
          data: {
            familyRole: u.toRole,
            displayOrder: u.toOrder,
          },
        });
        applicantsUpdated += 1;
        console.log(
          `   - ${u.name} (${u.id.slice(0, 8)}): role ${u.fromRole} -> ${u.toRole}, displayOrder ${u.fromOrder} -> ${u.toOrder}`
        );
      }
    }
  }

  console.log(
    `\n[DONE] Checked ${dossiersChecked} dossiers. Repaired ${dossiersRepaired} dossiers (${applicantsUpdated} applicants updated).`
  );
}

if (require.main === module) {
  repairPrimaryApplicants()
    .catch((err) => {
      console.error('[REPAIR ERROR]', err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}

module.exports = { repairPrimaryApplicants };

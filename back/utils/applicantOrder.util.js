const VALID_CO_APPLICANT_ROLES = new Set(['SPOUSE', 'CHILD', 'DEPENDENT', 'OTHER']);

const APPLICANT_ORDER_BY = [
  { displayOrder: 'asc' },
  { createdAt: 'asc' },
  { id: 'asc' },
];

function normalizeText(val) {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function sanitizeCoApplicantRole(rawRole, fallback = 'OTHER') {
  const upper = String(rawRole || '')
    .trim()
    .toUpperCase();
  if (VALID_CO_APPLICANT_ROLES.has(upper)) {
    return upper;
  }
  return VALID_CO_APPLICANT_ROLES.has(fallback) ? fallback : 'OTHER';
}

/**
 * Deterministic primary-applicant candidate score used ONLY as a tie-breaker
 * when multiple legacy applicants share familyRole='PRIMARY' & identical displayOrder/createdAt.
 */
function scorePrimaryCandidate(applicant, dossierUser = null) {
  if (!applicant) return 0;
  let score = 0;

  if (applicant.familyRole === 'PRIMARY') {
    score += 1000;
  }

  const form =
    applicant.formDataJson && typeof applicant.formDataJson === 'object'
      ? applicant.formDataJson
      : {};

  const userEmail = normalizeText(dossierUser?.email);
  const appEmails = [form.homeEmail, form.applicantEmail, form.email]
    .map(normalizeText)
    .filter(Boolean);

  if (userEmail && appEmails.includes(userEmail)) {
    score += 200;
  } else if (appEmails.length > 0 && (form.homeEmail || form.homePhone)) {
    // createDossier writes homeEmail/homePhone only on the primary applicant
    score += 120;
  }

  if (form.package || form.packageName) {
    score += 30;
  }

  const userFullName = normalizeText(dossierUser?.fullName);
  const appFullName = normalizeText(`${applicant.firstName || ''} ${applicant.lastName || ''}`);
  if (userFullName && appFullName && userFullName === appFullName) {
    score += 25;
  }

  const userPass = normalizeText(dossierUser?.passportNumber);
  const appPass = normalizeText(applicant.passportNumber);
  if (userPass && appPass && userPass === appPass) {
    score += 25;
  }

  return score;
}

/**
 * Sorts dossier applicants deterministically:
 *  1. familyRole === 'PRIMARY' ALWAYS comes before co-applicants
 *  2. displayOrder ASC
 *  3. createdAt ASC (when timestamps differ by >= 1s)
 *  4. Legacy multi-PRIMARY tie-breaker (user email/name/passport match)
 *  5. id ASC (final stable fallback)
 */
function sortDossierApplicants(applicants, dossierUser = null) {
  if (!Array.isArray(applicants) || applicants.length <= 1) {
    return Array.isArray(applicants) ? [...applicants] : [];
  }

  return [...applicants].sort((a, b) => {
    const aPrimary = a?.familyRole === 'PRIMARY' ? 0 : 1;
    const bPrimary = b?.familyRole === 'PRIMARY' ? 0 : 1;
    if (aPrimary !== bPrimary) return aPrimary - bPrimary;

    const aOrder = Number.isFinite(Number(a?.displayOrder)) ? Number(a.displayOrder) : 0;
    const bOrder = Number.isFinite(Number(b?.displayOrder)) ? Number(b.displayOrder) : 0;
    if (aOrder !== bOrder) return aOrder - bOrder;

    // If multiple PRIMARY rows share displayOrder (e.g. un-repaired legacy rows), prefer genuine main applicant
    if (aPrimary === 0 && bPrimary === 0 && dossierUser) {
      const aScore = scorePrimaryCandidate(a, dossierUser);
      const bScore = scorePrimaryCandidate(b, dossierUser);
      if (aScore !== bScore) return bScore - aScore;
    }

    const aTime = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bTime = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (aTime !== bTime) return aTime - bTime;

    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });
}

function getPrimaryApplicant(applicants, dossierUser = null) {
  const sorted = sortDossierApplicants(applicants, dossierUser);
  return sorted[0] || null;
}

module.exports = {
  APPLICANT_ORDER_BY,
  VALID_CO_APPLICANT_ROLES,
  sanitizeCoApplicantRole,
  scorePrimaryCandidate,
  sortDossierApplicants,
  getPrimaryApplicant,
};

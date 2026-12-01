/**
 * Shared tokenized & whitespace-tolerant search utilities for Admin queries.
 */

function normalizeSearchQuery(raw) {
  const q = String(raw || '')
    .trim()
    .replace(/\s+/g, ' ');
  const compact = q.replace(/\s+/g, '');
  const tokens = q ? q.split(' ').filter(Boolean) : [];
  return { q, compact, tokens };
}

/**
 * Builds a Prisma `ApplicantWhereInput` that matches:
 * - Single-term searches on firstName, lastName, or passportNumber
 * - Whitespace-stripped passport numbers (e.g. "C 20394857" -> "C20394857")
 * - Multi-word full names in any order (e.g. "Ali Mammadov" or "Mammadov Ali")
 */
function buildApplicantSearchWhere(rawQuery) {
  const { q, compact, tokens } = normalizeSearchQuery(rawQuery);
  if (!q) return {};

  const directClauses = [
    { firstName: { contains: q } },
    { lastName: { contains: q } },
    { passportNumber: { contains: q } },
  ];

  if (compact && compact !== q) {
    directClauses.push({ passportNumber: { contains: compact } });
  }

  if (tokens.length >= 2) {
    return {
      OR: [
        ...directClauses,
        {
          AND: tokens.map((tok) => ({
            OR: [
              { firstName: { contains: tok } },
              { lastName: { contains: tok } },
              { passportNumber: { contains: tok } },
            ],
          })),
        },
      ],
    };
  }

  return { OR: directClauses };
}

/**
 * In-memory matcher mirroring `buildApplicantSearchWhere` so endpoints can flag
 * which exact applicant(s) inside a Corporate/Tour Operator group matched the search query.
 */
function doesApplicantMatchQuery(applicant, rawQuery) {
  if (!applicant) return false;
  const { q, compact, tokens } = normalizeSearchQuery(rawQuery);
  if (!q) return false;

  const qLower = q.toLowerCase();
  const compactLower = compact.toLowerCase();
  const first = String(applicant.firstName || '').trim().toLowerCase();
  const last = String(applicant.lastName || '').trim().toLowerCase();
  const full = `${first} ${last}`.trim();
  const reverse = `${last} ${first}`.trim();
  const passport = String(applicant.passportNumber || '').trim().toLowerCase();
  const passportCompact = passport.replace(/\s+/g, '');

  if (
    first.includes(qLower) ||
    last.includes(qLower) ||
    full.includes(qLower) ||
    reverse.includes(qLower) ||
    passport.includes(qLower) ||
    (compactLower && passportCompact.includes(compactLower))
  ) {
    return true;
  }

  if (tokens.length >= 2) {
    return tokens.every((tok) => {
      const t = tok.toLowerCase();
      return first.includes(t) || last.includes(t) || passportCompact.includes(t);
    });
  }

  return false;
}

module.exports = {
  normalizeSearchQuery,
  buildApplicantSearchWhere,
  doesApplicantMatchQuery,
};

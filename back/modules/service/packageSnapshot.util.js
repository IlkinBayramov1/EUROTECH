const { convertEurToAzn } = require('../../config/constants');
const { getPricingCatalog } = require('./pricingConfig.service');

const BUILTIN_TIER_RANK = {
  standard: 0,
  premium: 1,
  vip: 2,
};

function normalizePkgId(raw) {
  return String(raw || 'standard').trim().toLowerCase();
}

function getTierRank(pkgId) {
  const key = normalizePkgId(pkgId);
  return Object.prototype.hasOwnProperty.call(BUILTIN_TIER_RANK, key) ? BUILTIN_TIER_RANK[key] : null;
}

/**
 * Captures a complete immutable-ready snapshot of a package from the active pricing catalog.
 */
function buildPackageSnapshot(
  pkgObj,
  catalog,
  {
    isLocked = false,
    existingHistory = [],
    capturedAt = null,
    lockedAt = null,
    fallbackId = 'standard',
  } = {}
) {
  const rate = Number(catalog?.baseFees?.eurToAznRate || catalog?.exchangeRate || 1.85);
  const servicesList = Array.isArray(catalog?.services) ? catalog.services : [];

  const resolvedPkg =
    pkgObj ||
    (catalog?.packages || []).find((p) => normalizePkgId(p.id) === normalizePkgId(fallbackId)) ||
    (catalog?.packages || [])[0] || {
      id: normalizePkgId(fallbackId),
      code: String(fallbackId || 'STANDARD').toUpperCase(),
      name: String(fallbackId || 'Standard'),
      badge: '',
      description: '',
      priceEur: 0,
      features: [],
      includedServiceIds: [],
    };

  const priceEur = Number(Number(resolvedPkg.priceEur || 0).toFixed(2));
  const priceAzn =
    resolvedPkg.priceAzn !== undefined && resolvedPkg.priceAzn !== null
      ? Number(Number(resolvedPkg.priceAzn).toFixed(2))
      : convertEurToAzn(priceEur, rate);

  const includedServiceIds = Array.isArray(resolvedPkg.includedServiceIds)
    ? [...new Set(resolvedPkg.includedServiceIds.map((id) => String(id).trim().toUpperCase()).filter(Boolean))]
    : [];

  const includedServices = includedServiceIds.map((srvId) => {
    const def = servicesList.find((s) => String(s.id || s.code || '').toUpperCase() === srvId);
    return {
      id: srvId,
      title: def?.title || def?.name || srvId.replace(/_/g, ' '),
      priceEur: Number(Number(def?.priceEur ?? def?.price ?? 0).toFixed(2)),
    };
  });

  const nowIso = new Date().toISOString();
  return {
    id: normalizePkgId(resolvedPkg.id),
    code: String(resolvedPkg.code || resolvedPkg.id || 'STANDARD').toUpperCase(),
    name: String(resolvedPkg.name || resolvedPkg.id || 'Standard'),
    badge: String(resolvedPkg.badge || ''),
    description: String(resolvedPkg.description || ''),
    priceEur,
    priceAzn,
    exchangeRate: rate,
    features: Array.isArray(resolvedPkg.features) ? resolvedPkg.features.map((f) => String(f)) : [],
    includedServiceIds,
    includedServices,
    isLocked: Boolean(isLocked),
    capturedAt: capturedAt || nowIso,
    lockedAt: isLocked ? lockedAt || nowIso : null,
    upgradeHistory: Array.isArray(existingHistory) ? existingHistory : [],
  };
}

/**
 * Reconstructs a backward-compatible snapshot for legacy dossiers created before packageSnapshotJson existed.
 * Uses the dossier's actual bundled AdditionalService rows and paid per-pax extraServicesFee when available.
 */
function reconstructLegacyPackageSnapshot(dossier, catalog) {
  const pkgFromApp =
    dossier?.applicants?.[0]?.formDataJson?.package || dossier?.groupBatch?.packageTier || 'standard';
  const pkgId = normalizePkgId(pkgFromApp);
  const catalogPkg = (catalog?.packages || []).find(
    (p) => normalizePkgId(p.id) === pkgId || normalizePkgId(p.code) === pkgId
  );

  const isPaid = String(dossier?.paymentStatus || '').toUpperCase() === 'PAID';
  const snapshot = buildPackageSnapshot(catalogPkg, catalog, {
    isLocked: isPaid,
    fallbackId: pkgId,
    capturedAt: dossier?.createdAt ? new Date(dossier.createdAt).toISOString() : new Date().toISOString(),
    lockedAt: isPaid
      ? (dossier?.updatedAt ? new Date(dossier.updatedAt).toISOString() : new Date().toISOString())
      : null,
  });

  // Preserve the exact bundled services already present on legacy PAID dossiers
  const activeServices = Array.isArray(dossier?.services)
    ? dossier.services.filter((s) => s.status === 'ACTIVE')
    : [];
  const bundledRows = activeServices.filter((s) => {
    const meta = s.metadataJson && typeof s.metadataJson === 'object' ? s.metadataJson : {};
    if (meta.bundledInPackage) return true;
    if (meta.standaloneAddon) return false;
    return !s.applicantId && snapshot.includedServiceIds.includes(String(s.serviceType || '').toUpperCase());
  });

  if (isPaid && bundledRows.length > 0) {
    const catalogServices = Array.isArray(catalog?.services) ? catalog.services : [];
    const seen = new Set();
    const lockedIds = [];
    const lockedDetails = [];
    for (const row of bundledRows) {
      const code = String(row.serviceType || '').toUpperCase();
      if (!code || seen.has(code)) continue;
      seen.add(code);
      lockedIds.push(code);
      const def = catalogServices.find((c) => String(c.id || c.code || '').toUpperCase() === code);
      lockedDetails.push({
        id: code,
        title: def?.title || def?.name || code.replace(/_/g, ' '),
        priceEur: Number(Number(row.price ?? def?.priceEur ?? 0).toFixed(2)),
      });
    }
    snapshot.includedServiceIds = lockedIds;
    snapshot.includedServices = lockedDetails;

    // Infer original per-pax package price if extraServicesFee was recorded at purchase time
    const standaloneSum = activeServices
      .filter((s) => !bundledRows.includes(s))
      .reduce((sum, s) => sum + Number(s.price || 0), 0);
    const pax = Math.max(1, (dossier?.applicants || []).length);
    const inferredPkgTotal = Math.max(0, Number(dossier?.extraServicesFee || 0) - standaloneSum);
    if (inferredPkgTotal > 0) {
      const inferredPerPax = Number((inferredPkgTotal / pax).toFixed(2));
      snapshot.priceEur = inferredPerPax;
      snapshot.priceAzn = convertEurToAzn(inferredPerPax, snapshot.exchangeRate);
    }
  }

  return snapshot;
}

/**
 * Resolves the authoritative package snapshot for a dossier.
 * Locked snapshots are ALWAYS returned verbatim and never overwritten by live catalog changes.
 */
function resolveEffectivePackageSnapshot(dossier, catalog) {
  const stored =
    dossier?.packageSnapshotJson && typeof dossier.packageSnapshotJson === 'object'
      ? dossier.packageSnapshotJson
      : null;

  if (stored && stored.id) {
    return {
      ...stored,
      id: normalizePkgId(stored.id),
      priceEur: Number(Number(stored.priceEur || 0).toFixed(2)),
      features: Array.isArray(stored.features) ? stored.features : [],
      includedServiceIds: Array.isArray(stored.includedServiceIds) ? stored.includedServiceIds : [],
      includedServices: Array.isArray(stored.includedServices) ? stored.includedServices : [],
      upgradeHistory: Array.isArray(stored.upgradeHistory) ? stored.upgradeHistory : [],
      isLocked: Boolean(stored.isLocked),
    };
  }

  return reconstructLegacyPackageSnapshot(dossier, catalog);
}

/**
 * Strict Upgrade-Only eligibility check.
 * Rejects same-tier and downgrade attempts even if Admin later edits prices.
 */
function isValidPackageUpgrade(currentSnapshot, candidatePkg) {
  if (!currentSnapshot || !candidatePkg) return false;
  if (candidatePkg.isActive === false) return false;

  const currentId = normalizePkgId(currentSnapshot.id);
  const candidateId = normalizePkgId(candidatePkg.id);
  if (currentId === candidateId) return false;

  const currentPrice = Number(Number(currentSnapshot.priceEur || 0).toFixed(2));
  const candidatePrice = Number(Number(candidatePkg.priceEur || 0).toFixed(2));
  if (candidatePrice <= currentPrice) return false;

  const currentRank = getTierRank(currentId);
  const candidateRank = getTierRank(candidateId);
  if (currentRank !== null && candidateRank !== null && candidateRank <= currentRank) {
    return false;
  }

  return true;
}

/**
 * Computes the exact per-applicant and total upgrade cost strictly against the client's locked snapshot price.
 */
function computePackageUpgradeCost(currentSnapshot, targetPkg, paxCount = 1) {
  const pax = Math.max(1, Number(paxCount) || 1);
  const currentPrice = Number(Number(currentSnapshot?.priceEur || 0).toFixed(2));
  const targetPrice = Number(Number(targetPkg?.priceEur || 0).toFixed(2));
  const deltaPerPaxEur = Math.max(0, Number((targetPrice - currentPrice).toFixed(2)));
  const upgradeTotalEur = Number((deltaPerPaxEur * pax).toFixed(2));

  return {
    paxCount: pax,
    currentPriceEur: currentPrice,
    targetPriceEur: targetPrice,
    deltaPerPaxEur,
    upgradeTotalEur,
  };
}

/**
 * Locks a dossier's packageSnapshotJson at payment confirmation time.
 * Idempotent: if already locked, leaves the frozen snapshot completely untouched.
 */
async function lockDossierPackageSnapshotInTx(tx, dossierId, catalogInput = null) {
  if (!dossierId) return null;
  const dossier = await tx.dossier.findUnique({
    where: { id: dossierId },
    include: { applicants: true, services: true, groupBatch: true },
  });
  if (!dossier) return null;

  const existing =
    dossier.packageSnapshotJson && typeof dossier.packageSnapshotJson === 'object'
      ? dossier.packageSnapshotJson
      : null;

  if (existing && existing.isLocked) {
    return existing;
  }

  const catalog = catalogInput || (await getPricingCatalog(tx));
  const nowIso = new Date().toISOString();

  const lockedSnapshot =
    existing && existing.id
      ? {
          ...existing,
          isLocked: true,
          lockedAt: existing.lockedAt || nowIso,
        }
      : {
          ...reconstructLegacyPackageSnapshot({ ...dossier, paymentStatus: 'PAID' }, catalog),
          isLocked: true,
          lockedAt: nowIso,
        };

  await tx.dossier.update({
    where: { id: dossierId },
    data: { packageSnapshotJson: lockedSnapshot },
  });

  return lockedSnapshot;
}

module.exports = {
  BUILTIN_TIER_RANK,
  normalizePkgId,
  getTierRank,
  buildPackageSnapshot,
  reconstructLegacyPackageSnapshot,
  resolveEffectivePackageSnapshot,
  isValidPackageUpgrade,
  computePackageUpgradeCost,
  lockDossierPackageSnapshotInTx,
};

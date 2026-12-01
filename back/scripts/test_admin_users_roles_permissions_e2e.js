/* eslint-disable no-console */
const crypto = require('crypto');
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
  const createdUserIds = [];

  try {
    console.log('=== Admin Users & Roles Separation + Granular Permissions E2E ===');

    // 1. Seed Executive Admin + Portal User fixtures
    const adminUser = await prisma.user.create({
      data: {
        email: `rbac_admin_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'RBAC Executive Admin',
        role: 'ADMIN',
        accountStatus: 'ACTIVE',
      },
    });
    createdUserIds.push(adminUser.id);
    const adminToken = mintToken(adminUser);

    const portalIndividual = await prisma.user.create({
      data: {
        email: `rbac_ind_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Portal Applicant Original',
        phone: '+994501112233',
        role: 'INDIVIDUAL',
        accountStatus: 'ACTIVE',
      },
    });
    createdUserIds.push(portalIndividual.id);
    const portalToken = mintToken(portalIndividual);

    const portalCorp = await prisma.user.create({
      data: {
        email: `rbac_corp_${stamp}@eurotech.test`,
        passwordHash: 'hash_not_used',
        fullName: 'Portal Corporate HR',
        companyName: 'EuroTech Mobility LLC',
        role: 'CORPORATE_HR',
        accountStatus: 'ACTIVE',
      },
    });
    createdUserIds.push(portalCorp.id);

    // 2. Verify strict directory separation in GET /admin/vcms/users
    const staffListRes = await api('GET', '/admin/vcms/users?category=STAFF', { token: adminToken });
    const staffRows = staffListRes.json?.data?.users || [];
    const staffCatalog = staffListRes.json?.data?.permissionCatalog || [];
    const staffCounts = staffListRes.json?.data?.counts || {};

    assert(
      staffListRes.status === 200 &&
        staffRows.length > 0 &&
        staffRows.every((u) => ['ADMIN', 'MANAGER', 'OPERATOR'].includes(u.role) && u.accountCategory === 'STAFF') &&
        staffRows.every((u) => u.passwordHash === undefined),
      'GET /admin/vcms/users?category=STAFF returns ONLY staff accounts with safe projection',
      `status=${staffListRes.status}, count=${staffRows.length}`
    );

    assert(
      staffCatalog.length === 9 && staffCounts.staffCount >= 1 && staffCounts.portalUsersCount >= 2,
      'Response includes 9-module permissionCatalog and accurate staff/portal counts',
      `catalog=${staffCatalog.length}, counts=${JSON.stringify(staffCounts)}`
    );

    const portalListRes = await api('GET', '/admin/vcms/users?category=PORTAL_USERS', { token: adminToken });
    const portalRows = portalListRes.json?.data?.users || [];
    assert(
      portalListRes.status === 200 &&
        portalRows.length >= 2 &&
        portalRows.every(
          (u) =>
            ['INDIVIDUAL', 'AGENT_TUR_OPERATOR', 'CORPORATE_HR'].includes(u.role) &&
            u.accountCategory === 'PORTAL_USER' &&
            u.adminPermissions === null
        ),
      'GET /admin/vcms/users?category=PORTAL_USERS returns ONLY portal users with null adminPermissions',
      `status=${portalListRes.status}, count=${portalRows.length}`
    );

    // 3. Reject creating portal user role via POST /admin/vcms/users
    const badCreatePortal = await api('POST', '/admin/vcms/users', {
      token: adminToken,
      body: {
        email: `rbac_bad_ind_${stamp}@eurotech.test`,
        fullName: 'Forbidden Portal Creation',
        role: 'INDIVIDUAL',
      },
    });
    assert(
      badCreatePortal.status === 400,
      'POST /admin/vcms/users rejects creating portal roles (INDIVIDUAL -> 400)',
      `status=${badCreatePortal.status}`
    );

    // 4. Create custom-permission OPERATOR (ONLY promo_codes.view + dossiers.view; NO manage anywhere!)
    const customOperatorRes = await api('POST', '/admin/vcms/users', {
      token: adminToken,
      body: {
        email: `rbac_custom_op_${stamp}@eurotech.test`,
        fullName: 'Restricted Promo Viewer',
        role: 'OPERATOR',
        phone: '+994509998877',
        adminPermissions: {
          dashboard: { view: false, manage: false },
          dossiers: { view: true, manage: false },
          destinations: { view: false, manage: false },
          appointments: { view: false, manage: false },
          financials: { view: false, manage: false },
          promo_codes: { view: true, manage: false },
          users: { view: false, manage: false },
          audit_logs: { view: false, manage: false },
          settings: { view: false, manage: false },
        },
      },
    });
    const customOp = customOperatorRes.json?.data?.user;
    if (customOp?.id) createdUserIds.push(customOp.id);

    assert(
      customOperatorRes.status === 201 &&
        customOp?.role === 'OPERATOR' &&
        customOp?.hasCustomPermissions === true &&
        customOp?.adminPermissions?.promo_codes?.view === true &&
        customOp?.adminPermissions?.promo_codes?.manage === false &&
        customOp?.adminPermissions?.settings?.view === false,
      'POST /admin/vcms/users creates staff account with custom granular permissions matrix',
      `status=${customOperatorRes.status}, op=${JSON.stringify(customOp?.adminPermissions)}`
    );

    const customOpToken = mintToken(customOp);

    // 5. Verify live backend permission enforcement for custom OPERATOR
    const opProfile = await api('GET', '/auth/profile', { token: customOpToken });
    assert(
      opProfile.status === 200 &&
        opProfile.json?.data?.user?.adminPermissions?.promo_codes?.view === true &&
        opProfile.json?.data?.user?.adminPermissions?.users?.view === false,
      'GET /auth/profile attaches live resolved adminPermissions to staff user',
      `status=${opProfile.status}`
    );

    const opPromoList = await api('GET', '/admin/promocodes', { token: customOpToken });
    assert(
      opPromoList.status === 200,
      'Custom operator WITH promo_codes.view can GET /admin/promocodes (200)',
      `status=${opPromoList.status}`
    );

    const opPromoCreate = await api('POST', '/admin/promocodes', {
      token: customOpToken,
      body: { code: `FORBIDDEN${stamp}`, discountType: 'PERCENTAGE', discountValue: 10 },
    });
    assert(
      opPromoCreate.status === 403,
      'Custom operator WITHOUT promo_codes.manage is blocked on POST /admin/promocodes (403)',
      `status=${opPromoCreate.status}`
    );

    const opAnalytics = await api('GET', '/admin/analytics', { token: customOpToken });
    assert(
      opAnalytics.status === 403,
      'Custom operator WITHOUT dashboard.view is blocked on GET /admin/analytics (403)',
      `status=${opAnalytics.status}`
    );

    const opSettingsGet = await api('GET', '/admin/settings', { token: customOpToken });
    assert(
      opSettingsGet.status === 403,
      'Custom operator WITHOUT settings.view is blocked on GET /admin/settings (403)',
      `status=${opSettingsGet.status}`
    );

    const opUsersList = await api('GET', '/admin/vcms/users', { token: customOpToken });
    assert(
      opUsersList.status === 403,
      'Custom operator WITHOUT users.view is blocked on GET /admin/vcms/users (403)',
      `status=${opUsersList.status}`
    );

    const opDestList = await api('GET', '/admin/vcms/destinations', { token: customOpToken });
    const opDestCreate = await api('POST', '/admin/vcms/destinations', {
      token: customOpToken,
      body: { name: 'ForbiddenLand', isoCode: 'FL' },
    });
    assert(
      opDestList.status === 200 && opDestCreate.status === 403,
      'Custom operator can read destination dropdowns via dossiers/promo view (200) but cannot create destinations (403)',
      `list=${opDestList.status}, create=${opDestCreate.status}`
    );

    // 6. Grant settings.view live (NO manage) and confirm SAME JWT gets instant updated access
    const grantSettingsRes = await api('PATCH', `/admin/vcms/users/${customOp.id}`, {
      token: adminToken,
      body: {
        role: 'OPERATOR',
        adminPermissions: {
          ...customOp.adminPermissions,
          settings: { view: true, manage: false },
        },
      },
    });
    assert(
      grantSettingsRes.status === 200 &&
        grantSettingsRes.json?.data?.user?.adminPermissions?.settings?.view === true &&
        grantSettingsRes.json?.data?.user?.adminPermissions?.settings?.manage === false,
      'Admin grants settings.view (without manage) to existing staff account',
      `status=${grantSettingsRes.status}`
    );

    const opSettingsNow = await api('GET', '/admin/settings', { token: customOpToken });
    const opSettingsPatch = await api('PATCH', '/admin/settings', {
      token: customOpToken,
      body: { EUR_TO_AZN: '1.90' },
    });
    assert(
      opSettingsNow.status === 200 && opSettingsPatch.status === 403,
      'Live permission update takes effect immediately on existing JWT (GET settings 200, PATCH settings 403)',
      `get=${opSettingsNow.status}, patch=${opSettingsPatch.status}`
    );

    // Reset permissions back to OPERATOR role defaults -> promo_codes.view becomes false immediately
    const resetDefaultRes = await api('PATCH', `/admin/vcms/users/${customOp.id}`, {
      token: adminToken,
      body: { resetPermissionsToRoleDefault: true },
    });
    const opPromoAfterReset = await api('GET', '/admin/promocodes', { token: customOpToken });
    assert(
      resetDefaultRes.status === 200 &&
        resetDefaultRes.json?.data?.user?.hasCustomPermissions === false &&
        opPromoAfterReset.status === 403,
      'Resetting staff account to role default immediately revokes custom promo_codes.view access (403)',
      `reset=${resetDefaultRes.status}, promoAfterReset=${opPromoAfterReset.status}`
    );

    // 7. Strict Portal User Immutability: block ANY role / profile / password / permission mutation
    const mutatePortalRole = await api('PATCH', `/admin/vcms/users/${portalIndividual.id}`, {
      token: adminToken,
      body: { role: 'ADMIN' },
    });
    const mutatePortalName = await api('PATCH', `/admin/vcms/users/${portalIndividual.id}`, {
      token: adminToken,
      body: { fullName: 'Tampered Portal User' },
    });
    const mutatePortalPass = await api('PATCH', `/admin/vcms/users/${portalIndividual.id}`, {
      token: adminToken,
      body: { newPassword: 'InjectedPassword99!' },
    });
    const mutatePortalPerms = await api('PATCH', `/admin/vcms/users/${portalIndividual.id}`, {
      token: adminToken,
      body: { adminPermissions: { dashboard: { view: true, manage: false } } },
    });

    const portalDbCheck = await prisma.user.findUnique({ where: { id: portalIndividual.id } });
    assert(
      mutatePortalRole.status === 403 &&
        mutatePortalName.status === 403 &&
        mutatePortalPass.status === 403 &&
        mutatePortalPerms.status === 403 &&
        portalDbCheck.role === 'INDIVIDUAL' &&
        portalDbCheck.fullName === 'Portal Applicant Original' &&
        portalDbCheck.adminPermissionsJson === null,
      'Portal user profile, role, password, and permission edits are strictly rejected with 403 and DB stays untouched',
      `role=${mutatePortalRole.status}, name=${mutatePortalName.status}, pass=${mutatePortalPass.status}, perms=${mutatePortalPerms.status}`
    );

    // 8. Portal User Ban / Unban Moderation + Instant Session Revocation + Audit Trail
    const refreshSession = await prisma.refreshTokenSession.create({
      data: {
        userId: portalIndividual.id,
        tokenHash: crypto.createHash('sha256').update(`token_${stamp}`).digest('hex'),
        familyId: `fam_${stamp}`,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    const portalBeforeBan = await api('GET', '/auth/profile', { token: portalToken });
    const banRes = await api('PATCH', `/admin/vcms/users/${portalIndividual.id}/moderation`, {
      token: adminToken,
      body: { action: 'BAN', reason: 'Repeated fraudulent document upload' },
    });
    const sessionAfterBan = await prisma.refreshTokenSession.findUnique({ where: { id: refreshSession.id } });
    const portalAfterBan = await api('GET', '/auth/profile', { token: portalToken });
    const banAudit = await prisma.auditLog.findFirst({
      where: { userId: adminUser.id, action: 'PORTAL_USER_BANNED' },
      orderBy: { createdAt: 'desc' },
    });

    assert(
      portalBeforeBan.status === 200 &&
        banRes.status === 200 &&
        banRes.json?.data?.user?.accountStatus === 'SUSPENDED' &&
        sessionAfterBan?.isRevoked === true &&
        sessionAfterBan?.revokedReason === 'ACCOUNT_BANNED' &&
        portalAfterBan.status === 403 &&
        Boolean(banAudit),
      'Banning portal user suspends account, revokes active refresh sessions, blocks existing JWT (403), and writes audit log',
      `before=${portalBeforeBan.status}, ban=${banRes.status}, revoked=${sessionAfterBan?.isRevoked}, after=${portalAfterBan.status}`
    );

    const unbanRes = await api('PATCH', `/admin/vcms/users/${portalIndividual.id}/moderation`, {
      token: adminToken,
      body: { action: 'UNBAN', reason: 'Appeal verified by compliance' },
    });
    const portalAfterUnban = await api('GET', '/auth/profile', { token: portalToken });
    const unbanAudit = await prisma.auditLog.findFirst({
      where: { userId: adminUser.id, action: 'PORTAL_USER_UNBANNED' },
      orderBy: { createdAt: 'desc' },
    });

    assert(
      unbanRes.status === 200 &&
        unbanRes.json?.data?.user?.accountStatus === 'ACTIVE' &&
        portalAfterUnban.status === 200 &&
        Boolean(unbanAudit),
      'Unbanning portal user restores ACTIVE status, unblocks portal access (200), and writes audit log',
      `unban=${unbanRes.status}, after=${portalAfterUnban.status}`
    );

    // 9. Self-protection & staff-role boundary guards
    const selfSuspend = await api('PATCH', `/admin/vcms/users/${adminUser.id}`, {
      token: adminToken,
      body: { accountStatus: 'SUSPENDED' },
    });
    const selfRevokeUsers = await api('PATCH', `/admin/vcms/users/${adminUser.id}`, {
      token: adminToken,
      body: {
        adminPermissions: {
          dashboard: { view: true, manage: false },
          users: { view: true, manage: false },
        },
      },
    });
    const staffToPortalRole = await api('PATCH', `/admin/vcms/users/${customOp.id}`, {
      token: adminToken,
      body: { role: 'INDIVIDUAL' },
    });

    assert(
      selfSuspend.status === 400 && selfRevokeUsers.status === 400 && staffToPortalRole.status === 400,
      'Self-suspend, self-revocation of users.manage, and demoting staff to portal role are all blocked (400)',
      `selfSuspend=${selfSuspend.status}, selfRevoke=${selfRevokeUsers.status}, staffToPortal=${staffToPortalRole.status}`
    );
  } finally {
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.refreshTokenSession.deleteMany({ where: { userId: { in: createdUserIds } } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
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

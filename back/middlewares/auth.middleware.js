const jwt = require('jsonwebtoken');
const env = require('../config/env');
const prisma = require('../config/db');
const { getText } = require('../i18n');
const { resolveEffectiveAdminPermissions } = require('../utils/adminPermissions.util');

module.exports = async function authMiddleware(req, res, next) {
  try {
    // Avoid redundant DB lookups when multiple routers mount authMiddleware on the same request path
    if (req.user && req.user.id && req.user.accountStatus === 'ACTIVE') {
      return next();
    }

    let token = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.split(' ')[1];
    } else if (req.query && req.query.token) {
      token = req.query.token;
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: getText('UNAUTHORIZED', req.lang),
      });
    }

    const decoded = jwt.verify(token, env.JWT_SECRET);

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        email: true,
        role: true,
        fullName: true,
        phone: true,
        companyName: true,
        taxId: true,
        agentTier: true,
        preferredLanguage: true,
        accountStatus: true,
        isVerified: true,
        adminPermissionsJson: true,
      },
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: getText('UNAUTHORIZED', req.lang),
      });
    }

    if (user.accountStatus !== 'ACTIVE') {
      return res.status(403).json({
        success: false,
        message: user.accountStatus === 'SUSPENDED'
          ? 'Hesabınız dayandırılıb. Dəstək xidməti ilə əlaqə saxlayın.'
          : 'Zəhmət olmasa əvvəlcə şifrənizi təyin edib hesabınızı aktivləşdirin.',
      });
    }

    req.user = {
      ...user,
      adminPermissions: resolveEffectiveAdminPermissions(user.role, user.adminPermissionsJson),
    };
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: getText('UNAUTHORIZED', req.lang),
    });
  }
};

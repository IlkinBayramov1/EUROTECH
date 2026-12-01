const { getText } = require('../i18n');
const { hasAdminPermission, isStaffRole } = require('../utils/adminPermissions.util');

function requireRoles(allowedRoles = []) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: getText('UNAUTHORIZED', req.lang),
      });
    }

    if (allowedRoles.length > 0 && !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: getText('FORBIDDEN', req.lang),
      });
    }

    next();
  };
}

function requireAdminPermission(moduleKey, action = 'view') {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: getText('UNAUTHORIZED', req.lang),
      });
    }

    if (!isStaffRole(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: getText('FORBIDDEN', req.lang),
      });
    }

    if (!hasAdminPermission(req.user, moduleKey, action)) {
      return res.status(403).json({
        success: false,
        message: `Insufficient permission: requires ${moduleKey}.${action} access.`,
      });
    }

    next();
  };
}

function requireAnyAdminPermission(requirements = []) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: getText('UNAUTHORIZED', req.lang),
      });
    }
    if (!isStaffRole(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: getText('FORBIDDEN', req.lang),
      });
    }
    const allowed = requirements.some(([mod, act]) => hasAdminPermission(req.user, mod, act || 'view'));
    if (!allowed) {
      return res.status(403).json({
        success: false,
        message: 'Insufficient permission to access this resource.',
      });
    }
    next();
  };
}

module.exports = {
  requireRoles,
  requireAdminPermission,
  requireAnyAdminPermission,
};

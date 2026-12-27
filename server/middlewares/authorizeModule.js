const { t } = require('../i18n');

// middlewares/authorizeModule.js

const isAdminUser = (user) => Boolean(user?.is_admin || user?.isAdmin || user?.role === 'admin');

/**
 * Checks whether a user may perform `action` on a module (admins always may).
 */
const hasModulePermission = (user, tableName, action) => {
    if (isAdminUser(user)) return true;
    const table = String(tableName || '').toLowerCase();
    const userPermissions = user?.permissions || [];
    return userPermissions.some(p => p === `${table}:${action}` || p === `${table}:manage` || p === '*');
};

/**
 * Middleware to check granular permissions or admin status.
 * @param {string} action - 'read', 'create', 'update', 'delete', or 'admin'
 */
const checkPermission = (action = 'read') => {
    return (req, res, next) => {
        try {
            const user = req.user;

            if (!user) {
                return res.status(401).json({ success: false, message: t('Unauthorized: User missing from request context.') });
            }

            // 1. Admin Flag Check: admins bypass all granular checks
            if (isAdminUser(user)) {
                return next();
            }

            // 2. Strict Admin-Only Guard
            if (action === 'admin') {
                return res.status(403).json({ 
                    success: false, 
                    message: t('Forbidden: Admin privileges required to perform this action.') 
                });
            }

            // 3. Resolve Target Table / Module Name
            const tableName = (req.params.tableName || req.body.tableName || '').toLowerCase();

            if (!tableName) {
                return res.status(400).json({ success: false, message: t('Bad Request: Module target name unresolved.') });
            }

            // 4. Check Granular Module Permissions (expected: ['users:read', 'invoices:delete', ...])
            if (!hasModulePermission(user, tableName, action)) {
                return res.status(403).json({
                    success: false,
                    message: t('Forbidden: You lack \'{action}\' permission for the \'{tableName}\' module.', { action, tableName })
                });
            }

            next();
        } catch (error) {
            console.error('Authorization Middleware Error:', error);
            return res.status(500).json({ success: false, message: t('Internal Authorization Error') });
        }
    };
};

/**
 * Express middleware helper dedicated to strictly guarding Admin-Only routes.
 */
const requireAdmin = (req, res, next) => {
    if (!isAdminUser(req.user)) {
        return res.status(403).json({ 
            success: false, 
            message: t('Access denied: Admin privileges required.') 
        });
    }
    
    next();
};

module.exports = { checkPermission, requireAdmin, hasModulePermission, isAdminUser };
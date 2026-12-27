// middlewares/authMiddleware.js
const jwt = require('jsonwebtoken');
const { t } = require('../i18n');

// Ensure fallback secret matches AuthController.js exactly
const JWT_SECRET = process.env.JWT_SECRET || 'your_super_secret_session_key';

const verifyToken = (req, res, next) => {
    // 1. Extract from Authorization Header (Bearer <token>)
    const authHeader = req.headers.authorization;
    let token = authHeader && authHeader.split(' ')[1];

    // 2. Fallback to auth_token cookie if Header is not present
    if (!token && req.cookies) {
        token = req.cookies.auth_token;
    }

    if (!token) {
        return res.status(401).json({ success: false, message: t('Access Token Missing') });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        
        // Attach user info to req.user for downstream usage
        req.user = {
            id: decoded.id || decoded.userId,
            email: decoded.email,
            is_admin: Boolean(decoded.is_admin || decoded.isAdmin),
            permissions: decoded.permissions || []
        };

        next();
    } catch (error) {
        console.error('JWT Verification Error:', error.message);
        return res.status(403).json({ success: false, message: t('Invalid or expired token.') });
    }
};

module.exports = { verifyToken };
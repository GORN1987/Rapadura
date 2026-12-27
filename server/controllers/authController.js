const { OAuth2Client } = require('google-auth-library');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { executeQuery, SQL } = require('../db');
const teamService = require('../services/teamService');
const moduleService = require('../services/moduleService');
const { isLanguage, t } = require('../i18n');

const JWT_SECRET = process.env.JWT_SECRET || 'your_super_secret_session_key';
const client = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const ALGORITHM = 'aes-256-gcm';
const RAW_KEY = process.env.ENCRYPTION_KEY || 'd6F3E0a4F1b2C3d4E5f6A7b8C9d0E1f2';
// Passwords saved through the Users module are encrypted by moduleService with sha256(key);
// older rows were encrypted with the raw key bytes, so both are tried
const ENCRYPTION_KEYS = [
    crypto.createHash('sha256').update(RAW_KEY).digest(),
    Buffer.from(RAW_KEY, 'utf-8')
];

class AuthController {
 
    /**
     * Helper to fetch user permissions and format them into 'module:action' strings
     * Maps DB flags: can_view -> read, can_create -> create, can_edit -> update, can_delete -> delete
     */
    async getUserPermissions(userId) {
        try {
            const query = `
                SELECT module_name, can_view, can_create, can_edit, can_delete 
                FROM user_permissions 
                WHERE user_id = ?
            `;
            const rows = await executeQuery(query, [userId]);

            const permissions = [];
            
            for (const row of rows) {
                const moduleName = row.module_name.toLowerCase();

                // Map boolean flags to middleware expected actions
                if (row.can_view)   permissions.push(`${moduleName}:read`);
                if (row.can_create) permissions.push(`${moduleName}:create`);
                if (row.can_edit)   permissions.push(`${moduleName}:update`);
                if (row.can_delete) permissions.push(`${moduleName}:delete`);
            }

            return permissions;
        } catch (err) {
            console.error('Error fetching user permissions:', err);
            return [];
        }
    }

    /**
     * Decrypts encrypted credentials stored in DB
     */
    decryptPassword(encryptedData) {
        if (!encryptedData) return null;
        const [ivHex, authTagHex, encryptedHex] = encryptedData.split(':');
        if (!ivHex || !authTagHex || !encryptedHex) return null;

        for (const key of ENCRYPTION_KEYS) {
            try {
                const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivHex, 'hex'));
                decipher.setAuthTag(Buffer.from(authTagHex, 'hex'));

                let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
                decrypted += decipher.final('utf8');
                return decrypted;
            } catch (err) {
                // wrong key for this row: try the next one
            }
        }
        console.error('Credential payload decryption failure: no key matches the stored password');
        return null;
    }

    // The JWT claims of a user record (permissions included)
    buildClaims(dbUser, permissions) {
        return {
            id: dbUser.id,
            email: dbUser.email,
            name: dbUser.display_name,
            is_admin: Boolean(dbUser.is_admin),
            permissions
        };
    }

    // The JWT claims of the old System Admin login (ADMIN_USER / ADMIN_PASS, no user record). Only MCP
    // refresh tokens issued before the root admin got a user record still use it.
    systemAdminClaims() {
        return { username: process.env.ADMIN_USER, is_admin: true, permissions: ['*:*'] };
    }

    // Root admin: the user whose user name is ADMIN_USER
    rootAdminName() {
        return String(process.env.ADMIN_USER || '').trim();
    }

    generateTemporaryPassword() {
        // 12 characters, no look-alike ones (0/O, 1/l/I)
        const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
        return Array.from(crypto.randomBytes(12), (byte) => alphabet[byte % alphabet.length]).join('');
    }

    /**
     * First sign-in of the root admin: when no user named ADMIN_USER exists yet and the credentials match
     * ADMIN_USER / ADMIN_PASS (app settings), creates that user as an admin with a temporary password.
     * Returns the temporary password, or null when this isn't such a sign-in.
     */
    async createRootAdminIfMissing(username, password) {
        const rootName = this.rootAdminName();
        if (!rootName || !process.env.ADMIN_PASS) return null;
        if (String(username).trim() !== rootName || password !== process.env.ADMIN_PASS) return null;

        if ((await executeQuery('SELECT id FROM users WHERE user_name = ?', [rootName])).length) return null;

        const temporaryPassword = this.generateTemporaryPassword();

        // A user registered with that email address (e.g. through Google sign-in) becomes the root admin
        const sameEmail = await executeQuery('SELECT id FROM users WHERE email = ? ORDER BY id', [rootName]);
        if (sameEmail.length) {
            await executeQuery(
                'UPDATE users SET user_name = ?, password = ?, is_admin = 1, must_change_password = 1 WHERE id = ?',
                [rootName, moduleService.encrypt(temporaryPassword), sameEmail[0].id]
            );
            console.log(`User ${sameEmail[0].id} (${rootName}) made the root admin, with a temporary password`);
            return temporaryPassword;
        }

        const result = await executeQuery(
            `INSERT INTO users (user_name, display_name, email, password, is_admin, must_change_password)
             VALUES (?, ?, ?, ?, 1, 1)`,
            [rootName, 'Root Admin', rootName.includes('@') ? rootName : null, moduleService.encrypt(temporaryPassword)]
        );
        await teamService.addUserToGlobalTeam(result.insertId);
        console.log(`Root admin user "${rootName}" created (id ${result.insertId}) with a temporary password`);
        return temporaryPassword;
    }

    /**
     * Checks a username (or email) and password sign-in against the users table: only registered users
     * can sign in. Returns { claims, user } (JWT claims and the profile sent to the client),
     * { passwordChangeRequired: true, user } when the password is temporary, or null when the credentials are wrong.
     */
    async authenticate(username, password) {
        // Several users may list the same address among their emails: exact user name first, then
        // exact email, then email lists; the first of them whose password matches signs in
        const userQuery = `
            SELECT id, email, display_name, password, profile_picture, is_admin, theme_mode, language, must_change_password
            FROM users
            WHERE user_name = ?
            OR email = ?
            OR ${SQL.inList('?', 'email')}
            ORDER BY CASE WHEN user_name = ? THEN 1 ELSE 0 END DESC, CASE WHEN email = ? THEN 1 ELSE 0 END DESC, id`;

        const cleanIdentifier = String(username).trim();
        const userRows = await executeQuery(userQuery, Array(5).fill(cleanIdentifier));
        const userRow = userRows.find((row) => {
            const decryptedDbPassword = this.decryptPassword(row.password);
            return Boolean(decryptedDbPassword) && decryptedDbPassword === password;
        });
        if (!userRow) return null;

        const { password: storedPassword, must_change_password: mustChangePassword, ...dbUser } = userRow;
        if (mustChangePassword) return { passwordChangeRequired: true, user: { id: dbUser.id } };

        const permissions = await this.getUserPermissions(dbUser.id);
        return { claims: this.buildClaims(dbUser, permissions), user: { ...dbUser, permissions } };
    }

    // Current JWT claims of a user (permissions re-read), or null when the user no longer exists
    async getUserClaims(userId) {
        const rows = await executeQuery('SELECT id, email, display_name, is_admin FROM users WHERE id = ?', [userId]);
        if (!rows.length) return null;
        return this.buildClaims(rows[0], await this.getUserPermissions(userId));
    }

    // Signs the session token, sets the cookie and sends the signed-in user
    sendSession(res, session, message) {
        const sessionToken = jwt.sign(session.claims, JWT_SECRET, { expiresIn: '24h' });

        res.cookie('auth_token', sessionToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: 24 * 60 * 60 * 1000
        });

        return res.status(200).json({ success: true, message, token: sessionToken, user: session.user });
    }

    login = async (req, res) => {
        const { username = req.body.email, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({ success: false, message: t('Username and password are required.') });
        }

        try {
            const temporaryPassword = await this.createRootAdminIfMissing(username, password);
            if (temporaryPassword) {
                return res.status(201).json({
                    success: false,
                    rootAdminCreated: true,
                    temporaryPassword,
                    message: t('The root admin account was created. Sign in with this temporary password, then choose your own.')
                });
            }

            const session = await this.authenticate(username, password);
            if (!session) {
                return res.status(401).json({ success: false, message: t('Invalid username or password.') });
            }
            if (session.passwordChangeRequired) {
                return res.status(403).json({
                    success: false,
                    passwordChangeRequired: true,
                    message: t('Your password is temporary. Choose a new password to continue.')
                });
            }

            return this.sendSession(res, session, t('Authenticated successfully'));

        } catch (error) {
            console.error('Database Sign-In Routing Error:', error);
            return res.status(500).json({ success: false, message: t('Internal validation operational exception.') });
        }
    };

    // POST /auth/change-password { username, password, newPassword } — replaces the current (e.g. temporary)
    // password and signs the user in
    changePassword = async (req, res) => {
        const { username = req.body.email, password, newPassword } = req.body || {};

        if (!username || !password || !newPassword) {
            return res.status(400).json({ success: false, message: t('Username, current password and new password are required.') });
        }
        if (String(newPassword).length < 8) {
            return res.status(400).json({ success: false, message: t('The new password must have at least 8 characters.') });
        }
        if (newPassword === password) {
            return res.status(400).json({ success: false, message: t('The new password must be different from the current one.') });
        }

        try {
            const current = await this.authenticate(username, password);
            if (!current) {
                return res.status(401).json({ success: false, message: t('Invalid username or password.') });
            }

            await executeQuery(
                'UPDATE users SET password = ?, must_change_password = 0 WHERE id = ?',
                [moduleService.encrypt(newPassword), current.user.id]
            );

            const session = await this.authenticate(username, newPassword);
            return this.sendSession(res, session, t('Password changed'));
        } catch (error) {
            console.error('Password change failure:', error);
            return res.status(500).json({ success: false, message: t('Failed to change the password.') });
        }
    };

    // Session check: token claims plus the profile shown in the app header (name, Google photo)
    verify = async (req, res) => {
        if (!req.user.id) {
            return res.json({ success: true, user: { ...req.user, display_name: t('System Admin') } });
        }

        try {
            const rows = await executeQuery(
                'SELECT id, email, display_name, first_name, last_name, profile_picture, theme_mode, language FROM users WHERE id = ?',
                [req.user.id]
            );
            return res.json({ success: true, user: { ...rows[0], ...req.user } });
        } catch (error) {
            console.error('Session profile lookup failed:', error);
            return res.json({ success: true, user: req.user });
        }
    };

    // PUT /auth/preferences { themeMode?: 'dark' | 'light', language?: 'en' | 'es' | 'pt' | null, userId? } — display
    // preferences to change (language null = follow the system language) of the signed-in
    // user, or (admins only) of the user `userId`
    updatePreferences = async (req, res) => {
        const { themeMode, language, userId } = req.body || {};
        if (themeMode === undefined && language === undefined) {
            return res.status(400).json({ success: false, message: t('No preference to save.') });
        }
        if (language !== undefined && language !== null && !isLanguage(language)) {
            return res.status(400).json({ success: false, message: t('Unknown language.') });
        }
        if (themeMode !== undefined && !['dark', 'light'].includes(themeMode)) {
            return res.status(400).json({ success: false, message: t('Theme must be "dark" or "light".') });
        }

        const isOtherUser = userId !== undefined && userId !== null && String(userId) !== String(req.user.id);
        if (isOtherUser) {
            if (!teamService.isAdminUser(req.user)) {
                return res.status(403).json({ success: false, message: t('Only admins can change another user\'s preferences.') });
            }
            if (!Number.isInteger(Number(userId)) || Number(userId) <= 0) {
                return res.status(400).json({ success: false, message: t('Invalid user.') });
            }
        } else if (!req.user.id) {
            // The built-in system admin login has no user record: its choice only lives in the browser
            return res.json({ success: true, stored: false });
        }

        try {
            const targetId = isOtherUser ? Number(userId) : req.user.id;
            const changes = [
                ...(themeMode !== undefined ? [['theme_mode', themeMode]] : []),
                ...(language !== undefined ? [['language', language]] : [])
            ];
            const result = await executeQuery(
                `UPDATE users SET ${changes.map(([column]) => `${column} = ?`).join(', ')} WHERE id = ?`,
                [...changes.map(([, value]) => value), targetId]
            );
            if (!result.affectedRows) return res.status(404).json({ success: false, message: t('User not found.') });
            return res.json({ success: true, stored: true });
        } catch (error) {
            console.error('Saving user preferences failed:', error);
            return res.status(500).json({ success: false, message: t('Failed to save preferences.') });
        }
    };

    logout(req, res) {
        res.clearCookie('auth_token', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            path: '/' // Must match the cookie path set on login
        });
        return res.status(200).json({ success: true, message: t('Logged out cleanly.') });
    }

    // Google sign-in: only registered users can sign in. The Google account is matched to a user by its
    // Google ID (linked at an earlier sign-in) or by email address (primary email first, then email lists).
    googleLogin = async (req, res) => {
        const { token } = req.body;

        if (!token) {
            return res.status(400).json({ success: false, message: t('Google Token ID is required.') });
        }

        let payload;
        try {
            const ticket = await client.verifyIdToken({
                idToken: token,
                audience: process.env.GOOGLE_CLIENT_ID,
            });
            payload = ticket.getPayload();
        } catch (error) {
            console.error('Google SSO Error:', error);
            return res.status(401).json({ success: false, message: t('Invalid Google signature validation payload.') });
        }

        try {
            const {
                sub: googleId, email, email_verified: emailVerified, picture, name, given_name: givenName, family_name: familyName
            } = payload;
            const cleanEmail = String(email || '').trim();

            // Email matching only trusts addresses Google has verified
            const matchEmail = Boolean(emailVerified && cleanEmail);
            const userQuery = `
                SELECT id, google_id, email, display_name, profile_picture, is_admin, theme_mode, language
                FROM users
                WHERE google_id = ?
                ${matchEmail ? `OR email = ? OR ${SQL.inList('?', 'email')}` : ''}
                ORDER BY CASE WHEN google_id = ? THEN 1 ELSE 0 END DESC, CASE WHEN email = ? THEN 1 ELSE 0 END DESC, id`;
            const userRows = await executeQuery(
                userQuery,
                matchEmail ? [googleId, cleanEmail, cleanEmail, googleId, cleanEmail] : [googleId, googleId, cleanEmail]
            );
            const dbUser = userRows[0];

            if (!dbUser) {
                return res.status(403).json({
                    success: false,
                    message: t('No user is registered with {cleanEmail}. Ask an administrator to add you.', { cleanEmail: cleanEmail || t('this Google account') })
                });
            }

            // Link the Google account and keep its photo up to date. Names still empty (e.g. users created
            // by an invitation, which only know the email address) are filled from the Google profile.
            const fillIfEmpty = (column) => `${column} = CASE WHEN ${column} IS NULL OR ${column} = '' THEN ? ELSE ${column} END`;
            await executeQuery(
                `UPDATE users SET google_id = ?, profile_picture = ?, ${fillIfEmpty('display_name')}, ${fillIfEmpty('first_name')}, ${fillIfEmpty('last_name')} WHERE id = ?`,
                [googleId, picture || dbUser.profile_picture || null, name || null, givenName || null, familyName || null, dbUser.id]
            );
            const { google_id: storedGoogleId, ...user } = {
                ...dbUser,
                display_name: dbUser.display_name || name || null,
                profile_picture: picture || dbUser.profile_picture
            };

            const permissions = await this.getUserPermissions(user.id);
            return this.sendSession(
                res,
                { claims: this.buildClaims(user, permissions), user: { ...user, permissions } },
                t('Google login successful')
            );
        } catch (error) {
            console.error('Google SSO user lookup failure:', error);
            return res.status(500).json({ success: false, message: t('Google sign-in failed.') });
        }
    };
}

module.exports = new AuthController();
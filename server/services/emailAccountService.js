const { executeQuery } = require('../db');
const { SYSTEM_FIELDS } = require('./systemFields');
const { encryptSecret, decryptSecret } = require('./secretBox');
const { t } = require('../i18n');

/*
 * Mail accounts managed in the admin area (Email Settings):
 *  - outbound accounts send the app's mail, through an SMTP server (`smtp`) or an Exchange
 *    (Microsoft 365) mailbox signed in with OAuth (`exchange`, see outboundEmailService);
 *  - inbound accounts are IMAP mailboxes (`imap`) the email sync reads from.
 * Each direction has one default account, used when no account is picked. The first account of a
 * direction becomes its default, and deleting the default promotes the oldest remaining one.
 *
 * The type's settings are kept as JSON in `config`. Secrets (passwords, client secret, refresh
 * token) are stored encrypted (see secretBox) and never leave the server: the admin page gets has*
 * flags instead. A secret left blank on save keeps the stored one.
 */

const ACCOUNTS_TABLE = 'email_accounts';
const DIRECTIONS = { outbound: ['smtp', 'exchange'], inbound: ['imap'] };
const SMTP_SECURITY = ['ssl', 'starttls', 'none'];
const MAX_TEXT_LENGTH = 255;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HOST_PATTERN = /^[a-z0-9.-]+$/i;
// Directory (tenant) ID: a GUID, a domain, or "organizations" / "common"
const TENANT_PATTERN = /^[a-z0-9.-]+$/i;
const CLIENT_ID_PATTERN = /^[a-z0-9-]+$/i;

class EmailAccountError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const fail = (message, status) => { throw new EmailAccountError(message, status); };

const toId = (value) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) fail(t('Invalid account id.'));
    return id;
};

const text = (value, label) => {
    const clean = String(value ?? '').trim();
    if (clean.length > MAX_TEXT_LENGTH) fail(t('{label} can\'t exceed {maxTextLength} characters.', { label, maxTextLength: MAX_TEXT_LENGTH }));
    return clean;
};

const host = (value, label) => {
    const clean = text(value, label);
    if (!clean) fail(t('Enter the {label}.', { label }));
    if (!HOST_PATTERN.test(clean)) fail(t('{label} must be a host name such as mail.example.com.', { label }));
    return clean;
};

const port = (value, fallback, label) => {
    if (value === '' || value === null || value === undefined) return fallback;
    const num = Number(value);
    if (!Number.isInteger(num) || num < 1 || num > 65535) fail(t('{label} must be a number between 1 and 65535.', { label }));
    return num;
};

const email = (value, label) => {
    const clean = text(value, label);
    if (clean && !EMAIL_PATTERN.test(clean)) fail(t('{label} must be an email address.', { label }));
    return clean;
};

// A new secret replaces the stored one; blank keeps it
const secret = (value, storedEnc) => {
    const clean = String(value ?? '');
    return clean ? encryptSecret(clean) : (storedEnc || null);
};

// Settings of each type from the request, merged with the stored config (secrets)
const NORMALIZERS = {
    smtp: (input, stored) => {
        const security = String(input.security || 'starttls').toLowerCase();
        if (!SMTP_SECURITY.includes(security)) fail(t('Choose SSL/TLS, STARTTLS or None as the SMTP security.'));
        const username = text(input.username, t('SMTP username'));
        const config = {
            fromName: text(input.fromName, t('From name')),
            fromAddress: email(input.fromAddress, t('From address')),
            host: host(input.host, t('SMTP server')),
            port: port(input.port, security === 'ssl' ? 465 : 587, t('SMTP port')),
            security,
            username,
            // Without a username the server is used without authentication
            passwordEnc: username ? secret(input.password, stored.passwordEnc) : null,
            allowSelfSigned: Boolean(input.allowSelfSigned)
        };
        if (!config.fromAddress) fail(t('Enter the From address.'));
        if (username && !config.passwordEnc) fail(t('Enter the SMTP password.'));
        return config;
    },

    exchange: (input, stored) => {
        const tenantId = text(input.tenantId, t('Directory (tenant) ID'));
        const clientId = text(input.clientId, t('Application (client) ID'));
        if (!tenantId) fail(t('Enter the Directory (tenant) ID.'));
        if (!clientId) fail(t('Enter the Application (client) ID.'));
        if (!TENANT_PATTERN.test(tenantId)) fail(t('Directory (tenant) ID must be a GUID or a domain.'));
        if (!CLIENT_ID_PATTERN.test(clientId)) fail(t('Application (client) ID must be a GUID.'));
        // A sign-in belongs to the app registration it was made with
        const sameApp = tenantId === stored.tenantId && clientId === stored.clientId;
        const config = {
            fromName: text(input.fromName, t('From name')),
            fromAddress: email(input.fromAddress, t('From address')),
            tenantId,
            clientId,
            clientSecretEnc: secret(input.clientSecret, stored.clientSecretEnc),
            refreshTokenEnc: sameApp ? stored.refreshTokenEnc || null : null,
            account: sameApp ? stored.account || '' : '',
            connectedAt: sameApp ? stored.connectedAt || null : null
        };
        if (!config.clientSecretEnc) fail(t('Enter the client secret.'));
        return config;
    },

    imap: (input, stored) => {
        const tls = input.tls === undefined ? true : Boolean(input.tls);
        const config = {
            host: host(input.host, t('IMAP server')),
            port: port(input.port, tls ? 993 : 143, t('IMAP port')),
            tls,
            username: text(input.username, t('IMAP username')),
            passwordEnc: secret(input.password, stored.passwordEnc)
        };
        if (!config.username) fail(t('Enter the IMAP username.'));
        if (!config.passwordEnc) fail(t('Enter the IMAP password.'));
        return config;
    }
};

// MySQL returns JSON columns parsed; MariaDB stores them as text
const parseConfig = (config) => (typeof config === 'string' ? JSON.parse(config) : config) || {};

// Account for the admin page, without secrets
const toPublic = (row) => {
    const { passwordEnc, clientSecretEnc, refreshTokenEnc, ...settings } = parseConfig(row.config);
    if (row.type === 'exchange') {
        Object.assign(settings, { hasClientSecret: Boolean(clientSecretEnc), connected: Boolean(refreshTokenEnc) });
    } else {
        settings.hasPassword = Boolean(passwordEnc);
    }
    return {
        id: row.id,
        direction: row.direction,
        name: row.name,
        type: row.type,
        isDefault: Boolean(row.is_default),
        settings,
        date_modified: row.date_modified
    };
};

// Account with its secrets decrypted, for sending or syncing
const toUsable = (row) => {
    const { passwordEnc, clientSecretEnc, refreshTokenEnc, ...settings } = parseConfig(row.config);
    return {
        id: row.id,
        direction: row.direction,
        name: row.name,
        type: row.type,
        ...settings,
        password: decryptSecret(passwordEnc),
        clientSecret: decryptSecret(clientSecretEnc),
        refreshToken: decryptSecret(refreshTokenEnc)
    };
};

class EmailAccountService {
    async ensureTable() {
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${ACCOUNTS_TABLE}\` (
                id INT AUTO_INCREMENT PRIMARY KEY,
                direction VARCHAR(10) NOT NULL,
                name VARCHAR(${MAX_TEXT_LENGTH}) NOT NULL,
                type VARCHAR(20) NOT NULL,
                is_default TINYINT(1) NOT NULL DEFAULT 0,
                config JSON NOT NULL,
                date_entered ${SYSTEM_FIELDS.date_entered},
                date_modified ${SYSTEM_FIELDS.date_modified},
                KEY idx_email_accounts_direction (direction)
            )
        `);
    }

    async getRow(id) {
        const rows = await executeQuery(`SELECT * FROM \`${ACCOUNTS_TABLE}\` WHERE id = ?`, [toId(id)]);
        if (!rows.length) fail(t('Email account not found.'), 404);
        return rows[0];
    }

    // Every account (of one direction when given), defaults first
    async list(direction) {
        const rows = direction
            ? await executeQuery(`SELECT * FROM \`${ACCOUNTS_TABLE}\` WHERE direction = ? ORDER BY is_default DESC, name`, [direction])
            : await executeQuery(`SELECT * FROM \`${ACCOUNTS_TABLE}\` ORDER BY direction, is_default DESC, name`);
        return rows.map(toPublic);
    }

    async get(id) {
        return toPublic(await this.getRow(id));
    }

    /*
     * The account to send or sync with: `id` when given, otherwise the direction's default.
     * Resolves with its secrets decrypted.
     */
    async getForUse(direction, id) {
        if (id) {
            const row = await this.getRow(id);
            if (row.direction !== direction) {
                fail(direction === 'inbound'
                    ? t('"{name}" is not an inbound account.', { name: row.name })
                    : t('"{name}" is not an outbound account.', { name: row.name }));
            };
            return toUsable(row);
        }
        const rows = await executeQuery(
            `SELECT * FROM \`${ACCOUNTS_TABLE}\` WHERE direction = ? ORDER BY is_default DESC, id LIMIT 1`,
            [direction]
        );
        if (!rows.length) {
            fail(direction === 'inbound'
                ? t('No inbound email account is configured. Add one in Email Settings.')
                : t('No outbound email account is configured. Add one in Email Settings.'));
        }
        return toUsable(rows[0]);
    }

    // body: { direction, name, type, isDefault, settings: {...} }; resolves to the new id
    async create(input = {}) {
        const direction = String(input.direction || '').toLowerCase();
        if (!DIRECTIONS[direction]) fail(t('Choose outbound or inbound.'));
        const { name, type, config } = this.normalize(direction, input, {});

        const result = await executeQuery(
            `INSERT INTO \`${ACCOUNTS_TABLE}\` (direction, name, type, config) VALUES (?, ?, ?, ?)`,
            [direction, name, type, JSON.stringify(config)]
        );
        const [{ count }] = await executeQuery(
            `SELECT COUNT(*) AS count FROM \`${ACCOUNTS_TABLE}\` WHERE direction = ? AND is_default = 1`,
            [direction]
        );
        if (input.isDefault || !count) await this.setDefault(result.insertId);
        return result.insertId;
    }

    // body: { name, type, isDefault, settings: {...} } — the direction can't change
    async update(id, input = {}) {
        const row = await this.getRow(id);
        const stored = input.type === row.type ? parseConfig(row.config) : {};
        const { name, type, config } = this.normalize(row.direction, input, stored);

        await executeQuery(
            `UPDATE \`${ACCOUNTS_TABLE}\` SET name = ?, type = ?, config = ? WHERE id = ?`,
            [name, type, JSON.stringify(config), row.id]
        );
        // A direction always keeps a default: another account is made default instead of unsetting one
        if (input.isDefault && !row.is_default) await this.setDefault(row.id);
    }

    normalize(direction, input, stored) {
        const name = text(input.name, t('Account name'));
        if (!name) fail(t('Enter an account name.'));
        const type = String(input.type || '').toLowerCase();
        if (!DIRECTIONS[direction].includes(type)) {
            fail(direction === 'outbound' ? t('Choose SMTP or Exchange as the connection.') : t('Inbound accounts must be IMAP.'));
        }
        return { name, type, config: NORMALIZERS[type](input.settings || {}, stored) };
    }

    async setDefault(id) {
        const row = await this.getRow(id);
        await executeQuery(
            `UPDATE \`${ACCOUNTS_TABLE}\` SET is_default = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE direction = ?`,
            [row.id, row.direction]
        );
    }

    async remove(id) {
        const row = await this.getRow(id);
        await executeQuery(`DELETE FROM \`${ACCOUNTS_TABLE}\` WHERE id = ?`, [row.id]);
        if (row.is_default) {
            const [next] = await executeQuery(
                `SELECT id FROM \`${ACCOUNTS_TABLE}\` WHERE direction = ? ORDER BY id LIMIT 1`,
                [row.direction]
            );
            if (next) await this.setDefault(next.id);
        }
    }

    // Exchange sign-in results (see outboundEmailService)
    async updateExchangeConfig(id, changes) {
        const row = await this.getRow(id);
        if (row.type !== 'exchange') fail(t('"{name}" is not an Exchange account.', { name: row.name }));
        const config = { ...parseConfig(row.config), ...changes };
        await executeQuery(`UPDATE \`${ACCOUNTS_TABLE}\` SET config = ? WHERE id = ?`, [JSON.stringify(config), row.id]);
    }

    setExchangeConnection(id, { refreshToken, account }) {
        return this.updateExchangeConfig(id, {
            refreshTokenEnc: encryptSecret(refreshToken),
            account: account || '',
            connectedAt: new Date().toISOString()
        });
    }

    // Microsoft rotates refresh tokens on use; the latest one is kept
    updateExchangeRefreshToken(id, refreshToken) {
        return this.updateExchangeConfig(id, { refreshTokenEnc: encryptSecret(refreshToken) });
    }

    clearExchangeConnection(id) {
        return this.updateExchangeConfig(id, { refreshTokenEnc: null, account: '', connectedAt: null });
    }
}

const service = new EmailAccountService();
service.EmailAccountError = EmailAccountError;

module.exports = service;

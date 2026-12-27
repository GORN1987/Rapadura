const { executeQuery } = require('../db');
const { t } = require('../i18n');

/*
 * Email log: everything that goes wrong (and, depending on the level, everything that happens)
 * around email, for debugging from Admin › Email Logs:
 *  - outbound:      sending through an outbound account (SMTP / Exchange)
 *  - exchange:      Microsoft sign-in and access tokens of Exchange accounts
 *  - inbound:       IMAP inbox syncs
 *  - notification:  emails sent by module logic (e.g. assignment notifications)
 *
 * Levels: error (failed), warning (skipped or partly failed), info (succeeded). Only entries at or
 * above the configured level are stored; errors also go to the server console. Logging never
 * throws: a failure to log is printed and ignored, so it can't break what it reports on.
 *
 * Details are JSON, and never hold secrets (passwords, tokens) or message bodies.
 */

const LOGS_TABLE = 'email_logs';
const SETTINGS_TABLE = 'email_log_settings';
const LEVELS = ['info', 'warning', 'error'];
const CATEGORIES = ['outbound', 'exchange', 'inbound', 'notification'];
const DEFAULT_SETTINGS = { enabled: true, minLevel: 'info', retentionDays: 90 };
const MAX_MESSAGE_LENGTH = 1000;
const MAX_DETAIL_STRING = 4000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const SECRET_KEYS = /pass(word)?|secret|token|authorization|cookie/i;

class EmailLogError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const fail = (message, status) => { throw new EmailLogError(message, status); };

// Detail values safe to store: secrets masked, long strings cut, circular references dropped
const sanitize = (value, seen = new WeakSet()) => {
    if (value === null || value === undefined) return value;
    if (typeof value === 'string') return value.length > MAX_DETAIL_STRING ? `${value.slice(0, MAX_DETAIL_STRING)}…` : value;
    if (typeof value !== 'object') return value;
    if (value instanceof Date) return value.toISOString();
    if (seen.has(value)) return '[circular]';
    seen.add(value);
    if (Array.isArray(value)) return value.map((item) => sanitize(item, seen));
    const clean = {};
    for (const [key, item] of Object.entries(value)) {
        if (item === undefined) continue;
        clean[key] = SECRET_KEYS.test(key) && typeof item !== 'boolean' ? '[hidden]' : sanitize(item, seen);
    }
    return clean;
};

/*
 * What is known about an error, for the log details: its message and the codes the mail libraries
 * and Microsoft attach (SMTP response codes, IMAP text codes, Graph / Entra error codes and
 * request ids), the wrapped cause, and the top of the stack.
 */
const describeError = (err) => {
    if (!err) return null;
    if (typeof err !== 'object') return { message: String(err) };
    const described = {
        name: err.name,
        message: err.message,
        status: err.status,
        code: err.code,
        errno: err.errno,
        syscall: err.syscall,
        hostname: err.hostname,
        address: err.address,
        port: err.port,
        // nodemailer (SMTP)
        command: err.command,
        responseCode: err.responseCode,
        response: err.response,
        // node-imap
        source: err.source,
        textCode: err.textCode,
        // Microsoft (see outboundEmailService)
        ...(err.details || {}),
        stack: typeof err.stack === 'string' ? err.stack.split('\n').slice(0, 6).join('\n') : undefined
    };
    if (err.cause && err.cause !== err) described.cause = describeError(err.cause);
    return Object.fromEntries(Object.entries(described).filter(([, value]) => value !== undefined && value !== null && value !== ''));
};

const parseJson = (value) => {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); } catch (e) { return value; }
};

class EmailLogService {
    constructor() {
        this.settings = null;
        this.lastPrune = 0;
    }

    async ensureTables() {
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${LOGS_TABLE}\` (
                id INT AUTO_INCREMENT PRIMARY KEY,
                level VARCHAR(10) NOT NULL,
                category VARCHAR(20) NOT NULL,
                action VARCHAR(50) NOT NULL,
                message VARCHAR(${MAX_MESSAGE_LENGTH}) NOT NULL,
                account_id INT NULL,
                details JSON NULL,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                KEY idx_email_logs_created (created_at),
                KEY idx_email_logs_level (level, created_at),
                KEY idx_email_logs_category (category, created_at)
            )
        `);
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${SETTINGS_TABLE}\` (
                id TINYINT PRIMARY KEY,
                enabled TINYINT(1) NOT NULL DEFAULT 1,
                min_level VARCHAR(10) NOT NULL DEFAULT '${DEFAULT_SETTINGS.minLevel}',
                retention_days INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.retentionDays}
            )
        `);
        await this.prune();
    }

    // { enabled, minLevel, retentionDays }
    async getSettings() {
        if (!this.settings) {
            const rows = await executeQuery(`SELECT enabled, min_level, retention_days FROM \`${SETTINGS_TABLE}\` WHERE id = 1`);
            this.settings = rows.length
                ? { enabled: Boolean(rows[0].enabled), minLevel: rows[0].min_level, retentionDays: rows[0].retention_days }
                : { ...DEFAULT_SETTINGS };
        }
        return this.settings;
    }

    async saveSettings({ enabled, minLevel, retentionDays } = {}) {
        if (!LEVELS.includes(minLevel)) fail(t('Choose the level to log: info, warning or error.'));
        const days = Number(retentionDays);
        if (!Number.isInteger(days) || days < 1 || days > 3650) fail(t('Keep logs between 1 and 3650 days.'));
        await executeQuery(
            `INSERT INTO \`${SETTINGS_TABLE}\` (id, enabled, min_level, retention_days) VALUES (1, ?, ?, ?)
             ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), min_level = VALUES(min_level), retention_days = VALUES(retention_days)`,
            [enabled ? 1 : 0, minLevel, days]
        );
        this.settings = null;
        await this.prune();
    }

    /*
     * entry: { level, category, action, message, accountId, details, error }
     * `error` is described into details.error (see describeError).
     */
    async log({ level = 'info', category, action, message, accountId = null, details = {}, error = null }) {
        try {
            if (level === 'error') console.error(`[email:${category}:${action}] ${message}`, error?.message || '');
            const settings = await this.getSettings();
            if (!settings.enabled || LEVELS.indexOf(level) < LEVELS.indexOf(settings.minLevel)) return;

            const fullDetails = sanitize({ ...details, ...(error ? { error: describeError(error) } : {}) });
            await executeQuery(
                `INSERT INTO \`${LOGS_TABLE}\` (level, category, action, message, account_id, details) VALUES (?, ?, ?, ?, ?, ?)`,
                [level, category, action, String(message || '').slice(0, MAX_MESSAGE_LENGTH), accountId || null, JSON.stringify(fullDetails)]
            );
            if (Date.now() - this.lastPrune > PRUNE_INTERVAL_MS) await this.prune();
        } catch (err) {
            console.error('Could not write the email log:', err.message, { level, category, action, message });
        }
    }

    error(category, action, message, extra = {}) { return this.log({ ...extra, level: 'error', category, action, message }); }

    warning(category, action, message, extra = {}) { return this.log({ ...extra, level: 'warning', category, action, message }); }

    info(category, action, message, extra = {}) { return this.log({ ...extra, level: 'info', category, action, message }); }

    // Drops the entries older than the retention period
    async prune() {
        this.lastPrune = Date.now();
        try {
            const { retentionDays } = await this.getSettings();
            await executeQuery(`DELETE FROM \`${LOGS_TABLE}\` WHERE created_at < NOW() - INTERVAL ? DAY`, [retentionDays]);
        } catch (err) {
            console.error('Could not prune the email log:', err.message);
        }
    }

    buildFilter({ level, category, action, accountId, search, from, to } = {}) {
        const where = [];
        const params = [];
        if (level) {
            if (!LEVELS.includes(level)) fail(t('Unknown level.'));
            where.push('level = ?');
            params.push(level);
        }
        if (category) {
            if (!CATEGORIES.includes(category)) fail(t('Unknown category.'));
            where.push('category = ?');
            params.push(category);
        }
        if (action) {
            where.push('action = ?');
            params.push(String(action));
        }
        if (accountId) {
            where.push('account_id = ?');
            params.push(Number(accountId));
        }
        if (search) {
            where.push('(message LIKE ? OR CAST(details AS CHAR) LIKE ?)');
            params.push(`%${search}%`, `%${search}%`);
        }
        for (const [value, operator] of [[from, '>='], [to, '<=']]) {
            if (!value) continue;
            const date = new Date(value);
            if (Number.isNaN(date.getTime())) fail(t('Invalid date filter.'));
            where.push(`created_at ${operator} ?`);
            params.push(date);
        }
        return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
    }

    // Newest first: { logs: [{ id, level, category, action, message, accountId, accountName, details, createdAt }], total }
    async list(query = {}) {
        const limit = Math.min(Math.max(parseInt(query.limit, 10) || 50, 1), 500);
        const page = Math.max(parseInt(query.page, 10) || 1, 1);
        const { sql, params } = this.buildFilter(query);

        const [{ total }] = await executeQuery(`SELECT COUNT(*) AS total FROM \`${LOGS_TABLE}\` ${sql}`, params);
        const rows = await executeQuery(
            `SELECT l.*, a.name AS account_name
             FROM (SELECT * FROM \`${LOGS_TABLE}\` ${sql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?) l
             LEFT JOIN email_accounts a ON a.id = l.account_id
             ORDER BY l.created_at DESC, l.id DESC`,
            [...params, limit, (page - 1) * limit]
        );
        return {
            total,
            logs: rows.map((row) => ({
                id: row.id,
                level: row.level,
                category: row.category,
                action: row.action,
                message: row.message,
                accountId: row.account_id,
                accountName: row.account_name,
                details: parseJson(row.details),
                createdAt: row.created_at
            }))
        };
    }

    /*
     * Overview of the last `days`: counts per level and category, and the most frequent error
     * messages (what fails most, when it last happened).
     */
    async summary(days = 7) {
        const span = Math.min(Math.max(parseInt(days, 10) || 7, 1), 3650);
        const counts = await executeQuery(
            `SELECT level, category, COUNT(*) AS count FROM \`${LOGS_TABLE}\`
             WHERE created_at >= NOW() - INTERVAL ? DAY GROUP BY level, category`,
            [span]
        );
        const topErrors = await executeQuery(
            `SELECT category, action, message, COUNT(*) AS count, MAX(created_at) AS lastSeen FROM \`${LOGS_TABLE}\`
             WHERE level = 'error' AND created_at >= NOW() - INTERVAL ? DAY
             GROUP BY category, action, message ORDER BY count DESC, lastSeen DESC LIMIT 10`,
            [span]
        );
        return { days: span, counts, topErrors };
    }

    async clear() {
        await executeQuery(`DELETE FROM \`${LOGS_TABLE}\``);
    }
}

const service = new EmailLogService();
Object.assign(service, { EmailLogError, LEVELS, CATEGORIES, describeError });

module.exports = service;

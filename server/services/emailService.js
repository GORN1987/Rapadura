const imapService = require('./imapService');
const { executeQuery } = require('../db');
const { normalizeBody } = require('./emailBodyService');
const emailLogService = require('./emailLogService');
const { t } = require('../i18n');

// Name of the user who reviewed an email (unread_emails e LEFT JOIN users u)
const REVIEWER_NAME = `COALESCE(NULLIF(u.display_name, ''), NULLIF(TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))), ''), u.user_name, u.email)`;

class EmailService {
    // Business formatting rule helper
    toMySQLDate(date) {
        return new Date(date)
            .toISOString()
            .slice(0, 19)
            .replace('T', ' ');
    }

    // options: { port, tls } of the IMAP server (993 over TLS by default)
    async processAndFetchEmails(username, password, imapServer, options = {}) {
        // Interacts with your external IMAP system
        return await imapService.fetchAndSaveEmails(username, password, imapServer, options);
    }

    /*
     * Imports the unread mail of an inbound account ({ id, name, host, port, tls, username,
     * password }; id/name empty for credentials sent with the request), logging the result in the
     * email log. Resolves to the number of emails processed.
     */
    async syncAccount(account) {
        const details = {
            account: { id: account.id, name: account.name, host: account.host, port: account.port || 993, tls: account.tls ?? true, username: account.username }
        };
        const label = account.name ? `"${account.name}"` : `${account.username}@${account.host}`;
        try {
            if (!account.password) {
                throw new Error(t('The IMAP password of {label} can\'t be read (missing, or EMAIL_SECRET_KEY changed). Enter it again in Email Settings.', { label }));
            }
            const count = await this.processAndFetchEmails(account.username, account.password, account.host, {
                port: account.port,
                tls: account.tls,
                account: { id: account.id, name: account.name }
            });
            await emailLogService.info('inbound', 'sync', `Synced ${count} email(s) from ${label}.`, { accountId: account.id, details: { ...details, count } });
            return count;
        } catch (err) {
            await emailLogService.error('inbound', 'sync', `Sync of ${label} failed: ${err.message}`, { accountId: account.id, details, error: err });
            err.emailLogged = true;
            throw err;
        }
    }

    async saveEmailsToDB(emails) {
        console.log(`[Service] Formatting and batches-saving ${emails.length} items...`);

        const query = `
            INSERT INTO unread_emails
            (mail_uuid, sender_email, subject, received_at, snippet, is_read, raw_body)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
            sender_email=VALUES(sender_email),
            subject=VALUES(subject),
            received_at=VALUES(received_at),
            snippet=VALUES(snippet),
            is_read=VALUES(is_read),
            raw_body=VALUES(raw_body)
        `;

        for (const email of emails) {
            await this.adoptLegacyRow(email);
            await executeQuery(query, [
                email.mail_uuid,
                email.sender_email,
                email.subject,
                this.toMySQLDate(email.received_at),
                email.snippet,
                0,
                email.raw_body
            ]);
        }
    }

    /*
     * Emails imported before ids came from the Message-ID got a throwaway one ("uuid-<seq>-<time>"), so
     * importing them again would add a second row. The legacy row with the same received time takes the
     * message's id instead, and the upsert then refreshes it (e.g. a subject whose accents were lost).
     */
    async adoptLegacyRow(email) {
        if (!email.mail_uuid || email.mail_uuid.startsWith('uuid-')) return;
        const existing = await executeQuery('SELECT id FROM unread_emails WHERE mail_uuid = ?', [email.mail_uuid]);
        if (existing.length) return;
        const legacy = await executeQuery(
            `SELECT id FROM unread_emails WHERE mail_uuid LIKE 'uuid-%' AND received_at = ?`,
            [this.toMySQLDate(email.received_at)]
        );
        if (legacy.length !== 1) return;
        await executeQuery('UPDATE unread_emails SET mail_uuid = ? WHERE id = ?', [email.mail_uuid, legacy[0].id]);
    }

    // Marks an email as reviewed by `userId`, or back to not reviewed; resolves to its review state or null
    async setReviewed(id, reviewed, userId) {
        const result = await executeQuery(
            reviewed
                ? 'UPDATE unread_emails SET reviewed_at = CURRENT_TIMESTAMP, reviewed_by = ? WHERE id = ?'
                : 'UPDATE unread_emails SET reviewed_at = NULL, reviewed_by = NULL WHERE id = ?',
            reviewed ? [userId || null, id] : [id]
        );
        if (!result.affectedRows) return null;
        const rows = await executeQuery(
            `SELECT e.id, e.reviewed_at, e.reviewed_by, ${REVIEWER_NAME} AS reviewed_by_name
             FROM unread_emails e LEFT JOIN users u ON u.id = e.reviewed_by WHERE e.id = ?`,
            [id]
        );
        return rows[0] || null;
    }

    async getPaginatedEmails(page, limit, sort) {
        const offset = (page - 1) * limit;
        const order = sort.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

        // Bodies can be several MB (attachments): the list only needs the preview, the body is loaded on open
        const dataQuery = `SELECT e.id, e.mail_uuid, e.sender_email, e.subject, e.received_at, e.snippet, e.is_read,
            e.reviewed_at, e.reviewed_by, ${REVIEWER_NAME} AS reviewed_by_name
            FROM unread_emails e LEFT JOIN users u ON u.id = e.reviewed_by
            ORDER BY e.received_at ${order} LIMIT ? OFFSET ?`;
        const countQuery = `SELECT COUNT(*) as total FROM unread_emails`;

        const [rows, countResult] = await Promise.all([
            executeQuery(dataQuery, [Number(limit), Number(offset)]),
            executeQuery(countQuery)
        ]);

        const totalItems = countResult[0].total;

        return {
            emails: rows,
            totalItems,
            totalPages: Math.ceil(totalItems / limit)
        };
    }

    // One email with its body decoded for display: { email, html, text, attachments } or null
    async getEmailBody(id) {
        const rows = await executeQuery(
            'SELECT id, sender_email, subject, received_at, raw_body FROM unread_emails WHERE id = ?',
            [id]
        );
        if (!rows.length) return null;
        const { raw_body: rawBody, ...email } = rows[0];
        const { html, text, attachments } = await normalizeBody(rawBody);
        return { email, html, text, attachments };
    }
}

module.exports = new EmailService();
const { executeQuery } = require('../db');
const emailAccountService = require('./emailAccountService');
const outboundEmailService = require('./outboundEmailService');
const emailLogService = require('./emailLogService');
const moduleLogicService = require('./moduleLogicService');
const { parseEmailList, isValidEmail } = require('./emailAddresses');
const { t } = require('../i18n');

/*
 * Checks of the email setup for Admin › Email Logs: everything that keeps mail from being sent or
 * synced, each with what to do about it. Results: [{ severity, area, title, detail, fix }] with
 * severity error (mail fails), warning (mail may fail or be skipped), info or ok.
 *
 * With `live`, outbound accounts are also contacted: SMTP servers are asked to accept a login
 * (no mail is sent) and Exchange accounts to issue an access token. Their failures are logged too.
 */

const NOTIFICATION_KEY = 'assignment_notification';
const RECENT_HOURS = 24;

const check = (severity, area, title, detail = '', fix = '') => ({ severity, area: t(area), title, detail, fix });

const personName = (user) => (
    user.display_name || [user.first_name, user.last_name].filter(Boolean).join(' ') || user.user_name || `#${user.id}`
);

// Stored secrets that can't be decrypted were saved with another EMAIL_SECRET_KEY
const checkSecrets = (account, usable) => {
    const results = [];
    const unreadable = (label) => check(
        'error', 'Accounts', t('"{name}": the {label} can\'t be read', { name: account.name, label }),
        t('It was saved with another encryption key (EMAIL_SECRET_KEY / JWT_SECRET changed).'),
        t('Edit "{name}" in Email Settings and enter the {label} again.', { name: account.name, label })
    );
    if (account.settings.hasPassword && !usable.password) results.push(unreadable(t('password')));
    if (account.settings.hasClientSecret && !usable.clientSecret) results.push(unreadable(t('client secret')));
    if (account.settings.connected && !usable.refreshToken) results.push(unreadable(t('Microsoft sign-in')));
    return results;
};

const checkOutboundAccount = async (account, live) => {
    const usable = await emailAccountService.getForUse('outbound', account.id);
    const results = checkSecrets(account, usable);
    const label = `"${account.name}" (${account.type === 'exchange' ? 'Exchange' : 'SMTP'}${account.isDefault ? `, ${t('default')}` : ''})`;

    if (account.type === 'exchange' && !account.settings.connected) {
        results.push(check('error', 'Accounts', t('{label} is not signed in', { label }),
            t('Exchange accounts send as the Microsoft mailbox signed in on them.'),
            t('Edit the account in Email Settings and click "Save & Sign in with Microsoft".')));
    }
    if (!live || results.some((result) => result.severity === 'error')) return results;

    try {
        if (account.type === 'exchange') {
            await outboundEmailService.getExchangeAccessToken(usable);
        } else {
            const transport = outboundEmailService.createSmtpTransport(usable);
            try {
                await transport.verify();
            } finally {
                transport.close();
            }
        }
        results.push(check('ok', 'Connection', t('{label} connects', { label }), account.type === 'exchange'
            ? t('Microsoft issued an access token for {account}.', { account: account.settings.account })
            : account.settings.username
                ? t('{server} accepted the connection and login.', { server: `${account.settings.host}:${account.settings.port}` })
                : t('{server} accepted the connection.', { server: `${account.settings.host}:${account.settings.port}` })));
    } catch (err) {
        await emailLogService.error(account.type === 'exchange' ? 'exchange' : 'outbound', 'check', `Connection test of ${label} failed: ${err.message}`, {
            accountId: account.id,
            details: { source: 'diagnostics' },
            error: err
        });
        results.push(check('error', 'Connection', t('{label} can\'t connect', { label }), err.message,
            account.type === 'exchange'
                ? t('Sign in with Microsoft again; if it keeps failing, check the app registration (client secret expiry, permissions) and the log details.')
                : t('Check the server, port, security and credentials; the log details hold the server\'s answer.')));
    }
    return results;
};

class EmailDiagnosticsService {
    async run({ live = false } = {}) {
        const results = [];

        // --- Logging and environment ---
        const logSettings = await emailLogService.getSettings();
        if (!logSettings.enabled) {
            results.push(check('warning', 'Logging', t('Email logging is off'), t('Failures are only printed to the server console.'), t('Turn logging on below.')));
        }
        if (!process.env.EMAIL_SECRET_KEY) {
            results.push(check('warning', 'Server', t('EMAIL_SECRET_KEY is not set'),
                t('Stored passwords are encrypted with the fallback key; if JWT_SECRET changes they become unreadable.'),
                t('Set EMAIL_SECRET_KEY in server/.env (then enter the account passwords again).')));
        }
        if (!process.env.CLIENT_ORIGIN) {
            results.push(check('info', 'Server', t('CLIENT_ORIGIN is not set'),
                t('Links in notification emails point to http://localhost:3000.'),
                t('Set CLIENT_ORIGIN in server/.env to the address users open the app at.')));
        }

        // --- Accounts ---
        const accounts = await emailAccountService.list();
        const outbound = accounts.filter((account) => account.direction === 'outbound');
        const inbound = accounts.filter((account) => account.direction === 'inbound');

        if (!outbound.length) {
            results.push(check('error', 'Accounts', t('No outbound email account'),
                t('Nothing can be sent: assignment notifications and test emails fail with "No outbound email account is configured".'),
                t('Add an SMTP or Exchange account in Admin › Email Settings.')));
        } else {
            const defaultAccount = outbound.find((account) => account.isDefault);
            results.push(check('ok', 'Accounts', t('{count} outbound account(s)', { count: outbound.length }), t('Default: "{name}".', { name: defaultAccount?.name || outbound[0].name })));
            for (const account of outbound) results.push(...await checkOutboundAccount(account, live));
        }

        if (!inbound.length) {
            results.push(check('info', 'Accounts', t('No inbound email account'), t('The inbox sync has no mailbox to read.'), t('Add an IMAP account in Admin › Email Settings to import mail.')));
        } else {
            for (const account of inbound) {
                results.push(...checkSecrets(account, await emailAccountService.getForUse('inbound', account.id)));
            }
        }

        // --- Assignment notification (Users › Module Logic) ---
        const logic = (await moduleLogicService.listForModule('users')).find((item) => item.key === NOTIFICATION_KEY);
        if (logic) {
            const { config } = logic;
            const fieldOptions = logic.settings.find((setting) => setting.key === 'fields')?.options || [];
            if (!logic.enabled) {
                results.push(check('warning', 'Notifications', t('Assignment notifications are disabled'),
                    t('Assigning a record to a user sends no email.'),
                    t('Open the Users module, click "Module Logic" and enable "Assignment Notification".')));
            } else {
                results.push(check('ok', 'Notifications', t('Assignment notifications are enabled')));
            }
            const fields = config.fields || [];
            if (!fields.length) {
                results.push(check(logic.enabled ? 'error' : 'warning', 'Notifications', t('No assignment field is chosen'),
                    t('No field change triggers a notification.'), t('Choose the assignment fields in Users › Module Logic.')));
            }
            const missing = fields.filter((value) => !fieldOptions.some((option) => option.value === value));
            if (missing.length) {
                results.push(check('warning', 'Notifications', t('Some assignment fields no longer exist'), missing.join(', '),
                    t('Save the Assignment Notification settings again in Users › Module Logic.')));
            }
            if (config.outboundAccountId && !outbound.some((account) => String(account.id) === String(config.outboundAccountId))) {
                results.push(check('error', 'Notifications', t('The "Send From" account was deleted'),
                    t('Notifications are sent with outbound account #{outboundAccountId}, which no longer exists.', { outboundAccountId: config.outboundAccountId }),
                    t('Pick another account (or the default one) in Users › Module Logic.')));
            }
        }

        // --- Users' primary addresses ---
        const users = await executeQuery('SELECT * FROM users');
        const withoutEmail = users.filter((user) => !parseEmailList(user.email).length);
        const invalidEmail = users.filter((user) => parseEmailList(user.email).some((address) => !isValidEmail(address)));
        if (withoutEmail.length) {
            results.push(check('warning', 'Users', t('{count} user(s) have no email address', { count: withoutEmail.length }),
                withoutEmail.slice(0, 20).map(personName).join(', '),
                t('Records assigned to them send no notification: add an email address to these users.')));
        }
        if (invalidEmail.length) {
            results.push(check('warning', 'Users', t('{count} user(s) have an invalid email address', { count: invalidEmail.length }),
                invalidEmail.slice(0, 20).map((user) => `${personName(user)}: ${user.email}`).join('; '),
                t('Fix the addresses on these users (the first one is their primary address).')));
        }
        if (users.length && !withoutEmail.length && !invalidEmail.length) {
            results.push(check('ok', 'Users', t('Every user has a primary email address')));
        }

        // --- Recent failures ---
        const { counts } = await emailLogService.summary(1);
        const recentErrors = counts.filter((row) => row.level === 'error').reduce((sum, row) => sum + Number(row.count), 0);
        if (recentErrors) {
            results.push(check('warning', 'Log', t('{recentErrors} email error(s) in the last {recentHours} hours', { recentErrors, recentHours: RECENT_HOURS }),
                t('See the most frequent errors and the log below.'), t('Open an entry to see its details (stage, account, server answer).')));
        }

        return results;
    }
}

module.exports = new EmailDiagnosticsService();

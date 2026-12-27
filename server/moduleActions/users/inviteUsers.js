const { executeQuery, SQL } = require('../../db');
const moduleService = require('../../services/moduleService');
const emailAccountService = require('../../services/emailAccountService');
const outboundEmailService = require('../../services/outboundEmailService');
const emailLogService = require('../../services/emailLogService');
const { parseEmailList, isValidEmail } = require('../../services/emailAddresses');
const ModuleActionError = require('../ModuleActionError');
const { t } = require('../../i18n');

/*
 * Invites people to the app by email address: a user is created for each new address, so the person
 * can sign in with Google single sign-on (Google sign-in matches registered users by email), and an
 * invitation email with the sign-in link is sent through an outbound account of Email Settings.
 * Addresses that already belong to a user get the invitation again, without creating a duplicate.
 */

const APP_NAME = 'Rapadura CRM';
const MAX_INVITES = 50;
const PLACEHOLDERS = ['email', 'invited_by', 'link', 'app'];
const defaultSubject = () => t('You\'re invited to {{app}}');
const defaultBody = () => t('Hi,\n\n{{invited_by}} invited you to {{app}}.\n\nOpen {{link}} and choose "Sign in with Google" using this email address ({{email}}). No password is needed.');

const clientUrl = () => (process.env.CLIENT_ORIGIN || 'http://localhost:3000').replace(/\/+$/, '');

const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Replaces {{placeholder}}s; the HTML version escapes the values and links the sign-in page
const render = (template, values) => {
    const pattern = new RegExp(`\\{\\{\\s*(${PLACEHOLDERS.join('|')})\\s*\\}\\}`, 'g');
    const text = String(template).replace(pattern, (match, key) => values[key]);
    const html = escapeHtml(template)
        .replace(pattern, (match, key) => (key === 'link'
            ? `<a href="${escapeHtml(values.link)}">${escapeHtml(values.link)}</a>`
            : escapeHtml(values[key])))
        .replace(/\r?\n/g, '<br>');
    return { text, html };
};

// Who sends the invitation, as named in the message
const describeInviter = async (user) => {
    if (user?.id) {
        const [row] = await executeQuery('SELECT display_name, first_name, last_name, user_name, email FROM users WHERE id = ?', [user.id]);
        const name = row && (row.display_name || [row.first_name, row.last_name].filter(Boolean).join(' ') || row.user_name);
        if (name) return name;
    }
    return user?.email || t('An administrator');
};

// The user that already has this address (as their primary email or in their email list)
const findUserByEmail = async (address) => {
    const rows = await executeQuery(
        `SELECT id FROM users WHERE email = ? OR ${SQL.inList('?', 'email')} ORDER BY id`,
        [address, address]
    );
    return rows[0] || null;
};

module.exports = {
    key: 'invite_users',
    get name() { return t('Invite Users'); },
    get description() {
        return t('Creates a user for each email address and emails them an invitation to sign in with Google. Addresses that already have a user only receive the invitation again.');
    },
    icon: 'mail',
    get submitLabel() { return t('Send Invitations'); },
    adminOnly: true,

    fields: async () => {
        const accounts = await emailAccountService.list('outbound');
        return [
            {
                key: 'emails',
                label: t('Email Addresses'),
                type: 'textarea',
                required: true,
                default: '',
                helperText: t('One or more addresses, separated by commas, spaces or new lines (up to {maxInvites}).', { maxInvites: MAX_INVITES })
            },
            {
                key: 'outboundAccountId',
                label: t('Send From'),
                type: 'select',
                options: [
                    { value: '', label: t('Default outbound account') },
                    ...accounts.map((account) => ({ value: String(account.id), label: account.isDefault ? t('{name} (default)', { name: account.name }) : `${account.name}` }))
                ],
                default: '',
                helperText: accounts.length
                    ? t('Outbound accounts are managed in Admin › Email Settings.')
                    : t('No outbound email account is configured yet. Add one in Admin › Email Settings first.')
            },
            {
                key: 'subject',
                label: t('Subject'),
                type: 'text',
                required: true,
                default: defaultSubject(),
                helperText: t('Placeholders: {placeholders}', { placeholders: PLACEHOLDERS.map((key) => `{{${key}}}`).join(', ') })
            },
            {
                key: 'body',
                label: t('Message'),
                type: 'textarea',
                required: true,
                default: defaultBody(),
                helperText: t('Placeholders: {placeholders}', { placeholders: PLACEHOLDERS.map((key) => `{{${key}}}`).join(', ') })
            }
        ];
    },

    run: async ({ input, user }) => {
        const addresses = parseEmailList(input.emails);
        if (addresses.length === 0) throw new ModuleActionError(t('Enter at least one email address.'));
        if (addresses.length > MAX_INVITES) throw new ModuleActionError(t('Invite at most {maxInvites} addresses at a time.', { maxInvites: MAX_INVITES }));
        const invalid = addresses.filter((address) => !isValidEmail(address));
        if (invalid.length) throw new ModuleActionError(t('Not valid email addresses: {invalid}.', { invalid: invalid.join(', ') }));

        // Fail before creating anyone when no outbound account can send the invitations
        let account;
        try {
            account = await emailAccountService.getForUse('outbound', input.outboundAccountId || null);
        } catch (err) {
            throw new ModuleActionError(err.message, err.status || 400);
        }

        const baseValues = { invited_by: await describeInviter(user), link: `${clientUrl()}/login`, app: APP_NAME };
        const results = [];

        for (const address of addresses) {
            let userId = null;
            let created = false;
            try {
                const existing = await findUserByEmail(address);
                if (existing) {
                    userId = existing.id;
                } else {
                    const result = await moduleService.insertModuleRecord('users', { email: address }, { user });
                    userId = result.insertId;
                    created = true;
                }
            } catch (err) {
                console.error(`Invitation of ${address}: user creation failed:`, err);
                results.push({ label: address, status: 'error', detail: t('User not created: {message}', { message: err.message }) });
                continue;
            }

            const values = { ...baseValues, email: address };
            const subject = render(input.subject, values).text;
            const { text, html } = render(input.body, values);
            try {
                await outboundEmailService.sendMail(
                    { to: address, subject, text, html },
                    account.id,
                    { source: 'invite_users', userId, invitedBy: user?.id || user?.email }
                );
                results.push({
                    label: address,
                    status: created ? 'success' : 'warning',
                    detail: created ? t('User #{userId} created and invitation sent.', { userId }) : t('Already a user (#{userId}); invitation sent again.', { userId })
                });
            } catch (err) {
                // Sending failures are already in the email log
                if (!err.emailLogged) {
                    await emailLogService.error('outbound', 'send', `Invitation to ${address} failed: ${err.message}`, {
                        details: { source: 'invite_users', userId },
                        error: err
                    });
                }
                results.push({
                    label: address,
                    status: 'error',
                    detail: created ? t('User #{userId} created, but the invitation was not sent: {message}', { userId, message: err.message }) : t('The invitation was not sent: {message}', { message: err.message })
                });
            }
        }

        const sent = results.filter((result) => result.status !== 'error').length;
        const createdCount = results.filter((result) => result.status === 'success').length;
        return {
            message: addresses.length === 1 ? (createdCount === 1 ? t('{sent} of {count} invitation sent ({createdCount} new user).', { sent, count: addresses.length, createdCount }) : t('{sent} of {count} invitation sent ({createdCount} new users).', { sent, count: addresses.length, createdCount })) : (createdCount === 1 ? t('{sent} of {count} invitations sent ({createdCount} new user).', { sent, count: addresses.length, createdCount }) : t('{sent} of {count} invitations sent ({createdCount} new users).', { sent, count: addresses.length, createdCount })),
            results
        };
    }
};

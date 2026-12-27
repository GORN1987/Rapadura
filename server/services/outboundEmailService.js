const crypto = require('crypto');
const nodemailer = require('nodemailer');
const emailAccountService = require('./emailAccountService');
const emailLogService = require('./emailLogService');
const { t } = require('../i18n');

/*
 * Sends the app's mail through an outbound email account (the default one unless another is picked):
 *  - SMTP: through nodemailer.
 *  - Exchange (Microsoft 365): through Microsoft Graph (/me/sendMail) as the mailbox an admin signed
 *    in with. The sign-in is the OAuth authorization code flow against the account's Azure app
 *    registration (delegated permissions Mail.Send, User.Read, offline_access); the refresh token
 *    is stored on the account and exchanged for access tokens when sending.
 */

const { EmailAccountError } = emailAccountService;
// `details` (Microsoft error codes, request ids...) and `cause` end up in the email log
const fail = (message, status, { details, cause } = {}) => {
    const error = new EmailAccountError(message, status);
    if (details) error.details = details;
    if (cause) error.cause = cause;
    throw error;
};

const EXCHANGE_SCOPES = ['offline_access', 'https://graph.microsoft.com/Mail.Send', 'https://graph.microsoft.com/User.Read'];
const GRAPH_URL = 'https://graph.microsoft.com/v1.0';
const STATE_TTL_MS = 10 * 60 * 1000;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const serverUrl = () => (process.env.SERVER_PUBLIC_URL || `http://localhost:${process.env.PORT || 5000}`).replace(/\/+$/, '');
const clientUrl = () => (process.env.CLIENT_ORIGIN || 'http://localhost:3000').replace(/\/+$/, '');
const authorityUrl = (tenantId) => `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0`;

// Pending Microsoft sign-ins: state → { accountId, expiresAt } (single server process)
const pendingStates = new Map();
// Access tokens per Exchange account id: { token, expiresAt, refreshToken }
const accessTokens = new Map();

// "a@x.com, b@y.com" or ['a@x.com'] → ['a@x.com', 'b@y.com']
const toAddressList = (value, label) => {
    const list = (Array.isArray(value) ? value : String(value ?? '').split(/[,;]/))
        .map((address) => String(address).trim())
        .filter(Boolean);
    const invalid = list.find((address) => !EMAIL_PATTERN.test(address));
    if (invalid) fail(t('"{invalid}" in {label} is not an email address.', { invalid, label }));
    return list;
};

const requestToken = async (account, params) => {
    const response = await fetch(`${authorityUrl(account.tenantId)}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id: account.clientId,
            client_secret: account.clientSecret || '',
            scope: EXCHANGE_SCOPES.join(' '),
            ...params
        })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        fail(t('Microsoft sign-in failed: {error_description}', { error_description: data.error_description?.split('\r\n')[0] || data.error || response.statusText }), 502, {
            details: {
                httpStatus: response.status,
                microsoftError: data.error,
                microsoftErrorCodes: data.error_codes,
                microsoftDescription: data.error_description,
                correlationId: data.correlation_id,
                traceId: data.trace_id,
                grantType: params.grant_type
            }
        });
    }
    return data;
};

const graphRequest = async (accessToken, path, options = {}) => {
    const response = await fetch(`${GRAPH_URL}${path}`, {
        ...options,
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...(options.headers || {}) }
    });
    if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        fail(t('Exchange request failed: {message}', { message: data.error?.message || response.statusText }), 502, {
            details: {
                httpStatus: response.status,
                graphPath: path.split('?')[0],
                graphError: data.error?.code,
                graphInnerError: data.error?.innerError,
                requestId: response.headers.get('request-id') || data.error?.innerError?.['request-id']
            }
        });
    }
    return response.status === 204 || response.status === 202 ? null : response.json().catch(() => null);
};

const cacheAccessToken = (accountId, tokens, refreshToken) => {
    accessTokens.set(accountId, { token: tokens.access_token, expiresAt: Date.now() + (tokens.expires_in - 60) * 1000, refreshToken });
};

class OutboundEmailService {
    // Redirect URI to register on the Azure app (Authentication → Web platform)
    getExchangeRedirectUri() {
        return `${serverUrl()}/api/email-accounts/exchange/callback`;
    }

    // Where the browser returns after the Microsoft sign-in
    getSettingsPageUrl(params = {}) {
        const query = new URLSearchParams(params).toString();
        return `${clientUrl()}/admin/settings${query ? `?${query}` : ''}`;
    }

    // Microsoft sign-in page for the Exchange account's saved app registration
    async getExchangeAuthorizeUrl(accountId) {
        const account = await emailAccountService.getForUse('outbound', accountId);
        if (account.type !== 'exchange') fail(t('"{name}" is not an Exchange account.', { name: account.name }));
        if (!account.tenantId || !account.clientId || !account.clientSecret) {
            fail(t('Save the tenant ID, client ID and client secret before signing in.'));
        }

        const now = Date.now();
        for (const [key, pending] of pendingStates) if (pending.expiresAt < now) pendingStates.delete(key);
        const state = crypto.randomBytes(24).toString('hex');
        pendingStates.set(state, { accountId: account.id, expiresAt: now + STATE_TTL_MS });

        const params = new URLSearchParams({
            client_id: account.clientId,
            response_type: 'code',
            redirect_uri: this.getExchangeRedirectUri(),
            response_mode: 'query',
            scope: EXCHANGE_SCOPES.join(' '),
            state,
            prompt: 'select_account'
        });
        return `${authorityUrl(account.tenantId)}/authorize?${params}`;
    }

    // Microsoft redirect: exchanges the code for tokens and stores the signed-in mailbox on the account
    async completeExchangeSignIn({ code, state }) {
        const pending = pendingStates.get(state);
        pendingStates.delete(state);
        let account = null;
        try {
            if (!state || !pending || pending.expiresAt < Date.now()) {
                fail(t('The sign-in expired (or the server restarted during it). Start it again from Email Settings.'));
            }
            if (!code) fail(t('Microsoft did not return an authorization code.'));

            account = await emailAccountService.getForUse('outbound', pending.accountId);
            const tokens = await requestToken(account, {
                grant_type: 'authorization_code',
                code,
                redirect_uri: this.getExchangeRedirectUri()
            });
            if (!tokens.refresh_token) fail(t('Microsoft did not return a refresh token (is offline_access granted?).'));

            const me = await graphRequest(tokens.access_token, '/me?$select=mail,userPrincipalName');
            const mailbox = me?.mail || me?.userPrincipalName || '';
            await emailAccountService.setExchangeConnection(account.id, { refreshToken: tokens.refresh_token, account: mailbox });
            cacheAccessToken(account.id, tokens, tokens.refresh_token);
            await emailLogService.info('exchange', 'sign_in', `"${account.name}" signed in as ${mailbox || 'an unknown mailbox'}.`, {
                accountId: account.id,
                details: { mailbox, scopes: tokens.scope }
            });
            return { name: account.name, mailbox };
        } catch (err) {
            await emailLogService.error('exchange', 'sign_in', err.message, {
                accountId: account?.id || pending?.accountId,
                details: { account: account && { id: account.id, name: account.name, tenantId: account.tenantId, clientId: account.clientId }, redirectUri: this.getExchangeRedirectUri() },
                error: err
            });
            err.emailLogged = true;
            throw err;
        }
    }

    async disconnectExchange(accountId) {
        const account = await emailAccountService.getForUse('outbound', accountId);
        accessTokens.delete(account.id);
        await emailAccountService.clearExchangeConnection(account.id);
        await emailLogService.info('exchange', 'disconnect', `"${account.name}" was disconnected from ${account.account || 'its Microsoft account'}.`, {
            accountId: account.id
        });
    }

    async getExchangeAccessToken(account) {
        if (!account.refreshToken) fail(t('No Microsoft account is signed in for "{name}". Sign in from Email Settings.', { name: account.name }));
        const cached = accessTokens.get(account.id);
        if (cached?.refreshToken === account.refreshToken && cached.expiresAt > Date.now()) return cached.token;

        const tokens = await requestToken(account, { grant_type: 'refresh_token', refresh_token: account.refreshToken });
        const refreshToken = tokens.refresh_token || account.refreshToken;
        if (refreshToken !== account.refreshToken) await emailAccountService.updateExchangeRefreshToken(account.id, refreshToken);
        cacheAccessToken(account.id, tokens, refreshToken);
        return tokens.access_token;
    }

    createSmtpTransport(account) {
        return nodemailer.createTransport({
            host: account.host,
            port: account.port,
            secure: account.security === 'ssl',
            requireTLS: account.security === 'starttls',
            ignoreTLS: account.security === 'none',
            auth: account.username ? { user: account.username, pass: account.password || '' } : undefined,
            tls: account.allowSelfSigned ? { rejectUnauthorized: false } : undefined,
            connectionTimeout: 15000
        });
    }

    // Sends through Microsoft Graph as the signed-in mailbox; resolves to the From address
    async sendWithExchange(account, { to, cc, bcc, subject, text, html }, track) {
        if (!account.clientSecret) {
            fail(t('The client secret of "{name}" can\'t be read (missing, or EMAIL_SECRET_KEY changed). Enter it again in Email Settings.', { name: account.name }));
        }
        track('token');
        const accessToken = await this.getExchangeAccessToken(account);

        track('send');
        const recipients = (list) => list.map((address) => ({ emailAddress: { address } }));
        const mailbox = account.account || '';
        const customFrom = account.fromAddress && account.fromAddress.toLowerCase() !== mailbox.toLowerCase();
        await graphRequest(accessToken, '/me/sendMail', {
            method: 'POST',
            body: JSON.stringify({
                message: {
                    subject,
                    body: html ? { contentType: 'HTML', content: String(html) } : { contentType: 'Text', content: String(text ?? '') },
                    toRecipients: recipients(to),
                    ccRecipients: recipients(cc),
                    bccRecipients: recipients(bcc),
                    // A different From address needs Send As rights on that mailbox
                    ...(customFrom ? { from: { emailAddress: { address: account.fromAddress, name: account.fromName || undefined } } } : {})
                },
                saveToSentItems: true
            })
        });
        return customFrom ? account.fromAddress : mailbox;
    }

    // Sends through the SMTP server; resolves to { from, info } (info: the server's answer)
    async sendWithSmtp(account, { to, cc, bcc, subject, text, html }, track) {
        if (account.username && !account.password) {
            fail(t('The SMTP password of "{name}" can\'t be read (missing, or EMAIL_SECRET_KEY changed). Enter it again in Email Settings.', { name: account.name }));
        }
        track('send');
        const from = account.fromName ? { name: account.fromName, address: account.fromAddress } : account.fromAddress;
        const transport = this.createSmtpTransport(account);
        try {
            const info = await transport.sendMail({ from, to, cc, bcc, subject, text, html });
            return {
                from: account.fromAddress,
                info: { messageId: info.messageId, response: info.response, accepted: info.accepted, rejected: info.rejected }
            };
        } catch (err) {
            return fail(t('SMTP server refused the message: {message}', { message: err.message }), 502, { cause: err });
        } finally {
            transport.close();
        }
    }

    /*
     * message: { to, cc, bcc, subject, text, html } — to/cc/bcc as an address or a list.
     * accountId: the outbound account to send with (the default one when empty).
     * meta: what the message is for, kept in the email log (e.g. { source: 'assignment_notification', ... }).
     * Resolves to { accountId, accountName, from }. Every attempt is logged (see emailLogService);
     * errors thrown here are flagged `emailLogged`.
     */
    async sendMail(message = {}, accountId = null, meta = {}) {
        let stage = 'validate';
        const track = (next) => { stage = next; };
        let account = null;
        const logDetails = () => ({
            ...meta,
            stage,
            account: account && {
                id: account.id,
                name: account.name,
                type: account.type,
                ...(account.type === 'exchange'
                    ? { mailbox: account.account, tenantId: account.tenantId, signedIn: Boolean(account.refreshToken) }
                    : { host: account.host, port: account.port, security: account.security, username: account.username })
            },
            requestedAccountId: accountId || 'default',
            to: message.to,
            cc: message.cc,
            bcc: message.bcc,
            subject: message.subject
        });

        try {
            const to = toAddressList(message.to, 'To');
            const cc = toAddressList(message.cc, 'Cc');
            const bcc = toAddressList(message.bcc, 'Bcc');
            if (!to.length) fail(t('Enter at least one recipient.'));
            const subject = String(message.subject ?? '');

            track('account');
            account = await emailAccountService.getForUse('outbound', accountId);

            const content = { to, cc, bcc, subject, text: message.text, html: message.html };
            let from;
            let info;
            if (account.type === 'exchange') {
                from = await this.sendWithExchange(account, content, track);
            } else {
                ({ from, info } = await this.sendWithSmtp(account, content, track));
            }

            await emailLogService.info('outbound', 'send', `Sent "${subject}" to ${to.join(', ')} with "${account.name}".`, {
                accountId: account.id,
                details: { ...logDetails(), from, server: info }
            });
            return { accountId: account.id, accountName: account.name, from };
        } catch (err) {
            await emailLogService.error(stage === 'token' ? 'exchange' : 'outbound', stage === 'token' ? 'token' : 'send', err.message, {
                accountId: account?.id,
                details: logDetails(),
                error: err
            });
            err.emailLogged = true;
            throw err;
        }
    }

    // Sends a short message with the account's saved settings
    sendTestEmail(accountId, to) {
        return this.sendMail({
            to,
            subject: t('Test email from Rapadura CRM'),
            text: t('This message confirms that the outbound email account works.'),
            html: `<p>${t('This message confirms that the outbound email account works.')}</p>`
        }, accountId, { source: 'test' });
    }
}

module.exports = new OutboundEmailService();

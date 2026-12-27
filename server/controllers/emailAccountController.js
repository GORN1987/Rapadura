const emailAccountService = require('../services/emailAccountService');
const outboundEmailService = require('../services/outboundEmailService');
const emailService = require('../services/emailService');
const emailLogService = require('../services/emailLogService');
const { t } = require('../i18n');

const sendError = (res, error, context) => {
    if (error instanceof emailAccountService.EmailAccountError) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(`${context}:`, error);
    return res.status(500).json({ success: false, message: `${context}.` });
};

class EmailAccountController {
    // GET /api/email-accounts — every account without secrets, plus the Exchange redirect URI (admin)
    async list(req, res) {
        try {
            const accounts = await emailAccountService.list(req.query.direction);
            return res.json({ success: true, accounts, exchangeRedirectUri: outboundEmailService.getExchangeRedirectUri() });
        } catch (error) {
            return sendError(res, error, t('Failed to load email accounts'));
        }
    }

    async get(req, res) {
        try {
            const account = await emailAccountService.get(req.params.id);
            return res.json({ success: true, account });
        } catch (error) {
            return sendError(res, error, t('Failed to load the email account'));
        }
    }

    // body: { direction, name, type, isDefault, settings: {...} }
    async create(req, res) {
        try {
            const id = await emailAccountService.create(req.body);
            return res.status(201).json({ success: true, id });
        } catch (error) {
            return sendError(res, error, t('Failed to save the email account'));
        }
    }

    // body: { name, type, isDefault, settings: {...} } — blank secrets keep the saved ones
    async update(req, res) {
        try {
            await emailAccountService.update(req.params.id, req.body);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to update the email account'));
        }
    }

    async remove(req, res) {
        try {
            await emailAccountService.remove(req.params.id);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to delete the email account'));
        }
    }

    async setDefault(req, res) {
        try {
            await emailAccountService.setDefault(req.params.id);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to set the default account'));
        }
    }

    // body: { to } — sends a test message with an outbound account
    async test(req, res) {
        try {
            const result = await outboundEmailService.sendTestEmail(req.params.id, req.body?.to);
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, t('Failed to send the test email'));
        }
    }

    // Imports unread mail from an inbound account
    async sync(req, res) {
        try {
            const account = await emailAccountService.getForUse('inbound', req.params.id);
            const count = await emailService.syncAccount(account);
            return res.json({ success: true, message: t('Successfully processed {count} emails from "{name}".', { count, name: account.name }) });
        } catch (error) {
            if (error instanceof emailAccountService.EmailAccountError) return sendError(res, error, t('Sync failed'));
            console.error('Sync failed:', error);
            return res.status(502).json({ success: false, message: t('Sync failed: {message}', { message: error.message }) });
        }
    }

    // Resolves to the Microsoft sign-in URL the browser goes to
    async exchangeAuthorize(req, res) {
        try {
            const url = await outboundEmailService.getExchangeAuthorizeUrl(req.params.id);
            return res.json({ success: true, url });
        } catch (error) {
            return sendError(res, error, t('Failed to start the Microsoft sign-in'));
        }
    }

    // GET /api/email-accounts/exchange/callback — public: Microsoft redirects the browser here; the
    // request is matched to the sign-in an admin started through `state`
    async exchangeCallback(req, res) {
        const { code, state, error, error_description: description } = req.query;
        try {
            if (error) {
                // Microsoft refused the sign-in (consent denied, wrong redirect URI, app misconfigured...)
                await emailLogService.error('exchange', 'sign_in', `Microsoft returned "${error}": ${description || 'no description'}`, {
                    details: { microsoftError: error, microsoftDescription: description, redirectUri: outboundEmailService.getExchangeRedirectUri() }
                });
                return res.redirect(outboundEmailService.getSettingsPageUrl({ exchange: 'error', message: description || error }));
            }
            const { name, mailbox } = await outboundEmailService.completeExchangeSignIn({ code, state });
            return res.redirect(outboundEmailService.getSettingsPageUrl({ exchange: 'connected', name, account: mailbox }));
        } catch (err) {
            const known = err instanceof emailAccountService.EmailAccountError;
            if (!known) console.error('Microsoft sign-in failed:', err);
            return res.redirect(outboundEmailService.getSettingsPageUrl({ exchange: 'error', message: known ? err.message : t('Microsoft sign-in failed.') }));
        }
    }

    async exchangeDisconnect(req, res) {
        try {
            await outboundEmailService.disconnectExchange(req.params.id);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to disconnect the Microsoft account'));
        }
    }
}

const controller = new EmailAccountController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(EmailAccountController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

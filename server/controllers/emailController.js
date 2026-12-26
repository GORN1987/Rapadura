const emailService = require('../services/emailService');
const emailAccountService = require('../services/emailAccountService');
const emailLogService = require('../services/emailLogService');

class EmailController {
    // Syncs with an inbound account (body.accountId, or the default one), or with credentials sent in the body
    async triggerFetch(req, res) {
        const { username, password, imapServer, accountId } = req.body || {};

        try {
            let account;
            try {
                account = username && password && imapServer
                    ? { username, password, host: imapServer }
                    : await emailAccountService.getForUse('inbound', accountId);
            } catch (error) {
                await emailLogService.error('inbound', 'sync', error.message, { details: { requestedAccountId: accountId || 'default' }, error });
                throw error;
            }

            const count = await emailService.syncAccount(account);
            return res.json({ success: true, message: `Successfully processed ${count} emails.` });
        } catch (error) {
            if (error instanceof emailAccountService.EmailAccountError) {
                return res.status(error.status).json({ success: false, message: error.message });
            }
            console.error('Operation Failed:', error);
            return res.status(500).json({ success: false, message: `Failed to process: ${error.message}` });
        }
    }

    // GET /emails/:id/body
    async getEmailBody(req, res) {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ success: false, message: 'Invalid email id.' });
        }
        try {
            const body = await emailService.getEmailBody(id);
            if (!body) return res.status(404).json({ success: false, message: 'Email not found.' });
            return res.json({ success: true, ...body });
        } catch (error) {
            console.error(`Failed to load email ${id}:`, error);
            return res.status(500).json({ success: false, message: 'Failed to load the email.' });
        }
    }

    // PUT /emails/:id/review  { reviewed: true | false }
    async setReviewed(req, res) {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({ success: false, message: 'Invalid email id.' });
        }
        try {
            const review = await emailService.setReviewed(id, req.body?.reviewed !== false, req.user?.id);
            if (!review) return res.status(404).json({ success: false, message: 'Email not found.' });
            return res.json({ success: true, ...review });
        } catch (error) {
            console.error(`Failed to update the review of email ${id}:`, error);
            return res.status(500).json({ success: false, message: 'Failed to update the email.' });
        }
    }

    async getEmails(req, res) {
        try {
            const page = parseInt(req.query.page, 10) || 1;
            const limit = parseInt(req.query.limit, 10) || 10;
            const sort = req.query.sort || 'DESC';

            const result = await emailService.getPaginatedEmails(page, limit, sort);

            return res.json({
                success: true,
                currentPage: page,
                ...result
            });
        } catch (error) {
            console.error('Failed to retrieve emails:', error);
            return res.status(500).json({ success: false, message: 'Failed to retrieve emails.' });
        }
    }
}

module.exports = new EmailController();
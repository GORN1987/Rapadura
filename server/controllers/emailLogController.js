const emailLogService = require('../services/emailLogService');
const emailDiagnosticsService = require('../services/emailDiagnosticsService');
const { t } = require('../i18n');

const sendError = (res, error, context) => {
    if (error instanceof emailLogService.EmailLogError) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(`${context}:`, error);
    return res.status(500).json({ success: false, message: `${context}.` });
};

class EmailLogController {
    // GET /api/email-logs?level=&category=&action=&accountId=&search=&from=&to=&page=&limit= (admin)
    async list(req, res) {
        try {
            const result = await emailLogService.list(req.query);
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, t('Failed to load the email log'));
        }
    }

    // GET /api/email-logs/summary?days= — counts per level / category and the most frequent errors
    async summary(req, res) {
        try {
            const summary = await emailLogService.summary(req.query.days);
            return res.json({ success: true, ...summary });
        } catch (error) {
            return sendError(res, error, t('Failed to load the email log summary'));
        }
    }

    // GET /api/email-logs/diagnostics?live=1 — checks of the email setup (live: contacts the outbound servers)
    async diagnostics(req, res) {
        try {
            const checks = await emailDiagnosticsService.run({ live: ['1', 'true'].includes(String(req.query.live)) });
            return res.json({ success: true, checks });
        } catch (error) {
            return sendError(res, error, t('Failed to run the email diagnostics'));
        }
    }

    async getSettings(req, res) {
        try {
            const settings = await emailLogService.getSettings();
            return res.json({ success: true, settings });
        } catch (error) {
            return sendError(res, error, t('Failed to load the log settings'));
        }
    }

    // body: { enabled, minLevel, retentionDays }
    async saveSettings(req, res) {
        try {
            await emailLogService.saveSettings(req.body);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to save the log settings'));
        }
    }

    async clear(req, res) {
        try {
            await emailLogService.clear();
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to clear the email log'));
        }
    }
}

const controller = new EmailLogController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(EmailLogController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

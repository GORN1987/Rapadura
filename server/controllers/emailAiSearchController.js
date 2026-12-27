const emailAiSearchService = require('../services/emailAiSearchService');
const aiSettingsService = require('../services/aiSettingsService');
const { OllamaError } = require('../services/ollamaService');
const uploadService = require('../services/uploadService');
const { t } = require('../i18n');

const sendError = (res, error, context) => {
    if (
        error instanceof emailAiSearchService.EmailAiSearchError
        || error instanceof aiSettingsService.AiSettingsError
        || error instanceof OllamaError
    ) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(`${context}:`, error);
    return res.status(500).json({ success: false, message: `${context}.` });
};

const parseId = (value) => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

class EmailAiSearchController {
    // GET /api/email-ai-search — the user's latest searches; also says whether AI search is set up
    async list(req, res) {
        try {
            const [searches, settings] = await Promise.all([
                emailAiSearchService.listSearches(req.user),
                aiSettingsService.getSettings()
            ]);
            return res.json({ success: true, searches, configured: settings.configured, model: settings.model });
        } catch (error) {
            return sendError(res, error, t('Failed to load the AI searches'));
        }
    }

    // POST /api/email-ai-search  body: { query }
    async start(req, res) {
        try {
            const search = await emailAiSearchService.startSearch(req.user, req.body?.query);
            return res.status(201).json({ success: true, search });
        } catch (error) {
            return sendError(res, error, t('Failed to start the AI search'));
        }
    }

    // GET /api/email-ai-search/:id — progress and flagged emails
    async get(req, res) {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ success: false, message: t('Invalid search id.') });
        try {
            const result = await emailAiSearchService.getSearch(id, req.user);
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, t('Failed to load the AI search'));
        }
    }

    // POST /api/email-ai-search/:id/cancel
    async cancel(req, res) {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ success: false, message: t('Invalid search id.') });
        try {
            const search = await emailAiSearchService.cancelSearch(id, req.user);
            return res.json({ success: true, search });
        } catch (error) {
            return sendError(res, error, t('Failed to cancel the AI search'));
        }
    }

    // DELETE /api/email-ai-search/:id
    async remove(req, res) {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ success: false, message: t('Invalid search id.') });
        try {
            await emailAiSearchService.deleteSearch(id, req.user);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to delete the AI search'));
        }
    }

    // PATCH /api/email-ai-search/flags/:flagId  body: { status: 'pending' | 'confirmed' | 'dismissed' }
    async setFlagStatus(req, res) {
        const id = parseId(req.params.flagId);
        if (!id) return res.status(400).json({ success: false, message: t('Invalid flag id.') });
        try {
            await emailAiSearchService.setFlagStatus(id, req.body?.status, req.user);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to update the flag'));
        }
    }

    // --- Admin: AI settings ---

    // GET /api/ai-settings
    async getSettings(req, res) {
        try {
            const settings = await aiSettingsService.getSettings();
            return res.json({ success: true, settings });
        } catch (error) {
            return sendError(res, error, t('Failed to load the AI settings'));
        }
    }

    // PUT /api/ai-settings  body: { ollamaUrl, model, maxChars }
    async saveSettings(req, res) {
        try {
            const settings = await aiSettingsService.saveSettings(req.body);
            return res.json({ success: true, settings });
        } catch (error) {
            return sendError(res, error, t('Failed to save the AI settings'));
        }
    }

    // POST /api/ai-settings/avatar  body: the image — stores it; the path goes in agentAvatar when saving
    async uploadAvatar(req, res) {
        try {
            const { path } = await uploadService.saveImage(req.body);
            return res.status(201).json({ success: true, path });
        } catch (error) {
            if (error instanceof uploadService.UploadError) return res.status(400).json({ success: false, message: error.message });
            return sendError(res, error, t('Failed to upload the avatar'));
        }
    }

    // POST /api/ai-settings/test  body: { ollamaUrl } — server version and installed models
    async test(req, res) {
        try {
            const result = await aiSettingsService.test(req.body?.ollamaUrl);
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, t('Failed to reach Ollama'));
        }
    }
}

const controller = new EmailAiSearchController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(EmailAiSearchController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

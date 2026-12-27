const documentAiSearchService = require('../services/documentAiSearchService');
const aiSettingsService = require('../services/aiSettingsService');
const { OllamaError } = require('../services/ollamaService');
const { t } = require('../i18n');

const sendError = (res, error, context) => {
    if (error instanceof documentAiSearchService.DocumentAiSearchError || error instanceof OllamaError) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(`${context}:`, error);
    return res.status(500).json({ success: false, message: `${context}.` });
};

const parseId = (value) => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

class DocumentAiSearchController {
    // GET /api/document-ai-search[?module=<table>] — the user's latest searches, the modules with documents,
    // and whether AI search is set up; with `module`, only that module's
    async list(req, res) {
        const moduleTable = typeof req.query.module === 'string' && /^[a-z0-9_]+$/i.test(req.query.module) ? req.query.module : null;
        try {
            const [searches, modules, settings] = await Promise.all([
                documentAiSearchService.listSearches(req.user, { moduleTable }),
                documentAiSearchService.listModules(req.user, moduleTable),
                aiSettingsService.getSettings()
            ]);
            return res.json({
                success: true,
                searches,
                modules,
                configured: settings.configured,
                model: settings.model,
                visionModel: settings.visionModel
            });
        } catch (error) {
            return sendError(res, error, t('Failed to load the document AI searches'));
        }
    }

    // POST /api/document-ai-search  body: { query, moduleTable? }
    async start(req, res) {
        try {
            const search = await documentAiSearchService.startSearch(req.user, {
                query: req.body?.query,
                moduleTable: req.body?.moduleTable || null
            });
            return res.status(201).json({ success: true, search });
        } catch (error) {
            return sendError(res, error, t('Failed to start the document AI search'));
        }
    }

    // GET /api/document-ai-search/:id — progress and flagged documents
    async get(req, res) {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ success: false, message: t('Invalid search id.') });
        try {
            const result = await documentAiSearchService.getSearch(id, req.user);
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, t('Failed to load the document AI search'));
        }
    }

    // POST /api/document-ai-search/:id/cancel
    async cancel(req, res) {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ success: false, message: t('Invalid search id.') });
        try {
            const search = await documentAiSearchService.cancelSearch(id, req.user);
            return res.json({ success: true, search });
        } catch (error) {
            return sendError(res, error, t('Failed to cancel the document AI search'));
        }
    }

    // DELETE /api/document-ai-search/:id
    async remove(req, res) {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ success: false, message: t('Invalid search id.') });
        try {
            await documentAiSearchService.deleteSearch(id, req.user);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to delete the document AI search'));
        }
    }

    // PATCH /api/document-ai-search/flags/:flagId  body: { status: 'pending' | 'confirmed' | 'dismissed' }
    async setFlagStatus(req, res) {
        const id = parseId(req.params.flagId);
        if (!id) return res.status(400).json({ success: false, message: t('Invalid flag id.') });
        try {
            await documentAiSearchService.setFlagStatus(id, req.body?.status, req.user);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to update the flag'));
        }
    }
}

const controller = new DocumentAiSearchController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(DocumentAiSearchController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

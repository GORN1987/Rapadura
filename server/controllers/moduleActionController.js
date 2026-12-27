const moduleActionService = require('../services/moduleActionService');
const { t } = require('../i18n');

const sendError = (res, error, context) => {
    if (error instanceof moduleActionService.ModuleActionError) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(`${context}:`, error);
    return res.status(error.status || 500).json({ success: false, message: error.status ? error.message : `${context}.` });
};

class ModuleActionController {
    // GET /api/module-actions/:tableName[?recordId=] — the module's actions (or the record's actions) the user may run
    async list(req, res) {
        try {
            const actions = await moduleActionService.listForModule(req.params.tableName, req.user, { recordId: req.query.recordId });
            return res.json({ success: true, actions });
        } catch (error) {
            return sendError(res, error, t('Failed to load module actions'));
        }
    }

    // POST /api/module-actions/:tableName/:key/preview — body: { recordId?, input } → { sections, warnings }
    async preview(req, res) {
        try {
            const result = await moduleActionService.preview(req.params.tableName, req.params.key, {
                recordId: req.body?.recordId,
                input: req.body?.input || {}
            }, req.user);
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, t('The review failed'));
        }
    }

    // POST /api/module-actions/:tableName/:key — body: { recordId?, input: { <field key>: value } }
    async run(req, res) {
        try {
            const result = await moduleActionService.run(req.params.tableName, req.params.key, {
                recordId: req.body?.recordId,
                input: req.body?.input || {}
            }, req.user);
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, t('The action failed'));
        }
    }
}

const controller = new ModuleActionController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(ModuleActionController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

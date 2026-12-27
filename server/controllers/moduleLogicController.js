const moduleLogicService = require('../services/moduleLogicService');
const { t } = require('../i18n');

const sendError = (res, error, context) => {
    if (error instanceof moduleLogicService.ModuleLogicError) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(`${context}:`, error);
    return res.status(500).json({ success: false, message: `${context}.` });
};

class ModuleLogicController {
    // GET /api/module-logic/:tableName — the module's logic with its settings form and values (admin)
    async list(req, res) {
        try {
            const logic = await moduleLogicService.listForModule(req.params.tableName);
            return res.json({ success: true, logic });
        } catch (error) {
            return sendError(res, error, t('Failed to load module logic'));
        }
    }

    // body: { enabled, config: { <setting key>: value } }
    async save(req, res) {
        try {
            await moduleLogicService.save(req.params.tableName, req.params.key, req.body);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to save module logic'));
        }
    }
}

const controller = new ModuleLogicController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(ModuleLogicController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

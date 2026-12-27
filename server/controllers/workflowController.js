const workflowService = require('../services/workflowService');
const { t } = require('../i18n');

const sendError = (res, error, context) => {
    if (error instanceof workflowService.WorkflowError) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(`${context}:`, error);
    return res.status(500).json({ success: false, message: `${context}.` });
};

class WorkflowController {
    // GET /api/workflows?module=<table> — every workflow, or the module's
    async list(req, res) {
        try {
            const workflows = await workflowService.list(req.query.module ? String(req.query.module) : null);
            return res.json({ success: true, workflows });
        } catch (error) {
            return sendError(res, error, t('Failed to load workflows'));
        }
    }

    // GET /api/workflows/meta/:tableName — fields and email accounts for the designer
    async meta(req, res) {
        try {
            const meta = await workflowService.getModuleMeta(req.params.tableName);
            return res.json({ success: true, ...meta });
        } catch (error) {
            return sendError(res, error, t('Failed to load the module fields'));
        }
    }

    async get(req, res) {
        try {
            const workflow = await workflowService.get(req.params.id);
            if (!workflow) return res.status(404).json({ success: false, message: t('Workflow not found.') });
            return res.json({ success: true, workflow });
        } catch (error) {
            return sendError(res, error, t('Failed to load the workflow'));
        }
    }

    // body: { name, module_name, description, enabled, definition: { nodes, edges } }
    async create(req, res) {
        try {
            const id = await workflowService.create(req.body);
            const workflow = await workflowService.get(id);
            return res.status(201).json({ success: true, id, problems: workflow.problems });
        } catch (error) {
            return sendError(res, error, t('Failed to save the workflow'));
        }
    }

    async update(req, res) {
        try {
            await workflowService.update(req.params.id, req.body);
            const workflow = await workflowService.get(req.params.id);
            return res.json({ success: true, problems: workflow.problems });
        } catch (error) {
            return sendError(res, error, t('Failed to save the workflow'));
        }
    }

    // GET /api/workflows/:id/queue — the workflow's steps waiting on timers
    async listQueue(req, res) {
        try {
            const items = await workflowService.listQueue(req.params.id);
            return res.json({ success: true, items });
        } catch (error) {
            return sendError(res, error, t('Failed to load the workflow queue'));
        }
    }

    async cancelQueueItem(req, res) {
        try {
            await workflowService.cancelQueueItem(req.params.itemId, req.user);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to cancel the queued item'));
        }
    }

    async runQueueItemNow(req, res) {
        try {
            await workflowService.runQueueItemNow(req.params.itemId);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to run the queued item'));
        }
    }

    // body: { module_name, recordId, config: <AI step settings> } → { prompt, answer, values, outcomes }
    async testAiStep(req, res) {
        try {
            const { module_name: moduleName, recordId, config } = req.body || {};
            const result = await workflowService.testAiStep(moduleName, recordId, config || {}, req.user);
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, t('Failed to test the AI step'));
        }
    }

    async remove(req, res) {
        try {
            await workflowService.remove(req.params.id);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to delete the workflow'));
        }
    }
}

const controller = new WorkflowController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(WorkflowController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

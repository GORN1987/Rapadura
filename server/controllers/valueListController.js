const valueListService = require('../services/valueListService');
const { t } = require('../i18n');

const sendError = (res, error, context) => {
    if (error instanceof valueListService.ValueListError) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(`${context}:`, error);
    return res.status(500).json({ success: false, message: `${context}.` });
};

class ValueListController {
    // GET /api/value-lists — every list with its item count and the fields using it (admin)
    async list(req, res) {
        try {
            const lists = await valueListService.list();
            return res.json({ success: true, lists });
        } catch (error) {
            return sendError(res, error, t('Failed to fetch lists'));
        }
    }

    // GET /api/value-lists/:id — the list with its items: [{ key, label }]
    async get(req, res) {
        try {
            const list = await valueListService.get(req.params.id);
            if (!list) return res.status(404).json({ success: false, message: t('List not found') });
            return res.json({ success: true, list });
        } catch (error) {
            return sendError(res, error, t('Failed to fetch list'));
        }
    }

    // body: { name, description, items: [{ key, label }] }
    async create(req, res) {
        try {
            const id = await valueListService.create(req.body);
            return res.status(201).json({ success: true, id });
        } catch (error) {
            return sendError(res, error, t('Failed to save list'));
        }
    }

    async update(req, res) {
        try {
            await valueListService.update(req.params.id, req.body);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to update list'));
        }
    }

    async remove(req, res) {
        try {
            await valueListService.remove(req.params.id);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to delete list'));
        }
    }
}

const controller = new ValueListController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(ValueListController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

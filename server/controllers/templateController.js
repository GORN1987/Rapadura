const templateService = require('../services/templateService');
const reportService = require('../services/reportService');
const uploadService = require('../services/uploadService');
const { t } = require('../i18n');

// Invalid input and permission problems are the caller's fault: report them with their own status
const sendError = (res, error, context) => {
    if (error instanceof templateService.TemplateError) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    if (error instanceof reportService.ReportError || error instanceof uploadService.UploadError) {
        return res.status(400).json({ success: false, message: error.message });
    }
    console.error(`${context}:`, error);
    return res.status(500).json({ success: false, message: `${context}.` });
};

class TemplateController {
    // GET /api/templates?module=<table> — template configuration list (admin)
    async list(req, res) {
        try {
            const moduleName = req.query.module ? String(req.query.module) : null;
            const templates = await templateService.list(moduleName);
            return res.json({ success: true, templates });
        } catch (error) {
            return sendError(res, error, t('Failed to fetch templates'));
        }
    }

    async get(req, res) {
        try {
            const template = await templateService.get(req.params.id);
            if (!template) return res.status(404).json({ success: false, message: t('Template not found') });
            return res.json({ success: true, template });
        } catch (error) {
            return sendError(res, error, t('Failed to fetch template'));
        }
    }

    async create(req, res) {
        try {
            const id = await templateService.create(req.body);
            return res.status(201).json({ success: true, id });
        } catch (error) {
            return sendError(res, error, t('Failed to save template'));
        }
    }

    async update(req, res) {
        try {
            await templateService.update(req.params.id, req.body);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to update template'));
        }
    }

    async remove(req, res) {
        try {
            await templateService.remove(req.params.id);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to delete template'));
        }
    }

    // POST /api/templates/images — body: the image file; returns its public path (/upload/<file>)
    async uploadImage(req, res) {
        try {
            const image = await uploadService.saveImage(req.body);
            return res.status(201).json({ success: true, ...image });
        } catch (error) {
            return sendError(res, error, t('Failed to upload image'));
        }
    }

    // GET /api/modules/:tableName/templates — templates offered on the module's records
    async listForModule(req, res) {
        try {
            const templates = await templateService.listForModule(req.params.tableName);
            return res.json({ success: true, templates });
        } catch (error) {
            return sendError(res, error, t('Failed to fetch module templates'));
        }
    }

    // GET /api/modules/:tableName/records/:id/templates/:templateId — the template filled with the record
    async render(req, res) {
        try {
            const { tableName, id, templateId } = req.params;
            const template = await templateService.render(templateId, tableName, id, req.user);
            return res.json({ success: true, template });
        } catch (error) {
            return sendError(res, error, t('Failed to render template'));
        }
    }
}

const controller = new TemplateController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(TemplateController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

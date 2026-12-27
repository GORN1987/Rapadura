const relationshipService = require('../services/relationshipService');
const teamService = require('../services/teamService');
const { hasModulePermission } = require('../middlewares/authorizeModule');
const { t } = require('../i18n');

// Validation errors thrown by the service have no MySQL error code: report them as 400s
const sendError = (res, error, context) => {
    console.error(`${context}:`, error);
    const status = error.code ? 500 : 400;
    return res.status(status).json({ success: false, message: error.message });
};

const FK_TYPES = ['one_to_one', 'one_to_many'];

class RelationshipController {
    // GET /api/relationships?module=:tableName (admin)
    async listForModule(req, res) {
        try {
            const relationships = await relationshipService.listForModule(String(req.query.module || ''));
            const moduleColumns = await relationshipService.getModuleColumns(
                relationships.flatMap((rel) => [rel.primaryTable, rel.relatedTable])
            );
            return res.json({ success: true, relationships, moduleColumns });
        } catch (error) {
            return sendError(res, error, t('Failed listing relationships'));
        }
    }

    // POST /api/relationships (admin)
    async create(req, res) {
        try {
            const { type, primaryTable, relatedTable, fieldName } = req.body || {};
            const id = await relationshipService.createRelationship({ type, primaryTable, relatedTable, fieldName });
            return res.status(201).json({ success: true, id });
        } catch (error) {
            return sendError(res, error, t('Failed creating relationship'));
        }
    }

    // PUT /api/relationships/:id (admin) — subpanel configuration
    async updateSubpanels(req, res) {
        try {
            await relationshipService.updateSubpanels(Number(req.params.id), req.body?.subpanels || {});
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed updating relationship subpanels'));
        }
    }

    // DELETE /api/relationships/:id (admin)
    async remove(req, res) {
        try {
            await relationshipService.deleteRelationship(Number(req.params.id));
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed deleting relationship'));
        }
    }

    // GET /api/modules/:tableName/relationships — subpanels shown on this module's records
    async getSubpanels(req, res) {
        try {
            const subpanels = await relationshipService.getSubpanelsForModule(req.params.tableName);
            const relatedTables = [...new Set(subpanels.map((panel) => panel.targetTable))];
            return res.json({ success: true, relatedTables, subpanels });
        } catch (error) {
            return sendError(res, error, t('Failed resolving relationships for {tableName}', { tableName: req.params.tableName }));
        }
    }

    // Resolves the subpanel and checks the caller may `action` the records on the other side
    async resolveForRequest(req, res, action) {
        const { tableName, relId, side } = req.params;
        const { rel, targetTable } = await relationshipService.resolveSubpanel(tableName, Number(relId), side);

        // FK links are stored on the target record itself, so changing them needs update rights there
        const targetAction = action === 'read' || !FK_TYPES.includes(rel.rel_type) ? 'read' : 'update';
        if (!hasModulePermission(req.user, targetTable, targetAction)) {
            res.status(403).json({
                success: false,
                message: t('Forbidden: You lack \'{targetAction}\' permission for the \'{targetTable}\' module.', { targetAction, targetTable })
            });
            return null;
        }

        // Team visibility: the open record, and the record being linked / unlinked
        const targetId = req.body?.targetId ?? req.params.targetId;
        const accessible = await teamService.canAccessRecord(tableName, Number(req.params.id), req.user)
            && (targetId === undefined || await teamService.canAccessRecord(targetTable, Number(targetId), req.user));
        if (!accessible) {
            res.status(404).json({ success: false, message: t('Record not found or not accessible to your teams.') });
            return null;
        }
        return rel;
    }

    // GET /api/modules/:tableName/record/:id/links/:relId/:side
    async getLinkedRecords(req, res) {
        try {
            const rel = await this.resolveForRequest(req, res, 'read');
            if (!rel) return undefined;
            const { columns, rows } = await relationshipService.getLinkedRecords(rel, req.params.side, req.params.id, req.user);
            return res.json({ success: true, columns, rows });
        } catch (error) {
            return sendError(res, error, t('Failed loading linked records'));
        }
    }

    // POST /api/modules/:tableName/record/:id/links/:relId/:side  { targetId }
    async link(req, res) {
        try {
            const rel = await this.resolveForRequest(req, res, 'update');
            if (!rel) return undefined;
            await relationshipService.linkRecords(rel, req.params.side, req.params.id, req.body?.targetId, req.user);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed linking records'));
        }
    }

    // DELETE /api/modules/:tableName/record/:id/links/:relId/:side/:targetId
    async unlink(req, res) {
        try {
            const rel = await this.resolveForRequest(req, res, 'update');
            if (!rel) return undefined;
            await relationshipService.unlinkRecords(rel, req.params.side, req.params.id, req.params.targetId, req.user);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed removing record link'));
        }
    }
}

const controller = new RelationshipController();
// Bind methods so they can be passed directly as Express handlers
for (const name of Object.getOwnPropertyNames(RelationshipController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

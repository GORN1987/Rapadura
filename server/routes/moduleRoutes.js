const express = require('express');
const { checkPermission, requireAdmin, hasModulePermission } = require('../middlewares/authorizeModule');
const moduleController = require('../controllers/moduleController');
const moduleCaptureController = require('../controllers/moduleCaptureController');
const relationshipController = require('../controllers/relationshipController');
const templateController = require('../controllers/templateController');
const uploadService = require('../services/uploadService');
const { t } = require('../i18n');

const router = express.Router();

const canRead = checkPermission('read');
const canCreate = checkPermission('create');
const canUpdate = checkPermission('update');
const canDelete = checkPermission('delete');

// Files are uploaded while creating or editing a record, so either permission allows it
const canCreateOrUpdate = (req, res, next) => {
    const { tableName } = req.params;
    if (hasModulePermission(req.user, tableName, 'create') || hasModulePermission(req.user, tableName, 'update')) return next();
    return res.status(403).json({ success: false, message: t('Forbidden: You can\'t add or edit records of the \'{tableName}\' module.', { tableName }) });
};

// --- Schema management (admin only) ---
router.get('/', moduleController.getModules);
router.post('/create', requireAdmin, moduleController.createDynamicTable);
router.post('/update', requireAdmin, moduleController.updateModuleSchema);

// --- Module metadata & queries ---
router.get('/:tableName/schema', canRead, moduleController.getModuleSchema);
router.get('/:tableName/relationships', canRead, relationshipController.getSubpanels);
router.post('/:tableName/search', canRead, moduleController.searchModuleContent);
router.post('/:tableName/report', canRead, moduleController.generateModuleReport);
router.get('/:tableName/list-preferences', canRead, moduleController.getListPreferences);
router.put('/:tableName/list-preferences', canRead, moduleController.saveListPreferences);

// --- Layout configuration ("layout" is an alias of "layout-config") ---
const layoutPaths = ['/:tableName/layout-config', '/:tableName/layout'];
router.get(layoutPaths, canRead, moduleController.getLayoutConfig);
router.post(layoutPaths, canUpdate, moduleController.saveLayoutConfig);

// --- Records CRUD (singular "record" is an alias of "records") ---
const recordsPaths = ['/:tableName/records', '/:tableName/record'];
const recordPaths = ['/:tableName/records/:id', '/:tableName/record/:id'];
router.get(recordsPaths, canRead, moduleController.getModuleContent);
router.post(recordsPaths, canCreate, moduleController.createModuleRecord);
router.put(recordPaths, canUpdate, moduleController.updateModuleRecord);
router.delete(recordPaths, canDelete, moduleController.deleteModuleRecord);
router.get(['/:tableName/records/:id/audit', '/:tableName/record/:id/audit'], canRead, moduleController.getRecordAudit);
// Workflow processes of the record (in progress and finished)
router.get(['/:tableName/records/:id/workflow-runs', '/:tableName/record/:id/workflow-runs'], canRead, moduleController.getRecordWorkflowRuns);

// --- Files of FILE fields: the request body is the file itself (stored in server/upload) ---
router.post(
    '/:tableName/files',
    canCreateOrUpdate,
    express.raw({ type: '*/*', limit: uploadService.MAX_FILE_BYTES }),
    moduleController.uploadFieldFile
);

// --- Filling a record from a picture or PDF: the request body is the file itself (it isn't kept) ---
router.get('/:tableName/capture', canRead, moduleCaptureController.getStatus);
router.post(
    '/:tableName/capture',
    canCreateOrUpdate,
    express.raw({ type: '*/*', limit: uploadService.MAX_FILE_BYTES }),
    moduleCaptureController.capture
);
router.post('/:tableName/capture/resolve', canCreateOrUpdate, moduleCaptureController.resolve);

// --- Record links shown in relationship subpanels ---
// The target module's permissions are checked in the controller.
const linksPath = '/:tableName/record/:id/links/:relId/:side';
router.get(linksPath, canRead, relationshipController.getLinkedRecords);
router.post(linksPath, canUpdate, relationshipController.link);
router.delete(`${linksPath}/:targetId`, canUpdate, relationshipController.unlink);

// --- Record templates (configured under /api/templates) ---
router.get('/:tableName/templates', canRead, templateController.listForModule);
router.get(['/:tableName/records/:id/templates/:templateId', '/:tableName/record/:id/templates/:templateId'], canRead, templateController.render);

// --- Catch-all module content (must stay after the sub-paths above) ---
router.get('/:tableName', canRead, moduleController.getModuleContent);

module.exports = router;

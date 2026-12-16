const express = require('express');
const workflowController = require('../controllers/workflowController');

// Workflow configuration (the Workflow Designer). Admin access is enforced at mount time; workflows
// run when records are saved through the module routes.
const router = express.Router();

router.get('/', workflowController.list);
router.post('/', workflowController.create);
router.get('/meta/:tableName', workflowController.meta);
// Runs an AI step's settings on a record without writing anything (designer "Test")
router.post('/ai-test', workflowController.testAiStep);
// Queue of the steps waiting on timers
router.delete('/queue/:itemId', workflowController.cancelQueueItem);
router.post('/queue/:itemId/run-now', workflowController.runQueueItemNow);
router.get('/:id/queue', workflowController.listQueue);
router.get('/:id', workflowController.get);
router.put('/:id', workflowController.update);
router.delete('/:id', workflowController.remove);

module.exports = router;

const express = require('express');
const workflowController = require('../controllers/workflowController');

// Workflow configuration (the Workflow Designer). Admin access is enforced at mount time; workflows
// run when records are saved through the module routes.
const router = express.Router();

router.get('/', workflowController.list);
router.post('/', workflowController.create);
router.get('/meta/:tableName', workflowController.meta);
router.get('/:id', workflowController.get);
router.put('/:id', workflowController.update);
router.delete('/:id', workflowController.remove);

module.exports = router;

const express = require('express');
const controller = require('../controllers/documentAiSearchController');

// AI search of the documents (files of FILE fields) through Ollama. Auth is applied at mount time;
// each user sees their own searches, over the records they may read.
const router = express.Router();

router.get('/', controller.list);
router.post('/', controller.start);
router.patch('/flags/:flagId', controller.setFlagStatus);
router.get('/:id', controller.get);
router.post('/:id/cancel', controller.cancel);
router.delete('/:id', controller.remove);

module.exports = router;

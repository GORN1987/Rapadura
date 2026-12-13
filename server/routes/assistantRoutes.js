const express = require('express');
const controller = require('../controllers/assistantController');

// The assistant (chat agent). Auth is applied at mount time; the agent acts with the caller's permissions.
const router = express.Router();

router.get('/', controller.info);
router.post('/chat', controller.chat);

module.exports = router;

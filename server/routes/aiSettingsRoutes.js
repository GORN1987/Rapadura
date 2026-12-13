const express = require('express');
const controller = require('../controllers/emailAiSearchController');
const uploadService = require('../services/uploadService');

// Ollama address and model of the AI features. Admin access is enforced at mount time.
const router = express.Router();

router.get('/', controller.getSettings);
router.put('/', controller.saveSettings);
router.post('/test', controller.test);
// The assistant's avatar image; the request body is the image file itself
router.post('/avatar', express.raw({ type: '*/*', limit: uploadService.MAX_IMAGE_BYTES }), controller.uploadAvatar);

module.exports = router;

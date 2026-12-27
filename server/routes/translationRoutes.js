const express = require('express');
const { verifyToken } = require('../middlewares/authMiddleware');
const { requireAdmin } = require('../middlewares/authorizeModule');
const translationController = require('../controllers/translationController');

const router = express.Router();

// Public: the login screen is translated too
router.get('/', translationController.getMessages);

// Admin only
router.put('/system-language', verifyToken, requireAdmin, translationController.setSystemLanguage);
router.get('/captions/:language', verifyToken, requireAdmin, translationController.listCaptions);
router.put('/captions/:language', verifyToken, requireAdmin, translationController.saveCaptions);

module.exports = router;

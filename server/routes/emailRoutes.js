const express = require('express');
const { verifyToken } = require('../middlewares/authMiddleware');
const emailController = require('../controllers/emailController');

// Mounted at the API root because the email endpoints don't share a prefix
// (/fetch-emails and /emails), so auth is applied per route rather than router-wide.
const router = express.Router();

router.post('/fetch-emails', verifyToken, emailController.triggerFetch);
router.get('/emails', verifyToken, emailController.getEmails);
router.get('/emails/:id/body', verifyToken, emailController.getEmailBody);
router.put('/emails/:id/review', verifyToken, emailController.setReviewed);

module.exports = router;

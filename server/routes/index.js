const express = require('express');
const { verifyToken } = require('../middlewares/authMiddleware');
const { requireAdmin } = require('../middlewares/authorizeModule');

const authRoutes = require('./authRoutes');
const translationRoutes = require('./translationRoutes');
const emailRoutes = require('./emailRoutes');
const moduleRoutes = require('./moduleRoutes');
const relationshipRoutes = require('./relationshipRoutes');
const teamRoutes = require('./teamRoutes');
const userRoutes = require('./userRoutes');
const dashboardRoutes = require('./dashboardRoutes');
const reportRoutes = require('./reportRoutes');
const templateRoutes = require('./templateRoutes');
const valueListRoutes = require('./valueListRoutes');
const emailAccountRoutes = require('./emailAccountRoutes');
const emailAccountController = require('../controllers/emailAccountController');
const moduleLogicRoutes = require('./moduleLogicRoutes');
const moduleActionRoutes = require('./moduleActionRoutes');
const emailLogRoutes = require('./emailLogRoutes');
const emailAiSearchRoutes = require('./emailAiSearchRoutes');
const documentAiSearchRoutes = require('./documentAiSearchRoutes');
const assistantRoutes = require('./assistantRoutes');
const aiSettingsRoutes = require('./aiSettingsRoutes');
const workflowRoutes = require('./workflowRoutes');

const router = express.Router();

// Public (individual routes opt into auth)
router.use('/auth', authRoutes);
router.use('/i18n', translationRoutes);
// Microsoft redirects the browser here after the Exchange sign-in (matched to the admin's request by `state`)
router.get('/email-accounts/exchange/callback', emailAccountController.exchangeCallback);

// Authenticated
router.use(emailRoutes); // /fetch-emails, /emails (auth applied per route)
router.use('/modules', verifyToken, moduleRoutes);
router.use('/teams', verifyToken, teamRoutes);
router.use('/dashboards', verifyToken, dashboardRoutes);
router.use('/reports', verifyToken, reportRoutes);
// Module actions decide per action who may run them (admins only by default)
router.use('/module-actions', verifyToken, moduleActionRoutes);
router.use('/email-ai-search', verifyToken, emailAiSearchRoutes);
router.use('/document-ai-search', verifyToken, documentAiSearchRoutes);
router.use('/assistant', verifyToken, assistantRoutes);

// Admin only
router.use('/relationships', verifyToken, requireAdmin, relationshipRoutes);
router.use('/users', verifyToken, requireAdmin, userRoutes);
router.use('/templates', verifyToken, requireAdmin, templateRoutes);
router.use('/value-lists', verifyToken, requireAdmin, valueListRoutes);
router.use('/email-accounts', verifyToken, requireAdmin, emailAccountRoutes);
router.use('/module-logic', verifyToken, requireAdmin, moduleLogicRoutes);
router.use('/workflows', verifyToken, requireAdmin, workflowRoutes);
router.use('/email-logs', verifyToken, requireAdmin, emailLogRoutes);
router.use('/ai-settings', verifyToken, requireAdmin, aiSettingsRoutes);

module.exports = router;

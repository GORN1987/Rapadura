const jwt = require('jsonwebtoken');
const translationService = require('../services/translationService');
const { t } = require('../i18n');

const JWT_SECRET = process.env.JWT_SECRET || 'your_super_secret_session_key';

const sendError = (res, error, message) => {
    if (error instanceof translationService.TranslationError) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Translations:', error);
    return res.status(500).json({ success: false, message });
};

// The texts are served to the login screen too, so a missing or expired token is not an error
const isSignedIn = (req) => {
    const token = req.headers.authorization?.split(' ')[1] || req.cookies?.auth_token;
    try {
        return Boolean(token && jwt.verify(token, JWT_SECRET));
    } catch (err) {
        return false;
    }
};

class TranslationController {
    // GET /api/i18n?language=es — { language, systemLanguage, languages, messages }; public
    async getMessages(req, res) {
        try {
            const result = await translationService.getMessages(String(req.query.language || ''), { signedIn: isSignedIn(req) });
            return res.json({ success: true, ...result });
        } catch (error) {
            return sendError(res, error, t('Failed to load the translations.'));
        }
    }

    // PUT /api/i18n/system-language { language } (admin)
    async setSystemLanguage(req, res) {
        try {
            await translationService.setSystemLanguage(req.body?.language);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to save the system language.'));
        }
    }

    // GET /api/i18n/captions/:language — every caption with its standard and custom text (admin)
    async listCaptions(req, res) {
        try {
            return res.json({ success: true, captions: await translationService.listCaptions(req.params.language) });
        } catch (error) {
            return sendError(res, error, t('Failed to load the captions.'));
        }
    }

    // PUT /api/i18n/captions/:language { captions: { key: text } } — empty text = back to standard (admin)
    async saveCaptions(req, res) {
        try {
            await translationService.saveCaptions(req.params.language, req.body?.captions);
            return res.json({ success: true });
        } catch (error) {
            return sendError(res, error, t('Failed to save the captions.'));
        }
    }
}

module.exports = new TranslationController();

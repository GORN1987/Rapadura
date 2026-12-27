const moduleCaptureService = require('../services/moduleCaptureService');
const { OllamaError } = require('../services/ollamaService');
const { t } = require('../i18n');

const sendError = (res, error, tableName) => {
    if (error instanceof moduleCaptureService.ModuleCaptureError || error instanceof OllamaError) {
        return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error(`Document capture failure on "${tableName}":`, error);
    return res.status(500).json({ success: false, message: t('The document could not be read.') });
};

// GET /api/modules/:tableName/capture — { enabled, aiReady, fileField }
const getStatus = async (req, res) => {
    try {
        return res.json({ success: true, ...(await moduleCaptureService.getStatus(req.params.tableName)) });
    } catch (error) {
        return sendError(res, error, req.params.tableName);
    }
};

// POST /api/modules/:tableName/capture — body: the picture or PDF itself; answers with what to fill
const capture = async (req, res) => {
    // Stops the model when the user gives up
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
        const result = await moduleCaptureService.capture(req.params.tableName, req.body, req.user, { signal: controller.signal });
        return res.json({ success: true, ...result });
    } catch (error) {
        if (controller.signal.aborted) return undefined;
        return sendError(res, error, req.params.tableName);
    }
};

// POST /api/modules/:tableName/capture/resolve  { field, text } — the text as a value of that field
const resolve = async (req, res) => {
    try {
        const suggestion = await moduleCaptureService.resolve(req.params.tableName, req.body?.field, req.body?.text, req.user);
        return res.json({ success: true, suggestion });
    } catch (error) {
        return sendError(res, error, req.params.tableName);
    }
};

module.exports = { getStatus, capture, resolve };

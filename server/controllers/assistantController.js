const assistantService = require('../services/assistantService');
const { OllamaError } = require('../services/ollamaService');
const { t } = require('../i18n');

const isKnownError = (error) => error instanceof assistantService.AssistantError || error instanceof OllamaError;

// The token of the request (as verifyToken reads it): the agent's tools call the API with it
const getToken = (req) => req.headers.authorization?.split(' ')[1] || req.cookies?.auth_token;

class AssistantController {
    // GET /api/assistant — whether the assistant is available, its name and avatar
    async info(req, res) {
        try {
            return res.json({ success: true, ...(await assistantService.getInfo()) });
        } catch (error) {
            console.error('Failed to load the assistant:', error);
            return res.status(500).json({ success: false, message: t('Failed to load the assistant.') });
        }
    }

    /*
     * POST /api/assistant/chat  body: { messages, message?, decision?: 'approve' | 'decline' }
     * Answers with newline-delimited JSON events while the agent works:
     *   { type: 'status', text } · { type: 'action', action } · then { type: 'result', messages, reply, pending }
     *   or { type: 'error', message }.
     * Closing the request stops the agent.
     */
    async chat(req, res) {
        res.status(200);
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders();

        const controller = new AbortController();
        res.on('close', () => { if (!res.writableEnded) controller.abort(); });
        const send = (event) => { if (!res.writableEnded) res.write(`${JSON.stringify(event)}\n`); };

        try {
            const result = await assistantService.runTurn({
                user: req.user,
                token: getToken(req),
                apiBaseUrl: `http://127.0.0.1:${req.socket.localPort}/api`,
                input: {
                    messages: req.body?.messages,
                    message: req.body?.message,
                    decision: ['approve', 'decline'].includes(req.body?.decision) ? req.body.decision : undefined
                },
                emit: send,
                signal: controller.signal
            });
            send({ type: 'result', ...result });
        } catch (error) {
            if (!controller.signal.aborted) {
                if (!isKnownError(error)) console.error('Assistant turn failure:', error);
                send({ type: 'error', message: isKnownError(error) ? error.message : t('The assistant failed. Please try again.') });
            }
        }
        res.end();
    }
}

const controller = new AssistantController();
for (const name of Object.getOwnPropertyNames(AssistantController.prototype)) {
    if (name !== 'constructor') controller[name] = controller[name].bind(controller);
}

module.exports = controller;

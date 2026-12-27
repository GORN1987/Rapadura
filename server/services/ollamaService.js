const { t } = require('../i18n');

/*
 * Minimal client of the Ollama HTTP API (https://github.com/ollama/ollama/blob/main/docs/api.md).
 * The server address and model come from the AI settings (see aiSettingsService).
 */

class OllamaError extends Error {
    constructor(message, status = 502, code = '') {
        super(message);
        this.status = status;
        // 'timeout' | 'unreachable' | '' — lets callers retry the transient failures
        this.code = code;
    }
}

const DEFAULT_TIMEOUT_MS = 10000;
// A cold model can take a while to load into memory before answering the first prompt
const CHAT_TIMEOUT_MS = 180000;
// Loading a big model from disk can take minutes on slow hardware
const LOAD_TIMEOUT_MS = 300000;
// Keeps the model in memory between emails, so it isn't reloaded mid-search
const KEEP_ALIVE = '30m';
// The verdict is a short JSON object: a cap stops a model that rambles (or pads JSON with
// whitespace forever) from running into the timeout
const MAX_ANSWER_TOKENS = 400;
// Context window of a chat turn (prompt + answer)
const DEFAULT_NUM_CTX = 8192;

const normalizeUrl = (url) => String(url || '').trim().replace(/\/+$/, '');

const request = async (baseUrl, path, { method = 'GET', body, timeoutMs = DEFAULT_TIMEOUT_MS, signal } = {}) => {
    const url = normalizeUrl(baseUrl);
    if (!/^https?:\/\/[^\s/]+/i.test(url)) {
        throw new OllamaError(t('Enter the Ollama server address, e.g. http://localhost:11434.'), 400);
    }

    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;

    let res;
    try {
        res = await fetch(`${url}${path}`, {
            method,
            headers: body ? { 'Content-Type': 'application/json' } : undefined,
            body: body ? JSON.stringify(body) : undefined,
            signal: combined
        });
    } catch (err) {
        if (signal?.aborted) throw new OllamaError(t('Cancelled.'), 499);
        if (err.name === 'TimeoutError') throw new OllamaError(t('Ollama at {url} did not answer in time.', { url }), 504, 'timeout');
        throw new OllamaError(t('Can\'t reach Ollama at {url} ({code}). Check that it is running and the address is right.', { url, code: err.cause?.code || err.message }), 502, 'unreachable');
    }

    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }

    if (!res.ok) {
        const detail = data?.error || text || res.statusText;
        throw new OllamaError(t('Ollama answered {status}: {detail}', { status: res.status, detail }), res.status === 404 ? 400 : 502);
    }
    return data;
};

// Models installed on the server: [{ name, parameterSize, family, sizeBytes }]
const listModels = async (baseUrl) => {
    const data = await request(baseUrl, '/api/tags');
    return (data?.models || []).map((m) => ({
        name: m.name,
        parameterSize: m.details?.parameter_size || '',
        family: m.details?.family || '',
        sizeBytes: m.size || 0,
        capabilities: m.capabilities || []
    }));
};

const getVersion = async (baseUrl) => (await request(baseUrl, '/api/version'))?.version || '';

/*
 * One non-streamed chat turn. `format` is a JSON schema the answer must follow; the parsed object is
 * returned. Temperature 0 so the same email and query get the same verdict. `images` (base64 PNG/JPEG,
 * for vision models) go with the prompt; pictures take room in the context, so `numCtx` can raise it.
 * `numPredict` caps the answer's length (tokens): raise it for answers holding long texts.
 */
// baseUrl|model → { at, thinks }: whether the model reasons before answering (Ollama "thinking")
const thinkingCache = new Map();
const THINKING_CACHE_MS = 5 * 60 * 1000;

const canThink = async (baseUrl, model) => {
    const key = `${baseUrl}|${model}`;
    const cached = thinkingCache.get(key);
    if (cached && Date.now() - cached.at < THINKING_CACHE_MS) return cached.thinks;
    let thinks = false;
    try {
        thinks = (await getCapabilities(baseUrl, model)).includes('thinking');
    } catch (e) { /* unknown: leave Ollama's default */ }
    thinkingCache.set(key, { at: Date.now(), thinks });
    return thinks;
};

const chatJson = async (baseUrl, {
    model, system, prompt, format, images, signal, timeoutMs = CHAT_TIMEOUT_MS, numCtx = DEFAULT_NUM_CTX, numPredict = MAX_ANSWER_TOKENS
}) => {
    // A thinking model would otherwise spend the answer budget reasoning and may never write the JSON
    const think = await canThink(baseUrl, model) ? false : undefined;
    const data = await request(baseUrl, '/api/chat', {
        method: 'POST',
        timeoutMs,
        signal,
        body: {
            model,
            stream: false,
            format,
            ...(think !== undefined && { think }),
            keep_alive: KEEP_ALIVE,
            options: { temperature: 0, num_ctx: numCtx, num_predict: numPredict },
            messages: [
                { role: 'system', content: system },
                { role: 'user', content: prompt, ...(images?.length && { images }) }
            ]
        }
    });
    const content = data?.message?.content || '';
    try {
        return JSON.parse(content);
    } catch (e) {
        // Some models wrap the JSON in prose or code fences
        const match = /\{[\s\S]*\}/.exec(content);
        if (match) {
            try { return JSON.parse(match[0]); } catch (e2) { /* fall through */ }
        }
        if (data?.done_reason === 'length') {
            throw new OllamaError(content
                ? t('The model\'s answer was cut off before it finished: {content}', { content: content.slice(0, 200) })
                : t('The model ran out of answer space before answering (it spent it reasoning).'));
        }
        if (!content.trim()) throw new OllamaError(t('The model gave an empty answer.'));
        throw new OllamaError(t('The model\'s answer was not valid JSON: {content}', { content: content.slice(0, 200) }));
    }
};

/*
 * One non-streamed chat turn with tools (function calling): resolves to the assistant message,
 * { content, tool_calls?: [{ id?, function: { name, arguments } }] }. `messages` is the whole
 * conversation (system, user, assistant and tool messages). `think: false` skips the reasoning
 * phase of thinking models, which would only make each step slower.
 */
const chatWithTools = async (baseUrl, {
    model, messages, tools, think, signal, timeoutMs = CHAT_TIMEOUT_MS, numCtx = DEFAULT_NUM_CTX, maxTokens = 1024
}) => {
    const data = await request(baseUrl, '/api/chat', {
        method: 'POST',
        timeoutMs,
        signal,
        body: {
            model,
            stream: false,
            keep_alive: KEEP_ALIVE,
            ...(think !== undefined && { think }),
            options: { temperature: 0, num_ctx: numCtx, num_predict: maxTokens },
            messages,
            tools
        }
    });
    return data?.message || { role: 'assistant', content: '' };
};

/*
 * Loads the model into memory without generating anything (a generate call with no prompt), so the
 * first emails of a search don't spend their timeout waiting for the load.
 */
const loadModel = async (baseUrl, { model, signal, numCtx = DEFAULT_NUM_CTX }) => {
    await request(baseUrl, '/api/generate', {
        method: 'POST',
        timeoutMs: LOAD_TIMEOUT_MS,
        signal,
        body: { model, keep_alive: KEEP_ALIVE, options: { num_ctx: numCtx } }
    });
};

// What the model can do, e.g. ['completion', 'vision']; empty when this Ollama doesn't report it
const getCapabilities = async (baseUrl, model) => {
    const data = await request(baseUrl, '/api/show', { method: 'POST', body: { model } });
    return Array.isArray(data?.capabilities) ? data.capabilities : [];
};

module.exports = { OllamaError, listModels, getVersion, chatJson, chatWithTools, loadModel, getCapabilities, normalizeUrl };

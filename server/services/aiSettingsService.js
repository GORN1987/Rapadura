const { executeQuery } = require('../db');
const ollamaService = require('./ollamaService');

/*
 * Admin settings of the AI features: the Ollama server, the model the email and document AI searches
 * use, and the model that reads pictures (images and scanned PDFs; empty means the main model).
 * One row (id = 1) in ai_settings.
 */

const SETTINGS_TABLE = 'ai_settings';

const DEFAULT_SETTINGS = {
    ollamaUrl: 'http://localhost:11434',
    model: '',
    visionModel: '',
    // Characters of each email body sent to the model (long bodies are cut)
    maxChars: 4000
};

class AiSettingsError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

class AiSettingsService {
    constructor() {
        this.settings = null;
        this.AiSettingsError = AiSettingsError;
    }

    async ensureTable() {
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${SETTINGS_TABLE}\` (
                id TINYINT PRIMARY KEY,
                ollama_url VARCHAR(500) NOT NULL,
                model VARCHAR(255) NULL,
                vision_model VARCHAR(255) NULL,
                max_chars INT NOT NULL DEFAULT ${DEFAULT_SETTINGS.maxChars},
                updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
    }

    // { ollamaUrl, model, visionModel, maxChars, configured }
    async getSettings() {
        if (!this.settings) {
            const rows = await executeQuery(`SELECT ollama_url, model, vision_model, max_chars FROM \`${SETTINGS_TABLE}\` WHERE id = 1`);
            this.settings = rows.length
                ? {
                    ollamaUrl: rows[0].ollama_url,
                    model: rows[0].model || '',
                    visionModel: rows[0].vision_model || '',
                    maxChars: rows[0].max_chars
                }
                : { ...DEFAULT_SETTINGS };
        }
        return { ...this.settings, configured: Boolean(this.settings.ollamaUrl && this.settings.model) };
    }

    async saveSettings({ ollamaUrl, model, visionModel, maxChars } = {}) {
        const url = ollamaService.normalizeUrl(ollamaUrl);
        if (!/^https?:\/\/[^\s/]+/i.test(url)) throw new AiSettingsError('Enter the Ollama server address, e.g. http://localhost:11434.');
        const modelName = String(model || '').trim();
        if (!modelName) throw new AiSettingsError('Choose the model to use.');
        if (modelName.length > 255) throw new AiSettingsError('The model name is too long.');
        const visionModelName = String(visionModel || '').trim();
        if (visionModelName.length > 255) throw new AiSettingsError('The vision model name is too long.');
        const chars = Number(maxChars ?? DEFAULT_SETTINGS.maxChars);
        if (!Number.isInteger(chars) || chars < 500 || chars > 50000) {
            throw new AiSettingsError('Send between 500 and 50000 characters of each email or document.');
        }

        await executeQuery(
            `INSERT INTO \`${SETTINGS_TABLE}\` (id, ollama_url, model, vision_model, max_chars) VALUES (1, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE ollama_url = VALUES(ollama_url), model = VALUES(model),
             vision_model = VALUES(vision_model), max_chars = VALUES(max_chars)`,
            [url, modelName, visionModelName || null, chars]
        );
        this.settings = null;
        return this.getSettings();
    }

    // Checks the server (given address, or the saved one): { version, models }
    async test(ollamaUrl) {
        const url = ollamaUrl || (await this.getSettings()).ollamaUrl;
        const [version, models] = await Promise.all([ollamaService.getVersion(url), ollamaService.listModels(url)]);
        return { version, models };
    }
}

module.exports = new AiSettingsService();

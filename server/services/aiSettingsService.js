const { executeQuery } = require('../db');
const ollamaService = require('./ollamaService');
const { t } = require('../i18n');

/*
 * Admin settings of the AI features: the Ollama server, the model the email and document AI searches
 * use, the model that reads pictures (images and scanned PDFs; empty means the main model), and the
 * assistant (the chat agent at the bottom right): whether it is shown, its name, avatar and model
 * (empty means the main model). One row (id = 1) in ai_settings.
 */

const SETTINGS_TABLE = 'ai_settings';

// Avatars the assistant can have besides an uploaded image (the client draws them)
const AVATAR_PRESETS = ['robot', 'sparkles', 'support', 'brain', 'face', 'pet', 'rocket', 'idea'];
// An image uploaded through uploadService.saveImage
const UPLOADED_AVATAR = /^\/upload\/[0-9a-f]{32}\.(png|jpg|gif|webp)$/;

const DEFAULT_SETTINGS = {
    ollamaUrl: 'http://localhost:11434',
    model: '',
    visionModel: '',
    // Characters of each email body sent to the model (long bodies are cut)
    maxChars: 4000,
    agentEnabled: true,
    agentName: 'Assistant',
    agentAvatar: 'preset:robot',
    agentModel: ''
};

const isValidAvatar = (value) => UPLOADED_AVATAR.test(value) || AVATAR_PRESETS.some((key) => value === `preset:${key}`);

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
                agent_enabled TINYINT(1) NOT NULL DEFAULT 1,
                agent_name VARCHAR(100) NULL,
                agent_avatar VARCHAR(255) NULL,
                agent_model VARCHAR(255) NULL,
                updated_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);
    }

    // { ollamaUrl, model, visionModel, maxChars, agentEnabled, agentName, agentAvatar, agentModel, configured }
    async getSettings() {
        if (!this.settings) {
            const rows = await executeQuery(
                `SELECT ollama_url, model, vision_model, max_chars, agent_enabled, agent_name, agent_avatar, agent_model
                 FROM \`${SETTINGS_TABLE}\` WHERE id = 1`
            );
            const row = rows[0];
            this.settings = row
                ? {
                    ollamaUrl: row.ollama_url,
                    model: row.model || '',
                    visionModel: row.vision_model || '',
                    maxChars: row.max_chars,
                    agentEnabled: row.agent_enabled === null || row.agent_enabled === undefined ? true : Boolean(Number(row.agent_enabled)),
                    agentName: row.agent_name || DEFAULT_SETTINGS.agentName,
                    agentAvatar: row.agent_avatar || DEFAULT_SETTINGS.agentAvatar,
                    agentModel: row.agent_model || ''
                }
                : { ...DEFAULT_SETTINGS };
        }
        return { ...this.settings, configured: Boolean(this.settings.ollamaUrl && this.settings.model) };
    }

    async saveSettings({
        ollamaUrl, model, visionModel, maxChars, agentEnabled = true, agentName, agentAvatar, agentModel
    } = {}) {
        const url = ollamaService.normalizeUrl(ollamaUrl);
        if (!/^https?:\/\/[^\s/]+/i.test(url)) throw new AiSettingsError(t('Enter the Ollama server address, e.g. http://localhost:11434.'));
        const modelName = String(model || '').trim();
        if (!modelName) throw new AiSettingsError(t('Choose the model to use.'));
        if (modelName.length > 255) throw new AiSettingsError(t('The model name is too long.'));
        const visionModelName = String(visionModel || '').trim();
        if (visionModelName.length > 255) throw new AiSettingsError(t('The vision model name is too long.'));
        const chars = Number(maxChars ?? DEFAULT_SETTINGS.maxChars);
        if (!Number.isInteger(chars) || chars < 500 || chars > 50000) {
            throw new AiSettingsError(t('Send between 500 and 50000 characters of each email or document.'));
        }
        const name = String(agentName || '').trim() || DEFAULT_SETTINGS.agentName;
        if (name.length > 100) throw new AiSettingsError(t('Keep the assistant\'s name under 100 characters.'));
        const avatar = String(agentAvatar || '').trim() || DEFAULT_SETTINGS.agentAvatar;
        if (!isValidAvatar(avatar)) throw new AiSettingsError(t('Choose one of the avatars, or upload an image.'));
        const agentModelName = String(agentModel || '').trim();
        if (agentModelName.length > 255) throw new AiSettingsError(t('The assistant model name is too long.'));

        await executeQuery(
            `INSERT INTO \`${SETTINGS_TABLE}\`
             (id, ollama_url, model, vision_model, max_chars, agent_enabled, agent_name, agent_avatar, agent_model)
             VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE ollama_url = VALUES(ollama_url), model = VALUES(model),
             vision_model = VALUES(vision_model), max_chars = VALUES(max_chars), agent_enabled = VALUES(agent_enabled),
             agent_name = VALUES(agent_name), agent_avatar = VALUES(agent_avatar), agent_model = VALUES(agent_model)`,
            [url, modelName, visionModelName || null, chars, agentEnabled ? 1 : 0, name, avatar, agentModelName || null]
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

const aiSettingsService = new AiSettingsService();
aiSettingsService.AVATAR_PRESETS = AVATAR_PRESETS;

module.exports = aiSettingsService;

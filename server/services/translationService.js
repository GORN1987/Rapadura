const crypto = require('crypto');
const { executeQuery } = require('../db');
const i18n = require('../i18n');

/*
 * The system language and the captions admins write per language (Admin › Languages & Captions).
 * i18n/index.js serves them from memory; they are read at startup, after each change, and every minute
 * so other instances of the server pick changes up.
 */

const SETTINGS_TABLE = 'language_settings';
const CAPTIONS_TABLE = 'caption_translations';
const MAX_CAPTION_LENGTH = 2000;
const REFRESH_MS = 60 * 1000;

const { t } = i18n;

class TranslationError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

// Keys can be whole sentences, and "Open" is not "open": they are matched by hash
const hashOf = (key) => crypto.createHash('sha256').update(key).digest('hex');

const assertLanguage = (code) => {
    if (!i18n.isLanguage(code)) throw new TranslationError(t('Unknown language.'));
    return code;
};

const placeholdersOf = (text) => new Set((String(text).match(/\{+\w+\}+/g) || []));

const parseLayout = (value) => {
    try {
        return typeof value === 'string' ? JSON.parse(value) : value;
    } catch (err) {
        return null;
    }
};

class TranslationService {
    async ensureTables() {
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${SETTINGS_TABLE}\` (
                id INT PRIMARY KEY,
                system_language VARCHAR(10) NOT NULL
            )
        `);
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${CAPTIONS_TABLE}\` (
                id INT AUTO_INCREMENT PRIMARY KEY,
                language VARCHAR(10) NOT NULL,
                key_hash CHAR(64) NOT NULL,
                caption_key TEXT NOT NULL,
                caption TEXT NOT NULL,
                UNIQUE KEY uq_caption_translation (language, key_hash)
            )
        `);
    }

    async load() {
        const settings = await executeQuery(`SELECT system_language FROM \`${SETTINGS_TABLE}\` WHERE id = 1`);
        const rows = await executeQuery(`SELECT language, caption_key, caption FROM \`${CAPTIONS_TABLE}\``);
        const captions = {};
        for (const row of rows) {
            captions[row.language] = captions[row.language] || {};
            captions[row.language][row.caption_key] = row.caption;
        }
        this.captions = captions;
        i18n.setSystemLanguage(settings[0]?.system_language);
        i18n.setCustomCaptions(captions);
    }

    startRefreshing() {
        setInterval(() => {
            this.load().catch((err) => console.error('Refreshing the captions failed:', err.message));
        }, REFRESH_MS).unref();
    }

    /*
     * What the client needs to show the app in `code` (the system language when empty). The login screen
     * asks for it before anyone is signed in: it only gets the app's own texts, not the captions of the
     * modules, fields and lists.
     */
    async getMessages(code, { signedIn = false } = {}) {
        const language = i18n.isLanguage(code) ? code : i18n.getSystemLanguage();
        const catalog = i18n.CATALOGS[language];
        const custom = this.captions?.[language] || {};
        const result = { language, systemLanguage: i18n.getSystemLanguage(), languages: i18n.LANGUAGES };

        if (!signedIn) {
            const texts = Object.fromEntries(Object.entries(custom).filter(([key]) => key in i18n.CATALOGS.es));
            return { ...result, messages: { ...catalog, ...texts } };
        }

        const modules = await executeQuery('SELECT table_name, display_name FROM registry_modules');
        const moduleCaptions = i18n.runWithLanguage(language, () => Object.fromEntries(
            modules.map((row) => [i18n.moduleKey(row.table_name), i18n.moduleLabel(row.table_name, row.display_name)])
        ));
        return { ...result, messages: { ...catalog, ...custom, ...moduleCaptions } };
    }

    async setSystemLanguage(code) {
        assertLanguage(code);
        await executeQuery(`DELETE FROM \`${SETTINGS_TABLE}\` WHERE id = 1`);
        await executeQuery(`INSERT INTO \`${SETTINGS_TABLE}\` (id, system_language) VALUES (1, ?)`, [code]);
        await this.load();
    }

    /*
     * Every caption that can be changed: [{ key, group, context, source }]. `source` is the original
     * text, `context` where it is used (the module of a field, the list of an item).
     */
    async listSources() {
        const modules = await executeQuery('SELECT table_name, display_name FROM registry_modules ORDER BY display_name');
        const names = new Map(modules.map((row) => [row.table_name, row.display_name]));
        const fields = await executeQuery('SELECT module_table_name, field_name FROM registry_module_fields ORDER BY module_table_name, id');
        const items = await executeQuery(
            `SELECT l.id, l.name, i.item_key, i.item_label FROM value_lists l
             JOIN value_list_items i ON i.list_id = l.id ORDER BY l.name, i.sort_order, i.id`
        );
        const layouts = await executeQuery('SELECT module_table_name, layout_json FROM registry_module_layouts ORDER BY module_table_name');

        const sources = [
            ...modules.map((row) => ({ key: i18n.moduleKey(row.table_name), group: 'modules', context: '', source: row.display_name })),
            ...fields.filter((row) => names.has(row.module_table_name)).map((row) => ({
                key: i18n.fieldKey(row.module_table_name, row.field_name),
                group: 'fields',
                context: names.get(row.module_table_name),
                source: i18n.humanize(row.field_name)
            })),
            ...items.map((row) => ({ key: i18n.listItemKey(row.id, row.item_key), group: 'lists', context: row.name, source: row.item_label }))
        ];

        // Tab titles are translated by their text, so a title used by several modules is one caption
        const tabs = new Map();
        for (const row of layouts) {
            const layout = parseLayout(row.layout_json);
            for (const tab of [...(layout?.tabs || []), ...(layout?.mobileTabs || [])]) {
                const title = String(tab?.title || '').trim();
                if (!title) continue;
                if (!tabs.has(title)) tabs.set(title, new Set());
                tabs.get(title).add(names.get(row.module_table_name) || row.module_table_name);
            }
        }
        tabs.forEach((owners, title) => sources.push({ key: title, group: 'tabs', context: [...owners].join(', '), source: title }));

        for (const text of Object.keys(i18n.CATALOGS.es)) {
            if (!tabs.has(text)) sources.push({ key: text, group: 'interface', context: '', source: text });
        }
        return sources;
    }

    // The captions in one language: [{ key, group, context, source, standard, custom }]
    async listCaptions(code) {
        const language = assertLanguage(code);
        const custom = this.captions?.[language] || {};
        const catalog = i18n.CATALOGS[language];
        return (await this.listSources()).map((item) => ({
            ...item,
            // What shows without a caption of its own; data is translated by its text, custom or not
            standard: (item.key !== item.source && custom[item.source]) || catalog[item.source] || item.source,
            custom: custom[item.key] ?? ''
        }));
    }

    // changes: { caption key: new caption, or empty to go back to the standard one }
    async saveCaptions(code, changes) {
        const language = assertLanguage(code);
        if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new TranslationError(t('No captions to save.'));

        const sources = new Map((await this.listSources()).map((item) => [item.key, item.source]));
        const rows = [];
        const hashes = [];
        for (const [key, value] of Object.entries(changes)) {
            if (!sources.has(key)) throw new TranslationError(t('The caption "{key}" no longer exists.', { key }));
            const text = String(value ?? '').trim();
            if (text.length > MAX_CAPTION_LENGTH) {
                throw new TranslationError(t('Captions can\'t exceed {max} characters.', { max: MAX_CAPTION_LENGTH }));
            }
            const allowed = placeholdersOf(sources.get(key));
            const unknown = [...placeholdersOf(text)].find((placeholder) => !allowed.has(placeholder));
            if (unknown) {
                throw new TranslationError(t('"{caption}" uses {unknown}, which the original text doesn\'t have.', { caption: text, unknown }));
            }
            hashes.push(hashOf(key));
            if (text) rows.push([language, hashOf(key), key, text]);
        }
        if (!hashes.length) return;

        await executeQuery(`DELETE FROM \`${CAPTIONS_TABLE}\` WHERE language = ? AND key_hash IN (?)`, [language, hashes]);
        if (rows.length) {
            await executeQuery(`INSERT INTO \`${CAPTIONS_TABLE}\` (language, key_hash, caption_key, caption) VALUES ?`, [rows]);
        }
        await this.load();
    }

    // Drops the captions of deleted data, in every language
    async deleteCaptions(matches) {
        const keys = Object.values(this.captions || {}).flatMap((captions) => Object.keys(captions)).filter(matches);
        if (!keys.length) return;
        await executeQuery(`DELETE FROM \`${CAPTIONS_TABLE}\` WHERE key_hash IN (?)`, [[...new Set(keys)].map(hashOf)]);
        await this.load();
    }

    deleteModuleCaptions(table) {
        return this.deleteCaptions((key) => key === i18n.moduleKey(table) || key.startsWith(i18n.fieldKey(table, '')));
    }

    deleteListCaptions(listId) {
        return this.deleteCaptions((key) => key.startsWith(i18n.listItemKey(listId, '')));
    }
}

const service = new TranslationService();
service.TranslationError = TranslationError;

module.exports = service;

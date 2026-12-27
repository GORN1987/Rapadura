const { executeQuery } = require('../db');
const { SYSTEM_FIELDS } = require('./systemFields');
const registry = require('../moduleLogic/registry');
const { t } = require('../i18n');

/*
 * Runs the custom module logic of server/moduleLogic (see registry.js for how logic is written) and
 * stores its settings: whether each logic is enabled and the values of its settings form, one row
 * per (owning module, logic key).
 */

const SETTINGS_TABLE = 'module_logic_settings';
const IDENTIFIER = /^[a-z0-9_]+$/i;

class ModuleLogicError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const fail = (message, status) => { throw new ModuleLogicError(message, status); };

const sameValue = (a, b) => {
    const toComparable = (value) => (value instanceof Date ? value.toISOString() : String(value ?? ''));
    return toComparable(a) === toComparable(b);
};

// A settings value as the field type expects it; select values must be one of the options
const sanitizeValue = (field, value) => {
    const optionValues = (field.options || []).map((option) => String(option.value));
    switch (field.type) {
        case 'boolean':
            return Boolean(value);
        case 'select':
            return optionValues.includes(String(value ?? '')) ? String(value ?? '') : field.default ?? '';
        case 'multiselect':
            return (Array.isArray(value) ? value : []).map(String).filter((item) => optionValues.includes(item));
        default:
            return String(value ?? '');
    }
};

class ModuleLogicService {
    constructor() {
        // Owning module → Map(logic key → { enabled, config }) as stored
        this.cache = new Map();
    }

    async ensureTable() {
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${SETTINGS_TABLE}\` (
                module_table VARCHAR(100) NOT NULL,
                logic_key VARCHAR(100) NOT NULL,
                enabled TINYINT(1) NOT NULL DEFAULT 0,
                config JSON NULL,
                date_entered ${SYSTEM_FIELDS.date_entered},
                date_modified ${SYSTEM_FIELDS.date_modified},
                PRIMARY KEY (module_table, logic_key)
            )
        `);
    }

    async getStored(moduleTable) {
        if (!this.cache.has(moduleTable)) {
            const rows = await executeQuery(
                `SELECT logic_key, enabled, config FROM \`${SETTINGS_TABLE}\` WHERE module_table = ?`,
                [moduleTable]
            );
            // MySQL returns JSON columns parsed; MariaDB stores them as text
            this.cache.set(moduleTable, new Map(rows.map((row) => [row.logic_key, {
                enabled: Boolean(row.enabled),
                config: (typeof row.config === 'string' ? JSON.parse(row.config) : row.config) || {}
            }])));
        }
        return this.cache.get(moduleTable);
    }

    // { enabled, config, fields } of a logic: its settings form with the saved values over the defaults
    async resolve(definition) {
        const fields = definition.settings ? await definition.settings() : [];
        const stored = (await this.getStored(definition.module)).get(definition.key);
        const config = {};
        for (const field of fields) {
            config[field.key] = stored && field.key in stored.config ? stored.config[field.key] : field.default;
        }
        return { enabled: stored ? stored.enabled : Boolean(definition.defaultEnabled), config, fields };
    }

    // Logic owned by a module, for its Module Logic panel
    async listForModule(moduleTable) {
        if (!IDENTIFIER.test(moduleTable || '')) fail(t('Invalid module.'));
        const result = [];
        for (const definition of registry.getModuleLogic(moduleTable)) {
            const { enabled, config, fields } = await this.resolve(definition);
            result.push({ key: definition.key, name: definition.name, description: definition.description || '', enabled, config, settings: fields });
        }
        return result;
    }

    // body: { enabled, config: { <setting key>: value } }
    async save(moduleTable, key, { enabled, config = {} } = {}) {
        const definition = registry.getLogic(moduleTable, key);
        if (!definition) fail(t('Module logic not found.'), 404);

        const fields = definition.settings ? await definition.settings() : [];
        const clean = {};
        for (const field of fields) {
            if (field.key in config) clean[field.key] = sanitizeValue(field, config[field.key]);
        }

        await executeQuery(
            `INSERT INTO \`${SETTINGS_TABLE}\` (module_table, logic_key, enabled, config) VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE enabled = VALUES(enabled), config = VALUES(config)`,
            [moduleTable, key, enabled ? 1 : 0, JSON.stringify(clean)]
        );
        this.cache.delete(moduleTable);
    }

    // Whether any logic hooks into one of `events` on records of `tableName`
    hasHandlers(tableName, events) {
        return events.some((event) => registry.getHandlers(tableName, event).length > 0);
    }

    // Enabled handlers of an event with their settings
    async getEnabledHandlers(tableName, event) {
        const handlers = [];
        for (const definition of registry.getHandlers(tableName, event)) {
            const { enabled, config } = await this.resolve(definition);
            if (enabled) handlers.push({ definition, config });
        }
        return handlers;
    }

    buildContext(context, config) {
        const { before = null, after = null } = context;
        return {
            ...context,
            before,
            after,
            config,
            changed: (field) => !sameValue(before?.[field], after?.[field])
        };
    }

    /*
     * beforeCreate / beforeUpdate: awaited; hooks may change context.data or throw to reject the save.
     * context: { tableName, recordId, data, before, user }
     */
    async runBefore(event, context) {
        for (const { definition, config } of await this.getEnabledHandlers(context.tableName, event)) {
            await definition.hooks[event](this.buildContext(context, config));
        }
    }

    /*
     * afterCreate / afterUpdate: started in the background so a slow or failing hook (e.g. sending
     * mail) never delays or fails the save. context: { tableName, recordId, before, after, user }
     */
    runAfter(event, context) {
        setImmediate(async () => {
            try {
                for (const { definition, config } of await this.getEnabledHandlers(context.tableName, event)) {
                    try {
                        await definition.hooks[event](this.buildContext(context, config));
                    } catch (err) {
                        console.error(`Module logic ${definition.module}/${definition.key} failed on ${event} of ${context.tableName} #${context.recordId}:`, err);
                    }
                }
            } catch (err) {
                console.error(`Module logic ${event} of ${context.tableName} #${context.recordId} failed:`, err);
            }
        });
    }
}

const service = new ModuleLogicService();
service.ModuleLogicError = ModuleLogicError;

module.exports = service;

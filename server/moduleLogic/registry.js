const fs = require('fs');
const path = require('path');

/*
 * Custom module logic: code that runs when records are saved, configured by admins from the page of
 * the module that owns it (Module Logic button). One file per logic, in a folder named after the
 * owning module's table:
 *
 *     server/moduleLogic/<module table>/<logic>.js
 *
 * Each file exports a definition:
 *
 *     {
 *         key: 'assignment_notification',      // unique within the module
 *         name: 'Assignment Notification',
 *         description: 'Shown in the Module Logic panel.',
 *         triggers: '*',                        // modules whose record saves run it: '*' or ['accounts', ...]
 *                                               // (default: the owning module only)
 *         defaultEnabled: false,
 *         // Settings form of the Module Logic panel (optional). Types: boolean, text, textarea,
 *         // select, multiselect; select options as [{ value, label }]
 *         settings: async () => [{ key, label, type, default, options, helperText }],
 *         hooks: {
 *             beforeCreate(ctx), beforeUpdate(ctx),  // awaited before the row is written: may change
 *                                                    // ctx.data or throw to reject the save
 *             afterCreate(ctx), afterUpdate(ctx)     // run in the background once the row is saved;
 *                                                    // errors are logged, never returned to the user
 *         }
 *     }
 *
 * Hook context (see moduleLogicService.run):
 *     { tableName, recordId, data, before, after, user, config, changed(field) }
 *  - data: submitted values (before* hooks)
 *  - before / after: the record row before and after the save (before is null on create)
 *  - config: the logic's saved settings merged with their defaults
 *  - changed(field): whether the save changed that field (after* hooks)
 *
 * Hooks only run while the logic is enabled in the panel.
 */

const LOGIC_DIR = __dirname;
const EVENTS = ['beforeCreate', 'beforeUpdate', 'afterCreate', 'afterUpdate'];
const IDENTIFIER = /^[a-z0-9_]+$/i;

const loadDefinitions = () => {
    const definitions = [];
    const moduleDirs = fs.readdirSync(LOGIC_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory());

    for (const dir of moduleDirs) {
        const moduleTable = dir.name;
        const files = fs.readdirSync(path.join(LOGIC_DIR, moduleTable)).filter((file) => file.endsWith('.js') && !file.endsWith('.test.js'));
        for (const file of files) {
            // eslint-disable-next-line global-require, import/no-dynamic-require
            const definition = require(path.join(LOGIC_DIR, moduleTable, file));
            if (!IDENTIFIER.test(definition?.key || '')) {
                throw new Error(`Module logic ${moduleTable}/${file} needs a key made of letters, digits and underscores.`);
            }
            const unknownEvents = Object.keys(definition.hooks || {}).filter((event) => !EVENTS.includes(event));
            if (unknownEvents.length) {
                throw new Error(`Module logic ${moduleTable}/${file} has unknown hooks: ${unknownEvents.join(', ')}.`);
            }
            // Copied by descriptor: names and descriptions are getters, translated each time they are read
            definitions.push(Object.defineProperties({}, {
                ...Object.getOwnPropertyDescriptors(definition),
                module: { value: moduleTable, enumerable: true }
            }));
        }
    }
    return definitions;
};

const definitions = loadDefinitions();

const triggersOn = (definition, tableName) => {
    const triggers = definition.triggers ?? [definition.module];
    return triggers === '*' || (Array.isArray(triggers) && triggers.includes(tableName));
};

module.exports = {
    EVENTS,

    // Logic owned by a module (shown on its page)
    getModuleLogic: (moduleTable) => definitions.filter((definition) => definition.module === moduleTable),

    getLogic: (moduleTable, key) => definitions.find((definition) => definition.module === moduleTable && definition.key === key) || null,

    // Logic with a hook for `event` on records of `tableName`
    getHandlers: (tableName, event) => definitions.filter((definition) => (
        typeof definition.hooks?.[event] === 'function' && triggersOn(definition, tableName)
    ))
};

const fs = require('fs');
const path = require('path');

/*
 * Module actions: special features a module offers, such as "Invite Users" on the Users module (a
 * button on its list page, next to Module Logic) or "Convert Lead" on a lead (in the record's Actions
 * menu). Unlike module logic, which runs when records are saved, an action runs when a user clicks
 * it and fills in its form. One file per action, in a folder named after the module's table:
 *
 *     server/moduleActions/<module table>/<action>.js
 *
 * Each file exports a definition:
 *
 *     {
 *         key: 'invite_users',                  // unique within the module
 *         name: 'Invite Users',                 // button label and dialog title
 *         description: 'Shown at the top of the dialog.',
 *         icon: 'mail',                         // button icon (see the client's moduleActionIcons)
 *         scope: 'module',                      // 'module' (default): list toolbar; 'record': a record's
 *                                               // Actions menu, and the context has `recordId` + `record`
 *         submitLabel: 'Send Invitations',      // dialog submit button (default: 'Run')
 *         adminOnly: true,                      // default true; false lets users with `permission` run it
 *         permission: 'create',                 // module permission needed when adminOnly is false
 *         // The dialog's form. Types: boolean, text, textarea, number, date, select, multiselect and
 *         // record (pick a record of `relatedTable`, value = its id); select options as [{ value, label }].
 *         // `required` inputs must be filled before the action runs. `showWhen: { field, equals | in }`
 *         // shows an input only while another input has that value (hidden inputs are not sent to run).
 *         // `wide: true` gives an input a whole row in multi-step forms (record and textarea always do).
 *         fields: async ({ tableName, user, recordId, record }) => [{ key, label, type, default, options, required, helperText, showWhen }],
 *         // …or a wizard: one form per step (the inputs of every step reach run/preview together)
 *         steps: [{ key, title, description, fields: async (context) => [...] }],
 *         // Optional review step shown before running: what the action would do, nothing saved yet.
 *         // Throw ModuleActionError to send the user back with a message.
 *         // Returns { sections: [{ title, subtitle?, status?: 'create'|'link'|'update'|'skip', items: [{ label, value }] }], warnings?: [string] }
 *         preview: async ({ tableName, input, user, recordId, record }) => ({ sections }),
 *         // Does the work. Throw ModuleActionError (./ModuleActionError) for problems to show the user.
 *         // Returns { message, results?: [{ label, status: 'success'|'warning'|'error', detail, record?: { tableName, id } }] }
 *         run: async ({ tableName, input, user, recordId, record }) => ({ message })
 *     }
 *
 * Shared helpers for building forms from module fields live in ./formFields.
 */

const ACTIONS_DIR = __dirname;
const IDENTIFIER = /^[a-z0-9_]+$/i;

const ModuleActionError = require('./ModuleActionError');

const loadDefinitions = () => {
    const definitions = [];
    const moduleDirs = fs.readdirSync(ACTIONS_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory());

    for (const dir of moduleDirs) {
        const moduleTable = dir.name;
        const files = fs.readdirSync(path.join(ACTIONS_DIR, moduleTable)).filter((file) => file.endsWith('.js') && !file.endsWith('.test.js'));
        for (const file of files) {
            // eslint-disable-next-line global-require, import/no-dynamic-require
            const definition = require(path.join(ACTIONS_DIR, moduleTable, file));
            if (!IDENTIFIER.test(definition?.key || '')) {
                throw new Error(`Module action ${moduleTable}/${file} needs a key made of letters, digits and underscores.`);
            }
            if (typeof definition.run !== 'function') {
                throw new Error(`Module action ${moduleTable}/${file} needs a run function.`);
            }
            if (definition.scope && !['module', 'record'].includes(definition.scope)) {
                throw new Error(`Module action ${moduleTable}/${file} has an unknown scope "${definition.scope}".`);
            }
            // Copied by descriptor: names and descriptions are getters, translated each time they are read
            definitions.push(Object.defineProperties({ adminOnly: true, scope: 'module' }, {
                ...Object.getOwnPropertyDescriptors(definition),
                module: { value: moduleTable, enumerable: true }
            }));
        }
    }
    return definitions;
};

const definitions = loadDefinitions();

module.exports = {
    ModuleActionError,

    getModuleActions: (moduleTable) => definitions.filter((definition) => definition.module === moduleTable),

    getAction: (moduleTable, key) => definitions.find((definition) => definition.module === moduleTable && definition.key === key) || null
};

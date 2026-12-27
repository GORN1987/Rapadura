const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const { humanize } = require('./index');
const { STANDARD_LAYOUTS, STANDARD_DASHLETS } = require('../services/standardLayouts');
const { SYSTEM_FIELD_NAMES } = require('../services/systemFields');
const standardCrm = require('../packages/standard-crm.json');

/*
 * Every English text the catalogs must translate, for catalogs.test.js: the texts passed to t() and
 * rich() in the client and server, and the names in the standard modules, lists and layouts.
 * Uses the parser that comes with jest, so it only works with the development packages installed.
 */

const SERVER_DIR = path.join(__dirname, '..');
const CLIENT_DIR = path.join(SERVER_DIR, '..', 'client', 'src');
const SKIPPED_DIRS = ['node_modules', 'upload', 'uploads', 'coverage'];

const listSourceFiles = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.includes(entry.name) ? [] : listSourceFiles(file);
    return entry.name.endsWith('.js') && !entry.name.endsWith('.test.js') ? [file] : [];
});

// The strings an argument can be: 'a', a constant holding it, or both sides of a condition
const possibleStrings = (argument) => {
    if (argument.isConditionalExpression()) {
        return [...possibleStrings(argument.get('consequent')), ...possibleStrings(argument.get('alternate'))];
    }
    const { confident, value } = argument.evaluate();
    return confident && typeof value === 'string' ? [value] : [];
};

const textsInCode = (file) => {
    const texts = [];
    const ast = parse(fs.readFileSync(file, 'utf8'), { sourceType: 'unambiguous', plugins: ['jsx'] });
    traverse(ast, {
        CallExpression(call) {
            if (!['t', 'rich'].includes(call.node.callee.name) || !call.node.arguments.length) return;
            texts.push(...possibleStrings(call.get('arguments.0')));
        }
    });
    return texts;
};

const tabTitles = (layout) => [...(layout?.tabs || []), ...(layout?.mobileTabs || [])].map((tab) => tab.title);

// Users and teams are created by coreSchema / systemSetup rather than by a package
const CORE_FIELDS = [
    'id', 'user_name', 'first_name', 'last_name', 'display_name', 'email', 'password', 'is_admin', 'profile_picture',
    'title', 'department', 'mobile_phone', 'address_street', 'address_city', 'address_state', 'address_postal_code', 'address_country',
    'reports_to', 'name', 'description', ...SYSTEM_FIELD_NAMES
];

const textsInData = () => [
    'User Accounts', 'Users', 'Teams', 'Main Dashboard',
    // Areas of the email diagnostics
    'Accounts', 'Connection', 'Logging', 'Server', 'Notifications', 'Log',
    ...CORE_FIELDS.map(humanize),
    ...STANDARD_DASHLETS.map((dashlet) => dashlet.title),
    ...Object.values(STANDARD_LAYOUTS).flatMap(tabTitles),
    ...standardCrm.valueLists.flatMap((list) => list.items.map((item) => item.label)),
    ...standardCrm.modules.flatMap((module) => [
        module.displayName,
        ...module.fields.map((field) => humanize(field.name)),
        ...tabTitles(module.layout)
    ]),
    ...standardCrm.relationships.filter((relationship) => relationship.fieldName)
        .map((relationship) => humanize(relationship.fieldName))
];

const getSourceTexts = () => {
    const files = [...listSourceFiles(SERVER_DIR), ...(fs.existsSync(CLIENT_DIR) ? listSourceFiles(CLIENT_DIR) : [])];
    const texts = [...textsInData(), ...files.flatMap(textsInCode)];
    return [...new Set(texts.map((text) => text.trim()).filter(Boolean))];
};

module.exports = { getSourceTexts };

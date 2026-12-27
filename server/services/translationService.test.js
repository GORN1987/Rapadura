jest.mock('../db', () => ({ executeQuery: jest.fn() }));

const { executeQuery } = require('../db');
const i18n = require('../i18n');
const translationService = require('./translationService');

const LAYOUT = JSON.stringify({ tabs: [{ title: 'Overview' }, { title: 'Pricing rules' }] });

let settings;
let captions;

beforeEach(async () => {
    settings = [];
    captions = [];
    executeQuery.mockReset();
    executeQuery.mockImplementation(async (sql, params) => {
        if (/^SELECT system_language/.test(sql)) return settings;
        if (/^SELECT language, caption_key/.test(sql)) return captions;
        if (/FROM registry_modules/.test(sql)) return [{ table_name: 'leads', display_name: 'Leads' }];
        if (/FROM registry_module_fields/.test(sql)) return [{ module_table_name: 'leads', field_name: 'lead_source' }];
        if (/FROM value_lists/.test(sql)) return [{ id: 3, name: 'Source', item_key: 'web', item_label: 'Web Site' }];
        if (/FROM registry_module_layouts/.test(sql)) return [{ module_table_name: 'leads', layout_json: LAYOUT }];
        if (/^INSERT INTO `caption_translations`/.test(sql)) {
            captions.push(...params[0].map(([language, , key, caption]) => ({ language, caption_key: key, caption })));
        }
        return [];
    });
    await translationService.load();
});

const find = async (language, key) => (await translationService.listCaptions(language)).find((caption) => caption.key === key);

test('lists the captions of modules, fields, lists, tabs and screens', async () => {
    expect(await find('es', 'field:leads.lead_source')).toEqual({
        key: 'field:leads.lead_source', group: 'fields', context: 'Leads', source: 'Lead Source', standard: 'Origen del cliente potencial', custom: ''
    });
    expect(await find('pt', 'list:3.web')).toMatchObject({ group: 'lists', context: 'Source', standard: 'Site' });
    expect(await find('es', 'Pricing rules')).toMatchObject({ group: 'tabs', context: 'Leads', standard: 'Pricing rules' });
    expect(await find('en', 'Save Changes')).toMatchObject({ group: 'interface', standard: 'Save Changes' });
});

test('saved captions are served in their language only', async () => {
    await translationService.saveCaptions('es', { 'field:leads.lead_source': ' Fuente ' });
    expect(await find('es', 'field:leads.lead_source')).toMatchObject({ custom: 'Fuente' });
    expect(i18n.runWithLanguage('es', () => i18n.fieldLabel('leads', 'lead_source'))).toBe('Fuente');
    expect(i18n.runWithLanguage('pt', () => i18n.fieldLabel('leads', 'lead_source'))).toBe('Origem do lead');
});

test('rejects unknown captions, languages and placeholders', async () => {
    await expect(translationService.saveCaptions('es', { 'field:leads.gone': 'x' })).rejects.toThrow('no longer exists');
    await expect(translationService.saveCaptions('xx', {})).rejects.toThrow('Unknown language.');
    await expect(translationService.saveCaptions('es', { 'Lead #{id}': 'Lead {number}' })).rejects.toThrow('{number}');
    await expect(translationService.setSystemLanguage('fr')).rejects.toThrow('Unknown language.');
    expect(captions).toEqual([]);
});

test('visitors who are not signed in only get the texts of the app', async () => {
    await translationService.saveCaptions('es', { 'field:leads.lead_source': 'Fuente', Save: 'Grabar' });
    const visitor = (await translationService.getMessages('es')).messages;
    expect(visitor.Save).toBe('Grabar');
    expect(Object.keys(visitor).filter((key) => /^(module|field|list):/.test(key))).toEqual([]);

    const user = (await translationService.getMessages('es', { signedIn: true })).messages;
    expect(user['field:leads.lead_source']).toBe('Fuente');
    expect(user['module:leads']).toBe('Clientes potenciales');
});

test('an empty choice follows the system language', async () => {
    settings = [{ system_language: 'pt' }];
    await translationService.load();
    expect(await translationService.getMessages('')).toMatchObject({ language: 'pt', systemLanguage: 'pt' });
    expect(await translationService.getMessages('es')).toMatchObject({ language: 'es', systemLanguage: 'pt' });
    i18n.setSystemLanguage('en');
});

const i18n = require('./index');

const { t, runWithLanguage, moduleLabel, fieldLabel, listItemLabel } = i18n;

afterEach(() => {
    i18n.setSystemLanguage('en');
    i18n.setCustomCaptions({});
});

test('uses the system language outside of a request', () => {
    expect(t('Save')).toBe('Save');
    i18n.setSystemLanguage('es');
    expect(t('Save')).toBe('Guardar');
});

test('the language of the request wins over the system language', async () => {
    i18n.setSystemLanguage('es');
    const next = (code) => new Promise((resolve) => {
        i18n.languageMiddleware({ headers: code ? { 'x-language': code } : {} }, {}, () => setImmediate(() => resolve(t('Save'))));
    });
    expect(await Promise.all([next('pt'), next('en'), next(), next('xx')])).toEqual(['Salvar', 'Save', 'Guardar', 'Guardar']);
});

test('replaces parameters and leaves {{placeholders}} and unknown texts alone', () => {
    runWithLanguage('es', () => {
        expect(t('Lead #{id}', { id: 7 })).toBe('Cliente potencial #7');
        expect(t('Costs $& {amount} {{amount2}} {other}', { amount: '$1' })).toBe('Costs $& $1 {{amount2}} {other}');
        expect(t(' (default) ')).toBe(' (predeterminada) ');
        expect(t('constructor')).toBe('constructor');
        expect(t(undefined)).toBe('');
    });
});

test('captions win over the catalog, per language and per field', () => {
    i18n.setCustomCaptions({
        es: { Status: 'Situación', 'field:leads.status': 'Etapa', 'module:leads': 'Interesados', 'list:3.new': 'Reciente' },
        en: { 'field:leads.status': 'Lead Status' }
    });
    runWithLanguage('es', () => {
        expect(fieldLabel('leads', 'status')).toBe('Etapa');
        expect(fieldLabel('cases', 'status')).toBe('Situación');
        expect(moduleLabel('leads', 'Leads')).toBe('Interesados');
        expect(listItemLabel(3, 'new', 'New')).toBe('Reciente');
        expect(listItemLabel(4, 'new', 'New')).toBe('Nuevo');
    });
    runWithLanguage('en', () => expect(fieldLabel('leads', 'status')).toBe('Lead Status'));
    runWithLanguage('pt', () => expect(fieldLabel('leads', 'status')).toBe('Status'));
});

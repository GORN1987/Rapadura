const { AsyncLocalStorage } = require('async_hooks');

/*
 * Translations. The English text is the key: t('Record not found.') gives that text in the current
 * language, taken from
 *  1. the captions an admin wrote (Admin › Languages & Captions, see services/translationService)
 *  2. the catalog that ships with the app (locales/<language>.json)
 *  3. the English text itself
 *
 * Captions of the app's own data have a key too, so one field can be renamed without touching every
 * field of that name: "module:accounts", "field:accounts.status", "list:<list id>.<item key>". Without
 * a caption of their own they are translated by their text.
 *
 * The current language is the one of the request being served (X-Language header, sent by the client);
 * outside of a request, or without the header, it is the system language.
 */

const DEFAULT_LANGUAGE = 'en';

const LANGUAGES = [
    { code: 'en', name: 'English' },
    { code: 'es', name: 'Español' },
    { code: 'pt', name: 'Português' }
];

const CATALOGS = {
    en: {},
    es: require('./locales/es.json'),
    pt: require('./locales/pt.json')
};

const requestLanguage = new AsyncLocalStorage();
let systemLanguage = DEFAULT_LANGUAGE;
// language -> { caption key: caption }
let customCaptions = {};

const isLanguage = (code) => LANGUAGES.some((language) => language.code === code);

const getSystemLanguage = () => systemLanguage;
const setSystemLanguage = (code) => { systemLanguage = isLanguage(code) ? code : DEFAULT_LANGUAGE; };
const setCustomCaptions = (captions) => { customCaptions = captions; };

// Language the client asked for, or null
const getRequestLanguage = () => requestLanguage.getStore() || null;
const getLanguage = () => getRequestLanguage() || systemLanguage;

// Runs `fn` with `code` as the current language (the system language when it isn't one of the app's)
const runWithLanguage = (code, fn) => requestLanguage.run(isLanguage(code) ? code : systemLanguage, fn);

const languageMiddleware = (req, res, next) => {
    const code = String(req.headers['x-language'] || '');
    return isLanguage(code) ? requestLanguage.run(code, next) : next();
};

const own = (object, key) => (object && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined);

// Spaces around a text belong to the layout, not to the caption
const translate = (value) => {
    const text = String(value ?? '');
    const key = text.trim();
    const language = getLanguage();
    const translation = own(customCaptions[language], key) ?? own(CATALOGS[language], key);
    return translation === undefined || !key ? text : text.replace(key, () => translation);
};

// Replaces {name} with params.name; anything else in braces, e.g. {{placeholders}}, stays
const interpolate = (text, params) => (params
    ? text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name] ?? '') : match))
    : text);

const t = (text, params) => interpolate(translate(text), params);

// Caption of a piece of the app's data: its own caption, otherwise the translation of its text
const caption = (key, text) => own(customCaptions[getLanguage()], key) ?? t(text);

const humanize = (name) => {
    const text = String(name ?? '').replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
    return text === 'Id' ? 'ID' : text;
};

const moduleKey = (table) => `module:${table}`;
const fieldKey = (table, field) => `field:${table}.${field}`;
const listItemKey = (listId, itemKey) => `list:${listId}.${itemKey}`;

const moduleLabel = (table, displayName) => caption(moduleKey(table), displayName || humanize(table));
const fieldLabel = (table, field) => caption(fieldKey(table, field), humanize(field));
const listItemLabel = (listId, itemKey, label) => caption(listItemKey(listId, itemKey), label);

module.exports = {
    CATALOGS,
    DEFAULT_LANGUAGE,
    LANGUAGES,
    isLanguage,
    getLanguage,
    getRequestLanguage,
    getSystemLanguage,
    setSystemLanguage,
    setCustomCaptions,
    runWithLanguage,
    languageMiddleware,
    interpolate,
    humanize,
    moduleKey,
    fieldKey,
    listItemKey,
    moduleLabel,
    fieldLabel,
    listItemLabel,
    t
};

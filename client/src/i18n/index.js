import React from 'react';

/*
 * Translations. The English text is the key: t('Record not found.') gives that text in the current
 * language, or the English text when it has no translation. {name} in a text is replaced by params.name.
 *
 * The texts come from the server (GET /api/i18n): the catalogs in server/i18n/locales plus the captions
 * admins changed. LanguageProvider loads them and shows the app again when the language changes, so
 * constants outside of components need a getter to be translated: { get label() { return t('Name'); } }.
 * A new text needs a translation in every catalog (server/i18n/catalogs.test.js checks it).
 */

const DEFAULT_LANGUAGE = 'en';
// Formats of dates and numbers; English follows the browser, as people use it all over the world
const LOCALES = { es: 'es', pt: 'pt-BR' };

let currentLanguage = DEFAULT_LANGUAGE;
let messages = {};

export const setMessages = (language, nextMessages) => {
    currentLanguage = language || DEFAULT_LANGUAGE;
    messages = nextMessages || {};
};

export const getLanguage = () => currentLanguage;
export const getLocale = () => LOCALES[currentLanguage];

const own = (key) => (Object.prototype.hasOwnProperty.call(messages, key) ? messages[key] : undefined);

// Spaces around a text belong to the layout, not to the caption
const translate = (value) => {
    const text = String(value ?? '');
    const key = text.trim();
    const translation = key ? own(key) : undefined;
    return translation === undefined ? text : text.replace(key, () => translation);
};

export const t = (text, params) => {
    const translation = translate(text);
    return params
        ? translation.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name] ?? '') : match))
        : translation;
};

// Like t, for texts with elements in them: rich('Open {name}', { name: <strong>…</strong> })
export const rich = (text, params = {}) => translate(text).split(/(\{\w+\})/).map((part, index) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    // eslint-disable-next-line react/no-array-index-key
    return <React.Fragment key={index}>{name && name in params ? params[name] : part}</React.Fragment>;
});

const humanize = (name) => {
    const text = String(name ?? '').replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
    return text === 'Id' ? 'ID' : text;
};

// Captions of the app's data have their own key and are otherwise translated by their text
export const moduleLabel = (table) => own(`module:${table}`) ?? t(humanize(table));
export const fieldLabel = (table, field) => own(`field:${table}.${field}`) ?? t(humanize(field));

export const formatDateTimeLong = (value) => (value ? new Date(value).toLocaleString(getLocale()) : '');

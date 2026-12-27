/*
 * The AI Operation step of workflows, without database or network access (tested on its own).
 *
 * The step sends a prompt (a template with {{placeholders}}) to the AI provider and writes the
 * answer into target fields of the record. Each target ({ field, instructions, default }) is
 * described to the model by its type, the answer must follow a JSON schema built from the targets,
 * and every value is then checked and converted to what its field stores. A value the model didn't
 * give or gave wrong is replaced by the target's default (when it has one), otherwise the field is
 * left as it is.
 */

const { parseEmailList, isValidEmail } = require('./emailAddresses');
const { t } = require('../i18n');

// Field types an AI step can fill
const OUTPUT_TYPES = ['VARCHAR(255)', 'TEXT', 'INT', 'DECIMAL(10,2)', 'BOOLEAN', 'DATETIME', 'EMAIL', 'URL', 'LIST'];
const MAX_VARCHAR = 255;
const MAX_TEXT = 60000;
const MAX_DECIMAL = 99999999.99;
// Enough room for a few long text fields; short answers stop well before
const BASE_ANSWER_TOKENS = 300;
const TOKENS_PER_TEXT_FIELD = 1200;

const SYSTEM_PROMPT = [
    'You fill fields of a business record (CRM) from the request and the data you are given.',
    'Answer with a JSON object holding one property per field to fill, and nothing else.',
    'Follow the format of each field exactly. When the data does not let you give a value you are confident in, answer null for that field: never invent facts.'
].join(' ');

const isBlank = (value) => value === null || value === undefined || String(value).trim() === '';

const pad = (num) => String(num).padStart(2, '0');

const describeType = (field) => {
    switch (field.type) {
        case 'TEXT': return 'text (may span several paragraphs)';
        case 'INT': return 'a whole number';
        case 'DECIMAL(10,2)': return 'a number (up to 2 decimals)';
        case 'BOOLEAN': return 'true or false';
        case 'DATETIME': return 'a date and time as "YYYY-MM-DD HH:MM" (24h), or a date as "YYYY-MM-DD"';
        case 'EMAIL': return 'an email address (several separated by commas)';
        case 'URL': return 'a web address starting with http:// or https://';
        case 'LIST': return `exactly one of these keys: ${(field.options || []).map((option) => `"${option.key}" (${option.label})`).join(', ')}`;
        default: return `a short text (at most ${MAX_VARCHAR} characters)`;
    }
};

const schemaOf = (field) => {
    switch (field.type) {
        case 'INT': return { type: ['integer', 'null'] };
        case 'DECIMAL(10,2)': return { type: ['number', 'null'] };
        case 'BOOLEAN': return { type: ['boolean', 'null'] };
        case 'LIST': return { type: ['string', 'null'], enum: [...(field.options || []).map((option) => option.key), null] };
        default: return { type: ['string', 'null'] };
    }
};

// Targets whose field exists and can be filled; `fields` as the designer meta lists them
const usableTargets = (targets, fields) => {
    const byName = new Map(fields.map((field) => [field.name.toLowerCase(), field]));
    return (targets || [])
        .map((target) => ({ ...target, fieldInfo: byName.get(String(target.field || '').toLowerCase()) }))
        .filter((target) => target.fieldInfo && OUTPUT_TYPES.includes(target.fieldInfo.type));
};

// The JSON schema the answer must follow
const buildSchema = (targets) => ({
    type: 'object',
    properties: Object.fromEntries(targets.map((target) => [target.fieldInfo.name, schemaOf(target.fieldInfo)])),
    required: targets.map((target) => target.fieldInfo.name)
});

// The user prompt: the rendered template, then the fields to fill with their format
const buildPrompt = (renderedPrompt, targets) => [
    String(renderedPrompt || '').trim(),
    '',
    'Fill these fields:',
    ...targets.map((target) => {
        const instructions = String(target.instructions || '').trim();
        return `- "${target.fieldInfo.name}": ${describeType(target.fieldInfo)}.${instructions ? ` ${instructions}` : ''}`;
    })
].join('\n');

const answerTokens = (targets) => BASE_ANSWER_TOKENS
    + targets.filter((target) => target.fieldInfo.type === 'TEXT').length * TOKENS_PER_TEXT_FIELD
    + targets.length * 60;

const toNumber = (value) => {
    if (typeof value === 'number') return value;
    const text = String(value).trim().replace(/[\s$€£]/g, '');
    // "1.234,56" (decimal comma) and "1,234.56" (thousands separators)
    const normalized = /,\d{1,2}$/.test(text) && !/\.\d{1,2}$/.test(text) ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
    return normalized === '' ? NaN : Number(normalized);
};

/*
 * A value from the model as its field stores it: { ok: true, value } or { ok: false, reason }.
 */
const coerceValue = (value, field) => {
    if (isBlank(value)) return { ok: false, reason: t('no value') };
    const text = String(value).trim();

    switch (field.type) {
        case 'INT': {
            const number = toNumber(value);
            if (!Number.isFinite(number)) return { ok: false, reason: t('"{text}" is not a number', { text }) };
            const rounded = Math.round(number);
            if (Math.abs(rounded) > 2147483647) return { ok: false, reason: t('{text} is too large', { text }) };
            return { ok: true, value: rounded };
        }
        case 'DECIMAL(10,2)': {
            const number = toNumber(value);
            if (!Number.isFinite(number)) return { ok: false, reason: t('"{text}" is not a number', { text }) };
            if (Math.abs(number) > MAX_DECIMAL) return { ok: false, reason: t('{text} is too large', { text }) };
            return { ok: true, value: Math.round(number * 100) / 100 };
        }
        case 'BOOLEAN': {
            if (value === true || value === 1) return { ok: true, value: 1 };
            if (value === false || value === 0) return { ok: true, value: 0 };
            const lower = text.toLowerCase();
            if (['true', 'yes', 'y', '1', 'sim'].includes(lower)) return { ok: true, value: 1 };
            if (['false', 'no', 'n', '0', 'não', 'nao'].includes(lower)) return { ok: true, value: 0 };
            return { ok: false, reason: t('"{text}" is not true or false', { text }) };
        }
        case 'DATETIME': {
            const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(text);
            const date = match
                ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] || 0), Number(match[5] || 0), Number(match[6] || 0))
                : new Date(text);
            if (Number.isNaN(date.getTime()) || (match && date.getMonth() !== Number(match[2]) - 1)) {
                return { ok: false, reason: t('"{text}" is not a date', { text }) };
            }
            return { ok: true, value: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` };
        }
        case 'EMAIL': {
            const addresses = parseEmailList(text.replace(/[<>"]/g, ' ')).filter(isValidEmail);
            if (!addresses.length) return { ok: false, reason: t('"{text}" holds no email address', { text }) };
            const joined = addresses.join(', ');
            return joined.length > MAX_VARCHAR ? { ok: false, reason: t('too many addresses') } : { ok: true, value: joined };
        }
        case 'URL': {
            const url = /^www\./i.test(text) ? `https://${text}` : text;
            if (!/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(url) || url.length > MAX_VARCHAR) return { ok: false, reason: t('"{text}" is not a web address', { text }) };
            return { ok: true, value: url };
        }
        case 'LIST': {
            const options = field.options || [];
            const lower = text.toLowerCase();
            const option = options.find((item) => String(item.key) === text)
                || options.find((item) => String(item.key).toLowerCase() === lower || String(item.label).toLowerCase() === lower);
            return option ? { ok: true, value: option.key } : { ok: false, reason: t('"{text}" is not an item of the list', { text }) };
        }
        case 'TEXT':
            return { ok: true, value: text.slice(0, MAX_TEXT) };
        default:
            return { ok: true, value: text.replace(/\s+/g, ' ').slice(0, MAX_VARCHAR) };
    }
};

/*
 * The values to write from the model's answer (null when there is none, e.g. the AI failed).
 * renderDefault(text) fills the placeholders of a default. Resolves to
 * { values: { field: value }, outcomes: [{ field, source: 'ai' | 'default' | 'unchanged', reason? }] }.
 */
const resolveOutputs = (answer, targets, renderDefault = (text) => text) => {
    const values = {};
    const outcomes = [];
    for (const target of targets) {
        const name = target.fieldInfo.name;
        const key = answer && Object.keys(answer).find((property) => property.toLowerCase() === name.toLowerCase());
        const result = answer ? coerceValue(key === undefined ? null : answer[key], target.fieldInfo) : { ok: false, reason: t('the AI gave no answer') };
        if (result.ok) {
            values[name] = result.value;
            outcomes.push({ field: name, source: 'ai' });
        } else if (!isBlank(target.default)) {
            values[name] = renderDefault(String(target.default));
            outcomes.push({ field: name, source: 'default', reason: result.reason });
        } else {
            outcomes.push({ field: name, source: 'unchanged', reason: result.reason });
        }
    }
    return { values, outcomes };
};

module.exports = {
    OUTPUT_TYPES,
    SYSTEM_PROMPT,
    usableTargets,
    buildSchema,
    buildPrompt,
    answerTokens,
    coerceValue,
    resolveOutputs
};

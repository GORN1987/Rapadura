const { executeQuery } = require('../db');
const valueListService = require('../services/valueListService');
const ModuleActionError = require('./ModuleActionError');
const { fieldLabel, humanize, listItemLabel, t } = require('../i18n');

/*
 * Helpers for module actions whose forms edit the fields of a module (e.g. Convert Lead filling in
 * the new account): inputs are built from the module's registered fields, so list fields offer their
 * list items, link fields a record picker, and so on; submitted values are parsed back for saving.
 */

const IDENTIFIER = /^[a-z0-9_]+$/i;

const INPUT_TYPES = {
    'VARCHAR(255)': 'text',
    EMAIL: 'text',
    URL: 'text',
    TEXT: 'textarea',
    INT: 'number',
    'DECIMAL(10,2)': 'number',
    BOOLEAN: 'boolean',
    DATETIME: 'date',
    LIST: 'select',
    RELATIONSHIP: 'record'
};

/**
 * The registered fields of a module that a form can edit, by name:
 * { name, type, label, inputType, isRequired, relatedTable, options? }
 */
const getModuleFields = async (tableName) => {
    const rows = await executeQuery(
        `SELECT field_name, field_type, related_table, is_required, is_read_only, list_id
         FROM registry_module_fields WHERE module_table_name = ? ORDER BY id`,
        [tableName]
    );
    const listItems = await valueListService.getItems(rows.filter((row) => row.field_type === 'LIST').map((row) => row.list_id));
    const fields = new Map();
    for (const row of rows) {
        const inputType = INPUT_TYPES[row.field_type];
        if (!inputType || row.is_read_only) continue;
        fields.set(row.field_name, {
            name: row.field_name,
            type: row.field_type,
            label: fieldLabel(tableName, row.field_name),
            inputType,
            isRequired: Boolean(row.is_required),
            relatedTable: row.related_table || null,
            ...(row.field_type === 'LIST' && {
                options: (listItems.get(row.list_id) || []).map((item) => ({ value: item.key, label: listItemLabel(row.list_id, item.key, item.label) }))
            })
        });
    }
    return fields;
};

const toDateInput = (value) => {
    if (value === null || value === undefined || value === '') return '';
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
};

// A stored value as the form input expects it
const toInputValue = (field, value) => {
    if (field.inputType === 'boolean') return Boolean(Number(value)) || value === true;
    if (value === null || value === undefined) return '';
    if (field.inputType === 'date') return toDateInput(value);
    if (field.inputType === 'select') return field.options.some((option) => option.value === String(value)) ? String(value) : '';
    if (field.inputType === 'record') return value === '' ? '' : Number(value);
    return String(value);
};

/**
 * Form inputs for module fields. `specs` lists the fields in form order as names or
 * { name, default, required, label, helperText }; fields the module doesn't have are left out.
 * Input keys are `${prefix}${field name}`; `showWhen` applies to every input.
 */
const buildInputs = (moduleFields, specs, { prefix = '', showWhen } = {}) => specs
    .map((spec) => (typeof spec === 'string' ? { name: spec } : spec))
    .filter((spec) => moduleFields.has(spec.name))
    .map((spec) => {
        const field = moduleFields.get(spec.name);
        return {
            key: `${prefix}${field.name}`,
            label: spec.label || field.label,
            type: field.inputType,
            default: toInputValue(field, spec.default),
            required: spec.required ?? field.isRequired,
            ...(field.options && { options: [{ value: '', label: t('— None —') }, ...field.options] }),
            ...(field.relatedTable && { relatedTable: field.relatedTable }),
            ...(spec.helperText && { helperText: spec.helperText }),
            ...(showWhen && { showWhen })
        };
    });

// A submitted input as the record stores it (null when empty); throws for values of the wrong type
const parseInputValue = (field, raw) => {
    if (field.inputType === 'boolean') return raw === true || raw === 'true' || raw === 1 || raw === '1';
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const value = typeof raw === 'string' ? raw.trim() : raw;

    if (field.inputType === 'number') {
        const number = Number(value);
        if (!Number.isFinite(number)) throw new ModuleActionError(t('{label} must be a number.', { label: field.label }));
        if (field.type === 'INT' && !Number.isInteger(number)) throw new ModuleActionError(t('{label} must be a whole number.', { label: field.label }));
        return number;
    }
    if (field.inputType === 'record') {
        const id = Number(value);
        if (!Number.isInteger(id) || id <= 0) throw new ModuleActionError(t('Choose a valid record for {label}.', { label: field.label }));
        return id;
    }
    if (field.inputType === 'date') {
        if (Number.isNaN(new Date(value).getTime())) throw new ModuleActionError(t('{label} must be a valid date.', { label: field.label }));
        return String(value);
    }
    if (field.inputType === 'select' && !field.options.some((option) => option.value === String(value))) {
        throw new ModuleActionError(t('"{value}" is not a valid {label}.', { value, label: field.label }));
    }
    return value;
};

/**
 * The record values of a module from the submitted inputs with `prefix`:
 * { values: { <field>: value } (empty ones left out), missing: [labels of empty required fields] }
 */
const collectValues = (moduleFields, input, prefix) => {
    const values = {};
    const missing = [];
    for (const field of moduleFields.values()) {
        const key = `${prefix}${field.name}`;
        if (!(key in input)) continue;
        const value = parseInputValue(field, input[key]);
        if (value === null || value === false) {
            if (field.isRequired && value === null) missing.push(field.label);
            if (value === false) values[field.name] = false;
            continue;
        }
        values[field.name] = value;
    }
    return { values, missing };
};

// A readable name for a record: its name, full name, subject… or "#id"
const labelOfRow = (row) => {
    if (!row) return '';
    const fullName = [row.first_name, row.last_name].filter(Boolean).join(' ');
    return String(row.name || row.display_name || fullName || row.subject || row.title || row.user_name || row.email || `#${row.id}`);
};

const recordLabel = async (tableName, id) => {
    if (!IDENTIFIER.test(String(tableName)) || !Number.isInteger(Number(id))) return `#${id}`;
    const rows = await executeQuery(`SELECT * FROM \`${tableName}\` WHERE id = ?`, [Number(id)]);
    return rows.length ? labelOfRow(rows[0]) : t('#{id} (not found)', { id });
};

// A value as shown on the review step
const displayValue = async (field, value) => {
    if (value === null || value === undefined || value === '') return '';
    // Unticked boxes are left out of the review, like empty fields
    if (field.inputType === 'boolean') return value ? t('Yes') : '';
    if (field.inputType === 'select') return field.options.find((option) => option.value === String(value))?.label || String(value);
    if (field.inputType === 'record') return `${await recordLabel(field.relatedTable, value)} (#${value})`;
    if (field.inputType === 'date') return toDateInput(value);
    return String(value);
};

// Review-step items for record values, in the module's field order
const describeValues = async (moduleFields, values) => {
    const items = [];
    for (const field of moduleFields.values()) {
        if (!(field.name in values)) continue;
        const shown = await displayValue(field, values[field.name]);
        if (shown !== '') items.push({ label: field.label, value: shown });
    }
    return items;
};

module.exports = {
    humanize,
    getModuleFields,
    buildInputs,
    collectValues,
    labelOfRow,
    recordLabel,
    describeValues
};

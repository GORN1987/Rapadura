const { executeQuery } = require('../db');
const reportService = require('./reportService');
const teamService = require('./teamService');
const { hasModulePermission } = require('../middlewares/authorizeModule');
const { SYSTEM_FIELDS } = require('./systemFields');
const { t } = require('../i18n');

/*
 * Record templates: HTML documents an admin writes for a module, filled with the values of one
 * record when a user picks the template from the record's Actions menu.
 *
 * Fields are placed in the template body as chips inserted by the editor:
 *     <span class="template-field" data-template-field="<token>" contenteditable="false">Label</span>
 * or typed by hand as {{<token>}}. A token is `<field>` for the record's own fields, or
 * `<link key>.<field>` for a module one relationship away (link keys come from
 * reportService.getReportSchema, e.g. rel12_related). Links to many records list every value.
 *
 * Fields the viewer can't read (module permissions, team visibility) render empty.
 */

const TEMPLATES_TABLE = 'record_templates';
const BASE_SOURCE = 'base';
const MAX_LINKED_RECORDS = 100;
const MAX_NAME_LENGTH = 255;

const TOKEN = '([a-z0-9_]+(?:\\.[a-z0-9_]+)?)';
const FIELD_CHIP_PATTERN = new RegExp(`<span\\b[^>]*\\bdata-template-field="\\s*${TOKEN}\\s*"[^>]*>[\\s\\S]*?</span>`, 'gi');
const TEXT_TOKEN_PATTERN = new RegExp(`\\{\\{\\s*${TOKEN}\\s*\\}\\}`, 'gi');

// Columns that name a record, best first (same ranking as the client's relatedRecordLabels)
const NAME_COLUMNS = ['name', 'display_name', 'full_name', 'subject', 'title', 'first_name', 'last_name', 'user_name', 'username'];
const LABEL_KEYWORDS = ['name', 'subject', 'title', 'label', 'display'];
const PERSON_NAME_COLUMNS = ['first_name', 'last_name'];
const HIDDEN_COLUMNS = ['password', 'password_hash'];

const validateIdentifier = (str) => typeof str === 'string' && /^[a-z0-9_]+$/i.test(str);
const quote = (identifier) => `\`${identifier}\``;

class TemplateError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const fail = (message, status) => { throw new TemplateError(message, status); };

const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isEmpty = (value) => value === null || value === undefined || String(value).trim() === '';

const pad = (num) => String(num).padStart(2, '0');

// "2026-10-26 14:05", or just the day when there is no time part
const formatDate = (value) => {
    const date = value instanceof Date ? value : new Date(value);
    if (isNaN(date.getTime())) return String(value);
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const hasTime = date.getHours() || date.getMinutes() || date.getSeconds();
    return hasTime ? `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}` : day;
};

const labelRank = (columnName) => {
    const name = String(columnName).toLowerCase();
    const exact = NAME_COLUMNS.indexOf(name);
    if (exact !== -1) return exact;
    if (LABEL_KEYWORDS.some((kw) => name.includes(kw))) return NAME_COLUMNS.length;
    if (name.includes('email')) return NAME_COLUMNS.length + 1;
    return Infinity;
};

const recordLabel = (record) => {
    const keys = Object.keys(record).filter((key) => !HIDDEN_COLUMNS.includes(key.toLowerCase()) && !isEmpty(record[key]));
    const labelKey = keys.reduce((best, key) => (labelRank(key) < labelRank(best ?? '') ? key : best), null);
    if (!labelKey || labelRank(labelKey) === Infinity) return `#${record.id}`;

    if (PERSON_NAME_COLUMNS.includes(labelKey.toLowerCase())) {
        const fullName = PERSON_NAME_COLUMNS
            .map((part) => keys.find((key) => key.toLowerCase() === part))
            .filter(Boolean)
            .map((key) => record[key])
            .join(' ');
        if (fullName) return fullName;
    }
    return String(record[labelKey]);
};

const parseToken = (token) => {
    const [first, second] = token.split('.');
    return second ? { source: first, field: second } : { source: BASE_SOURCE, field: first };
};

const formatTemplate = (row) => ({
    id: row.id,
    name: row.name,
    module_name: row.module_name,
    body: row.body || '',
    date_entered: row.date_entered,
    date_modified: row.date_modified
});

class TemplateService {
    async ensureTable() {
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS ${TEMPLATES_TABLE} (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                module_name VARCHAR(100) NOT NULL,
                body MEDIUMTEXT NULL,
                date_entered ${SYSTEM_FIELDS.date_entered},
                date_modified ${SYSTEM_FIELDS.date_modified},
                KEY idx_record_templates_module (module_name)
            )
        `);
    }

    // --- Configuration (admin) ---

    async list(moduleName = null) {
        const rows = moduleName
            ? await executeQuery(`SELECT * FROM ${TEMPLATES_TABLE} WHERE module_name = ? ORDER BY name ASC`, [moduleName])
            : await executeQuery(`SELECT * FROM ${TEMPLATES_TABLE} ORDER BY module_name ASC, name ASC`);
        return rows.map(formatTemplate);
    }

    async get(id) {
        const rows = await executeQuery(`SELECT * FROM ${TEMPLATES_TABLE} WHERE id = ?`, [id]);
        return rows.length ? formatTemplate(rows[0]) : null;
    }

    async validatePayload(body = {}) {
        const name = String(body.name || '').trim();
        const moduleName = String(body.module_name || body.module || '').trim();
        const html = typeof body.body === 'string' ? body.body : '';

        if (!name) fail(t('A template name is required.'));
        if (name.length > MAX_NAME_LENGTH) fail(t('Template names can be at most {maxNameLength} characters.', { maxNameLength: MAX_NAME_LENGTH }));
        if (!validateIdentifier(moduleName)) fail(t('Select the module the template belongs to.'));

        const modules = await executeQuery('SELECT 1 FROM registry_modules WHERE table_name = ?', [moduleName]);
        if (!modules.length) fail(t('Module "{moduleName}" does not exist.', { moduleName }));

        return { name, moduleName, html };
    }

    async create(payload) {
        const { name, moduleName, html } = await this.validatePayload(payload);
        const result = await executeQuery(
            `INSERT INTO ${TEMPLATES_TABLE} (name, module_name, body) VALUES (?, ?, ?)`,
            [name, moduleName, html]
        );
        return result.insertId;
    }

    async update(id, payload) {
        const { name, moduleName, html } = await this.validatePayload(payload);
        const result = await executeQuery(
            `UPDATE ${TEMPLATES_TABLE} SET name = ?, module_name = ?, body = ? WHERE id = ?`,
            [name, moduleName, html, id]
        );
        if (!result.affectedRows) fail(t('Template not found.'), 404);
    }

    async remove(id) {
        await executeQuery(`DELETE FROM ${TEMPLATES_TABLE} WHERE id = ?`, [id]);
    }

    async deleteModuleTemplates(moduleName) {
        await executeQuery(`DELETE FROM ${TEMPLATES_TABLE} WHERE module_name = ?`, [moduleName]);
    }

    // --- Use on records ---

    // Templates offered in the Actions menu of the module's records
    async listForModule(moduleName) {
        return executeQuery(
            `SELECT id, name FROM ${TEMPLATES_TABLE} WHERE module_name = ? ORDER BY name ASC`,
            [moduleName]
        );
    }

    /**
     * The template's HTML with every field replaced by the (escaped) value of record `recordId`.
     */
    async render(templateId, tableName, recordId, user) {
        const template = await this.get(templateId);
        if (!template || template.module_name !== tableName) fail(t('Template not found.'), 404);

        const id = Number(recordId);
        if (!Number.isInteger(id) || id <= 0) fail(t('Invalid record ID.'));

        const schema = await reportService.getReportSchema(tableName, user);
        const linksByKey = new Map(schema.links.map((link) => [link.key, link]));

        // Fields used by the template, grouped by where they come from
        const tokens = new Set();
        for (const pattern of [FIELD_CHIP_PATTERN, TEXT_TOKEN_PATTERN]) {
            for (const match of template.body.matchAll(pattern)) tokens.add(match[1]);
        }

        const requested = new Map(); // source -> Map(lowercase field name -> field descriptor)
        for (const token of tokens) {
            const { source, field } = parseToken(token);
            const fields = source === BASE_SOURCE ? schema.module.fields : linksByKey.get(source)?.fields;
            const descriptor = fields?.find((f) => f.name.toLowerCase() === field.toLowerCase());
            if (!descriptor) continue;
            if (!requested.has(source)) requested.set(source, new Map());
            requested.get(source).set(descriptor.name.toLowerCase(), descriptor);
        }

        // The record itself (also checks it exists and is visible to the user)
        const baseFields = [...(requested.get(BASE_SOURCE)?.values() || [])];
        const access = await teamService.buildAccessFilter(tableName, user, '`t0`.`id`');
        const baseSelect = ['`t0`.`id`', ...baseFields.map((f) => `\`t0\`.${quote(f.name)}`)].join(', ');
        const baseRows = await executeQuery(
            `SELECT ${baseSelect} FROM ${quote(tableName)} \`t0\` WHERE \`t0\`.\`id\` = ?${access ? ` AND ${access.sql}` : ''}`,
            [id, ...(access ? access.params : [])]
        );
        if (!baseRows.length) fail(t('Record not found.'), 404);

        const values = new Map(); // token (lowercase) -> array of raw values
        baseFields.forEach((f) => values.set(f.name.toLowerCase(), [baseRows[0][f.name]]));

        // One query per related module: the linked records the user may see
        for (const [source, fieldMap] of requested) {
            if (source === BASE_SOURCE) continue;
            const link = linksByKey.get(source);
            const fields = [...fieldMap.values()];
            const { tables, condition } = reportService.linkSql(link, 'l');
            const linkAccess = await teamService.buildAccessFilter(link.targetTable, user, '`l`.`id`');
            const rows = await executeQuery(
                `SELECT ${fields.map((f) => `\`l\`.${quote(f.name)}`).join(', ')}
                 FROM ${quote(tableName)} \`t0\` INNER JOIN ${tables} ON ${condition}${linkAccess ? ` AND ${linkAccess.sql}` : ''}
                 WHERE \`t0\`.\`id\` = ?
                 ORDER BY \`l\`.\`id\` ASC LIMIT ${MAX_LINKED_RECORDS}`,
                [...(linkAccess ? linkAccess.params : []), id]
            );
            fields.forEach((f) => values.set(`${source}.${f.name}`.toLowerCase(), rows.map((row) => row[f.name])));
        }

        const referenceLabels = await this.resolveReferenceLabels(tableName, linksByKey, requested, values, user);

        const formatValue = (source, descriptor, raw) => {
            if (isEmpty(raw)) return '';
            if (descriptor.kind === 'date') return formatDate(raw);
            if (descriptor.kind === 'boolean') return raw === true || Number(raw) === 1 || raw === 'true' ? t('Yes') : t('No');
            if (descriptor.kind === 'reference') {
                return referenceLabels.get(`${source}.${descriptor.name}:${raw}`.toLowerCase()) || `#${raw}`;
            }
            return String(raw);
        };

        const replaceToken = (token) => {
            const { source, field } = parseToken(token);
            const descriptor = requested.get(source)?.get(field.toLowerCase());
            if (!descriptor) return '';
            const key = source === BASE_SOURCE ? descriptor.name : `${source}.${descriptor.name}`;
            const formatted = (values.get(key.toLowerCase()) || [])
                .map((raw) => formatValue(source, descriptor, raw))
                .filter((text) => text !== '');
            return [...new Set(formatted)].map((text) => escapeHtml(text).replace(/\r?\n/g, '<br>')).join(', ');
        };

        const html = template.body
            .replace(FIELD_CHIP_PATTERN, (match, token) => replaceToken(token))
            .replace(TEXT_TOKEN_PATTERN, (match, token) => replaceToken(token));

        return { id: template.id, name: template.name, html };
    }

    /**
     * Relationship fields store the id of another record: map each one used by the template to that
     * record's label. Keys are `<source>.<field>:<id>` (lowercase).
     */
    async resolveReferenceLabels(tableName, linksByKey, requested, values, user) {
        const labels = new Map();
        const wanted = []; // { source, field, ownerTable }
        for (const [source, fieldMap] of requested) {
            const ownerTable = source === BASE_SOURCE ? tableName : linksByKey.get(source).targetTable;
            fieldMap.forEach((f) => { if (f.kind === 'reference') wanted.push({ source, field: f.name, ownerTable }); });
        }
        if (!wanted.length) return labels;

        const registry = await executeQuery(
            `SELECT module_table_name AS ownerTable, field_name AS field, related_table AS relatedTable
             FROM registry_module_fields WHERE module_table_name IN (?) AND field_type = 'RELATIONSHIP'`,
            [[...new Set(wanted.map((w) => w.ownerTable))]]
        );

        for (const { source, field, ownerTable } of wanted) {
            const relatedTable = registry.find((r) => r.ownerTable === ownerTable && r.field.toLowerCase() === field.toLowerCase())?.relatedTable;
            if (!validateIdentifier(relatedTable) || !hasModulePermission(user, relatedTable, 'read')) continue;

            const valueKey = (source === BASE_SOURCE ? field : `${source}.${field}`).toLowerCase();
            const ids = [...new Set((values.get(valueKey) || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
            if (!ids.length) continue;

            const access = await teamService.buildAccessFilter(relatedTable, user, '`id`');
            const rows = await executeQuery(
                `SELECT * FROM ${quote(relatedTable)} WHERE \`id\` IN (?)${access ? ` AND ${access.sql}` : ''}`,
                [ids, ...(access ? access.params : [])]
            );
            const prefix = source === BASE_SOURCE ? BASE_SOURCE : source;
            rows.forEach((row) => labels.set(`${prefix}.${field}:${row.id}`.toLowerCase(), recordLabel(row)));
        }
        return labels;
    }
}

const templateService = new TemplateService();
templateService.TemplateError = TemplateError;

module.exports = templateService;

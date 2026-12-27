const { executeQuery } = require('../db');
const { SYSTEM_FIELDS } = require('./systemFields');
const translationService = require('./translationService');
const { fieldLabel, moduleLabel, t } = require('../i18n');

/*
 * Value lists: named sets of { key, label } items managed in the admin area. A LIST field
 * (registry_module_fields.field_type = 'LIST') points at one list through
 * registry_module_fields.list_id and stores the key of the chosen item; records show its label.
 */

const LISTS_TABLE = 'value_lists';
const ITEMS_TABLE = 'value_list_items';
const MAX_NAME_LENGTH = 255;
const MAX_KEY_LENGTH = 100;
const MAX_LABEL_LENGTH = 255;

class ValueListError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const fail = (message, status) => { throw new ValueListError(message, status); };

const toId = (value) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) fail(t('Invalid list id.'));
    return id;
};

const normalizeName = (name) => {
    const clean = String(name ?? '').trim();
    if (!clean) fail(t('Enter a list name.'));
    if (clean.length > MAX_NAME_LENGTH) fail(t('List names can\'t exceed {maxNameLength} characters.', { maxNameLength: MAX_NAME_LENGTH }));
    return clean;
};

// Items keep the order they are sent in; keys are unique within the list
const normalizeItems = (items) => {
    if (!Array.isArray(items)) fail(t('List items must be an array.'));
    const seen = new Set();
    return items.map((item, index) => {
        const key = String(item?.key ?? '').trim();
        const label = String(item?.label ?? '').trim() || key;
        if (!key) fail(t('Item {index} needs an ID.', { index: index + 1 }));
        if (key.length > MAX_KEY_LENGTH) fail(t('Item IDs can\'t exceed {maxKeyLength} characters ("{key}").', { maxKeyLength: MAX_KEY_LENGTH, key }));
        if (label.length > MAX_LABEL_LENGTH) fail(t('Item values can\'t exceed {maxLabelLength} characters.', { maxLabelLength: MAX_LABEL_LENGTH }));
        if (seen.has(key.toLowerCase())) fail(t('The ID "{key}" is used by more than one item.', { key }));
        seen.add(key.toLowerCase());
        return { key, label };
    });
};

class ValueListService {
    async ensureTables() {
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${LISTS_TABLE}\` (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(${MAX_NAME_LENGTH}) NOT NULL,
                description TEXT NULL,
                date_entered ${SYSTEM_FIELDS.date_entered},
                date_modified ${SYSTEM_FIELDS.date_modified},
                UNIQUE KEY uq_value_lists_name (name)
            )
        `);
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${ITEMS_TABLE}\` (
                id INT AUTO_INCREMENT PRIMARY KEY,
                list_id INT NOT NULL,
                item_key VARCHAR(${MAX_KEY_LENGTH}) NOT NULL,
                item_label VARCHAR(${MAX_LABEL_LENGTH}) NOT NULL,
                sort_order INT NOT NULL DEFAULT 0,
                UNIQUE KEY uq_value_list_item (list_id, item_key),
                CONSTRAINT fk_value_list_items_list FOREIGN KEY (list_id) REFERENCES \`${LISTS_TABLE}\`(id) ON DELETE CASCADE
            )
        `);
    }

    // Every list with its item count and the module fields using it
    async list() {
        const lists = await executeQuery(
            `SELECT l.id, l.name, l.description, l.date_modified,
                    (SELECT COUNT(*) FROM \`${ITEMS_TABLE}\` i WHERE i.list_id = l.id) AS itemCount
             FROM \`${LISTS_TABLE}\` l ORDER BY l.name ASC`
        );
        const usage = await this.getUsage(lists.map((l) => l.id));
        return lists.map((l) => ({ ...l, itemCount: Number(l.itemCount), usedBy: usage.get(l.id) || [] }));
    }

    async get(id) {
        const listId = toId(id);
        const rows = await executeQuery(`SELECT id, name, description, date_modified FROM \`${LISTS_TABLE}\` WHERE id = ?`, [listId]);
        if (!rows.length) return null;
        const items = await this.getItems([listId]);
        const usage = await this.getUsage([listId]);
        return { ...rows[0], items: items.get(listId) || [], usedBy: usage.get(listId) || [] };
    }

    async exists(id) {
        const rows = await executeQuery(`SELECT 1 FROM \`${LISTS_TABLE}\` WHERE id = ?`, [id]);
        return rows.length > 0;
    }

    // Map of list id → ordered [{ key, label }]
    async getItems(listIds) {
        const ids = [...new Set(listIds.map(Number).filter(Number.isInteger))];
        const result = new Map(ids.map((id) => [id, []]));
        if (!ids.length) return result;
        const rows = await executeQuery(
            `SELECT list_id, item_key, item_label FROM \`${ITEMS_TABLE}\` WHERE list_id IN (?) ORDER BY sort_order, id`,
            [ids]
        );
        rows.forEach((row) => result.get(row.list_id).push({ key: row.item_key, label: row.item_label }));
        return result;
    }

    // Map of list id → [{ module, field }] of the LIST fields pointing at it
    async getUsage(listIds) {
        const result = new Map();
        if (!listIds.length) return result;
        const rows = await executeQuery(
            `SELECT f.list_id, f.module_table_name AS module, f.field_name AS field, m.display_name AS moduleName
             FROM registry_module_fields f LEFT JOIN registry_modules m ON m.table_name = f.module_table_name
             WHERE f.field_type = 'LIST' AND f.list_id IN (?) ORDER BY m.display_name, f.field_name`,
            [listIds]
        );
        rows.forEach(({ list_id: listId, ...use }) => {
            if (!result.has(listId)) result.set(listId, []);
            result.get(listId).push({
                ...use,
                moduleName: moduleLabel(use.module, use.moduleName),
                fieldName: fieldLabel(use.module, use.field)
            });
        });
        return result;
    }

    async create({ name, description, items = [] } = {}) {
        const cleanName = normalizeName(name);
        const cleanItems = normalizeItems(items);
        await this.assertNameFree(cleanName);
        const result = await executeQuery(
            `INSERT INTO \`${LISTS_TABLE}\` (name, description) VALUES (?, ?)`,
            [cleanName, description ? String(description) : null]
        );
        await this.replaceItems(result.insertId, cleanItems);
        return result.insertId;
    }

    // Replaces the name, description and every item. Records keep the key they store: a removed
    // item shows its raw key until the record is changed.
    async update(id, { name, description, items = [] } = {}) {
        const listId = toId(id);
        if (!(await this.exists(listId))) fail(t('List not found.'), 404);
        const cleanName = normalizeName(name);
        const cleanItems = normalizeItems(items);
        await this.assertNameFree(cleanName, listId);
        await executeQuery(
            `UPDATE \`${LISTS_TABLE}\` SET name = ?, description = ?, date_modified = CURRENT_TIMESTAMP WHERE id = ?`,
            [cleanName, description ? String(description) : null, listId]
        );
        await this.replaceItems(listId, cleanItems);
    }

    async remove(id) {
        const listId = toId(id);
        const usage = (await this.getUsage([listId])).get(listId) || [];
        if (usage.length) {
            const names = usage.map((use) => `${use.moduleName || use.module}.${use.field}`).join(', ');
            fail(t('This list is used by {names}. Change those fields before deleting it.', { names }), 409);
        }
        await executeQuery(`DELETE FROM \`${LISTS_TABLE}\` WHERE id = ?`, [listId]);
        await translationService.deleteListCaptions(listId);
    }

    async assertNameFree(name, exceptId = 0) {
        const rows = await executeQuery(`SELECT id FROM \`${LISTS_TABLE}\` WHERE name = ? AND id <> ?`, [name, exceptId]);
        if (rows.length) fail(t('A list named "{name}" already exists.', { name }), 409);
    }

    async replaceItems(listId, items) {
        await executeQuery(`DELETE FROM \`${ITEMS_TABLE}\` WHERE list_id = ?`, [listId]);
        if (!items.length) return;
        await executeQuery(
            `INSERT INTO \`${ITEMS_TABLE}\` (list_id, item_key, item_label, sort_order) VALUES ?`,
            [items.map((item, index) => [listId, item.key, item.label, index])]
        );
    }
}

const service = new ValueListService();
service.ValueListError = ValueListError;

module.exports = service;

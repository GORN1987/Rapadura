const { executeQuery, listForeignKeys } = require('../db');
const moduleService = require('./moduleService');
const auditService = require('./auditService');
const moduleLogicService = require('./moduleLogicService');
const { SYSTEM_FIELD_NAMES } = require('./systemFields');
const { moduleLabel, t } = require('../i18n');

/*
 * Linking from a subpanel sets the link field of the target record(s) directly, so the custom module
 * logic of a record update (server/moduleLogic) runs here too: `write` changes the rows of
 * `recordIds` in `tableName`; data is the submitted change ({ <fk field>: value }).
 */
const withRecordLogic = async (tableName, recordIds, data, user, write) => {
    if (!moduleLogicService.hasHandlers(tableName, ['beforeUpdate', 'afterUpdate'])) return write();

    const before = new Map();
    for (const recordId of recordIds) {
        const row = await moduleService.getRecordRow(tableName, recordId);
        if (row) before.set(recordId, row);
    }
    for (const [recordId, row] of before) {
        await moduleLogicService.runBefore('beforeUpdate', { tableName, recordId, data: { ...data }, before: row, user });
    }

    const result = await write();

    for (const [recordId, row] of before) {
        const after = await moduleService.getRecordRow(tableName, recordId);
        if (after) moduleLogicService.runAfter('afterUpdate', { tableName, recordId, before: row, after, user });
    }
    return result;
};

const validateIdentifier = (str) => typeof str === 'string' && /^[a-z0-9_]+$/i.test(str);

const REL_TYPES = ['one_to_one', 'one_to_many', 'many_to_many'];
const FK_TYPES = ['one_to_one', 'one_to_many'];
const SIDES = ['primary', 'related'];

/*
 * Relationship semantics (registry_relationships):
 *  - one_to_many / one_to_one: `related_table`.`fk_field` references `primary_table`.id
 *    (primary = the "one" side). one_to_one adds a UNIQUE index on the link column.
 *  - many_to_many: `join_table` holds (lhs_id -> primary_table.id, rhs_id -> related_table.id).
 *
 * Subpanels (lists of linked records shown on an open record):
 *  - side "primary": shown on primary_table records, lists related_table records (all types)
 *  - side "related": shown on related_table records, lists primary_table records (many_to_many only;
 *    FK types already show the single linked record through the link field itself)
 */

const DEFAULT_SUBPANEL = { visible: true, columns: [] };

let tableReady = null;
const ensureTable = () => {
    if (!tableReady) {
        tableReady = executeQuery(`
            CREATE TABLE IF NOT EXISTS registry_relationships (
                id INT AUTO_INCREMENT PRIMARY KEY,
                rel_type VARCHAR(20) NOT NULL,
                primary_table VARCHAR(64) NOT NULL,
                related_table VARCHAR(64) NOT NULL,
                fk_field VARCHAR(64) NULL,
                join_table VARCHAR(64) NULL,
                subpanel_config JSON NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE KEY uq_registry_relationships_fk (related_table, fk_field)
            )
        `).catch((err) => {
            tableReady = null;
            throw err;
        });
    }
    return tableReady;
};

// MySQL constraint names are unique per schema and limited to 64 chars
const buildConstraintName = (prefix, ...parts) =>
    `${prefix}_${parts.join('_')}`.slice(0, 50) + `_${Date.now().toString(36)}`;

const parseJson = (value, fallback) => {
    if (!value) return fallback;
    if (typeof value === 'object') return value;
    try {
        return JSON.parse(value);
    } catch (e) {
        return fallback;
    }
};

const normalizeSubpanel = (config = {}) => ({
    visible: config.visible !== undefined ? Boolean(config.visible) : DEFAULT_SUBPANEL.visible,
    columns: Array.isArray(config.columns) ? config.columns.filter(validateIdentifier) : []
});

const getSubpanelSides = (relType) => (relType === 'many_to_many' ? SIDES : ['primary']);

const toInt = (value, label) => {
    const num = Number(value);
    if (!Number.isInteger(num) || num <= 0) throw new Error(t('{label} must be a positive integer.', { label }));
    return num;
};

class RelationshipService {
    /**
     * Registers one-to-many links created through "Edit Fields" (RELATIONSHIP fields)
     * and drops registry entries whose link field no longer exists.
     */
    async syncFieldRelationships() {
        await ensureTable();

        const fields = await executeQuery(`
            SELECT module_table_name AS tableName, field_name AS fieldName, related_table AS targetTable
            FROM registry_module_fields
            WHERE related_table IS NOT NULL AND related_table <> ''
        `);
        const rels = await executeQuery(`
            SELECT id, primary_table, related_table, fk_field
            FROM registry_relationships
            WHERE rel_type IN ('one_to_one', 'one_to_many')
        `);

        const sameField = (field, rel) =>
            field.tableName === rel.related_table
            && String(field.fieldName).toLowerCase() === String(rel.fk_field).toLowerCase()
            && field.targetTable === rel.primary_table;

        for (const rel of rels) {
            if (!fields.some((field) => sameField(field, rel))) {
                await executeQuery('DELETE FROM registry_relationships WHERE id = ?', [rel.id]);
            }
        }

        for (const field of fields) {
            if (!rels.some((rel) => sameField(field, rel))) {
                await executeQuery(
                    `INSERT IGNORE INTO registry_relationships (rel_type, primary_table, related_table, fk_field)
                     VALUES ('one_to_many', ?, ?, ?)`,
                    [field.targetTable, field.tableName, field.fieldName]
                );
            }
        }
    }

    async getModuleDisplayNames() {
        const rows = await executeQuery('SELECT table_name, display_name FROM registry_modules');
        return new Map(rows.map((row) => [row.table_name, row.display_name]));
    }

    async getRelationshipRow(relationshipId) {
        await ensureTable();
        const rows = await executeQuery('SELECT * FROM registry_relationships WHERE id = ?', [relationshipId]);
        if (!rows.length) throw new Error(t('Relationship not found.'));
        return rows[0];
    }

    async getLinkFieldFlags(rel) {
        if (!FK_TYPES.includes(rel.rel_type)) return { isRequired: false, isReadOnly: false };
        const rows = await executeQuery(
            `SELECT is_required, is_read_only FROM registry_module_fields
             WHERE module_table_name = ? AND LOWER(field_name) = LOWER(?)`,
            [rel.related_table, rel.fk_field]
        );
        return {
            isRequired: rows[0]?.is_required === 1,
            isReadOnly: rows[0]?.is_read_only === 1
        };
    }

    formatRelationship(rel, displayNames, flags) {
        const config = parseJson(rel.subpanel_config, {});
        const subpanels = {};
        for (const side of getSubpanelSides(rel.rel_type)) {
            subpanels[side] = normalizeSubpanel(config[side]);
        }

        return {
            id: rel.id,
            type: rel.rel_type,
            primaryTable: rel.primary_table,
            primaryDisplayName: moduleLabel(rel.primary_table, displayNames.get(rel.primary_table)),
            relatedTable: rel.related_table,
            relatedDisplayName: moduleLabel(rel.related_table, displayNames.get(rel.related_table)),
            fkField: rel.fk_field,
            joinTable: rel.join_table,
            isRequired: flags.isRequired,
            isReadOnly: flags.isReadOnly,
            isSystem: Boolean(rel.is_system),
            subpanels
        };
    }

    /**
     * Admin view: every relationship where `tableName` is on either side.
     */
    async listForModule(tableName) {
        if (!validateIdentifier(tableName)) throw new Error(t('Invalid table parameter.'));
        await this.syncFieldRelationships();

        const rows = await executeQuery(
            'SELECT * FROM registry_relationships WHERE primary_table = ? OR related_table = ? ORDER BY id ASC',
            [tableName, tableName]
        );
        const displayNames = await this.getModuleDisplayNames();

        const result = [];
        for (const rel of rows) {
            result.push(this.formatRelationship(rel, displayNames, await this.getLinkFieldFlags(rel)));
        }
        return result;
    }

    /**
     * Registered (non-password) fields of each module, used to pick subpanel columns.
     */
    async getModuleColumns(tableNames) {
        const tables = [...new Set(tableNames)].filter(validateIdentifier);
        const result = Object.fromEntries(tables.map((table) => [table, []]));
        if (!tables.length) return result;

        const rows = await executeQuery(
            `SELECT module_table_name AS tableName, field_name AS name, field_type AS type
             FROM registry_module_fields
             WHERE module_table_name IN (?) AND field_type <> 'PASSWORD'
             ORDER BY id ASC`,
            [tables]
        );
        rows.forEach((row) => result[row.tableName].push({ name: row.name, type: row.type }));
        return result;
    }

    /**
     * Record view: the subpanels to render on `tableName` records.
     */
    async getSubpanelsForModule(tableName) {
        const relationships = await this.listForModule(tableName);
        const subpanels = [];

        for (const rel of relationships) {
            for (const side of Object.keys(rel.subpanels)) {
                const ownerTable = side === 'primary' ? rel.primaryTable : rel.relatedTable;
                if (ownerTable !== tableName) continue;

                const targetTable = side === 'primary' ? rel.relatedTable : rel.primaryTable;
                subpanels.push({
                    key: `${rel.id}:${side}`,
                    relationshipId: rel.id,
                    side,
                    type: rel.type,
                    targetTable,
                    targetDisplayName: side === 'primary' ? rel.relatedDisplayName : rel.primaryDisplayName,
                    fkField: rel.fkField,
                    isRequired: rel.isRequired,
                    isReadOnly: rel.isReadOnly,
                    visible: rel.subpanels[side].visible,
                    columns: rel.subpanels[side].columns
                });
            }
        }

        return subpanels;
    }

    async assertModuleExists(tableName) {
        if (!validateIdentifier(tableName)) throw new Error(t('Invalid module name: "{tableName}"', { tableName }));
        const rows = await executeQuery('SELECT 1 FROM registry_modules WHERE table_name = ?', [tableName]);
        if (!rows.length) throw new Error(t('Module "{tableName}" does not exist.', { tableName }));
    }

    async createRelationship({ type, primaryTable, relatedTable, fieldName }) {
        await ensureTable();
        if (!REL_TYPES.includes(type)) throw new Error(t('Invalid relationship type: "{type}"', { type }));
        await this.assertModuleExists(primaryTable);
        await this.assertModuleExists(relatedTable);

        if (FK_TYPES.includes(type)) {
            const cleanField = String(fieldName || '').trim();
            if (!validateIdentifier(cleanField)) throw new Error(t('Invalid link field name: "{cleanField}"', { cleanField }));
            if (['id', 'teams', ...SYSTEM_FIELD_NAMES].includes(cleanField.toLowerCase())) {
                throw new Error(t('"{cleanField}" is a reserved column name.', { cleanField }));
            }

            const existing = await executeQuery(
                `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND LOWER(COLUMN_NAME) = LOWER(?)`,
                [relatedTable, cleanField]
            );
            if (existing.length) throw new Error(t('Module "{relatedTable}" already has a column named "{cleanField}".', { relatedTable, cleanField }));

            const alterParts = [
                `ADD \`${cleanField}\` INT NULL`,
                `ADD CONSTRAINT \`${buildConstraintName('fk', relatedTable, cleanField)}\` FOREIGN KEY (\`${cleanField}\`) REFERENCES \`${primaryTable}\`(\`id\`) ON DELETE SET NULL`
            ];
            if (type === 'one_to_one') {
                alterParts.push(`ADD UNIQUE KEY \`${buildConstraintName('uq', relatedTable, cleanField)}\` (\`${cleanField}\`)`);
            }
            await executeQuery(`ALTER TABLE \`${relatedTable}\` ${alterParts.join(', ')};`);

            await executeQuery(
                `INSERT INTO registry_module_fields
                 (module_table_name, field_name, field_type, related_table, is_required, is_read_only, show_in_list)
                 VALUES (?, ?, 'RELATIONSHIP', ?, 0, 0, 1)`,
                [relatedTable, cleanField, primaryTable]
            );
            const result = await executeQuery(
                `INSERT INTO registry_relationships (rel_type, primary_table, related_table, fk_field)
                 VALUES (?, ?, ?, ?)`,
                [type, primaryTable, relatedTable, cleanField]
            );
            return result.insertId;
        }

        // many_to_many: register first so the join table name can carry the relationship id
        const result = await executeQuery(
            `INSERT INTO registry_relationships (rel_type, primary_table, related_table) VALUES ('many_to_many', ?, ?)`,
            [primaryTable, relatedTable]
        );
        const relId = result.insertId;
        const joinTable = `rel_${relId}_${primaryTable}_${relatedTable}`.slice(0, 64);

        try {
            await executeQuery(`
                CREATE TABLE \`${joinTable}\` (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    lhs_id INT NOT NULL,
                    rhs_id INT NOT NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE KEY uq_pair (lhs_id, rhs_id),
                    KEY idx_rhs (rhs_id),
                    CONSTRAINT \`fk_rel${relId}_lhs\` FOREIGN KEY (lhs_id) REFERENCES \`${primaryTable}\`(id) ON DELETE CASCADE,
                    CONSTRAINT \`fk_rel${relId}_rhs\` FOREIGN KEY (rhs_id) REFERENCES \`${relatedTable}\`(id) ON DELETE CASCADE
                )
            `);
        } catch (err) {
            await executeQuery('DELETE FROM registry_relationships WHERE id = ?', [relId]);
            throw err;
        }

        await executeQuery('UPDATE registry_relationships SET join_table = ? WHERE id = ?', [joinTable, relId]);
        return relId;
    }

    async updateSubpanels(relationshipId, subpanels = {}) {
        const rel = await this.getRelationshipRow(relationshipId);
        const current = parseJson(rel.subpanel_config, {});
        const next = { ...current };

        for (const side of getSubpanelSides(rel.rel_type)) {
            if (subpanels[side]) next[side] = normalizeSubpanel(subpanels[side]);
        }

        await executeQuery('UPDATE registry_relationships SET subpanel_config = ? WHERE id = ?', [JSON.stringify(next), relationshipId]);
        return true;
    }

    /**
     * Deletes the relationship and its storage: the link column (and its data) for
     * one-to-one / one-to-many, or the join table for many-to-many.
     */
    async deleteRelationship(relationshipId) {
        const rel = await this.getRelationshipRow(relationshipId);
        if (rel.is_system) throw new Error(t('System relationships cannot be deleted.'));

        if (FK_TYPES.includes(rel.rel_type)) {
            if (!validateIdentifier(rel.related_table) || !validateIdentifier(rel.fk_field)) {
                throw new Error(t('Corrupted relationship definition.'));
            }

            const constraints = await listForeignKeys({ table: rel.related_table, column: rel.fk_field });
            for (const { name } of constraints) {
                await executeQuery(`ALTER TABLE \`${rel.related_table}\` DROP FOREIGN KEY \`${name}\`;`);
            }

            const column = await executeQuery(
                `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
                [rel.related_table, rel.fk_field]
            );
            if (column.length) {
                await executeQuery(`ALTER TABLE \`${rel.related_table}\` DROP COLUMN \`${rel.fk_field}\`;`);
            }

            await executeQuery(
                'DELETE FROM registry_module_fields WHERE module_table_name = ? AND LOWER(field_name) = LOWER(?)',
                [rel.related_table, rel.fk_field]
            );
        } else if (rel.join_table) {
            if (!validateIdentifier(rel.join_table)) throw new Error(t('Corrupted relationship definition.'));
            await executeQuery(`DROP TABLE IF EXISTS \`${rel.join_table}\`;`);
        }

        await executeQuery('DELETE FROM registry_relationships WHERE id = ?', [rel.id]);
        return true;
    }

    /**
     * Resolves a subpanel request made from a `tableName` record and validates the side.
     */
    async resolveSubpanel(tableName, relationshipId, side) {
        const rel = await this.getRelationshipRow(relationshipId);
        if (!SIDES.includes(side) || !getSubpanelSides(rel.rel_type).includes(side)) {
            throw new Error(t('Invalid relationship side.'));
        }

        const ownerTable = side === 'primary' ? rel.primary_table : rel.related_table;
        if (ownerTable !== tableName) throw new Error(t('Relationship does not belong to this module.'));

        return {
            rel,
            targetTable: side === 'primary' ? rel.related_table : rel.primary_table
        };
    }

    async getLinkedRecords(rel, side, recordId, user) {
        const id = toInt(recordId, t('Record ID'));
        const targetTable = side === 'primary' ? rel.related_table : rel.primary_table;
        let filters;

        if (FK_TYPES.includes(rel.rel_type)) {
            filters = [{ column: rel.fk_field, operator: '=', value: id }];
        } else {
            const [ownColumn, otherColumn] = side === 'primary' ? ['lhs_id', 'rhs_id'] : ['rhs_id', 'lhs_id'];
            const links = await executeQuery(
                `SELECT \`${otherColumn}\` AS targetId FROM \`${rel.join_table}\` WHERE \`${ownColumn}\` = ?`,
                [id]
            );
            const ids = links.map((link) => link.targetId);
            // No links: match nothing (ids are always positive) but still return the schema columns
            filters = ids.length
                ? [{ column: 'id', operator: 'IN', value: ids }]
                : [{ column: 'id', operator: '=', value: -1 }];
        }

        // Only the linked records the user may access (team visibility)
        const { columns, rows } = await moduleService.getModuleDataAndSchema(targetTable, filters, { user });

        // Never expose decrypted password values in subpanels
        const passwordColumns = columns.filter((col) => col.type === 'PASSWORD').map((col) => col.name);
        const safeRows = rows.map((row) => {
            const copy = { ...row };
            passwordColumns.forEach((name) => { delete copy[name]; });
            return copy;
        });

        return {
            columns: columns.filter((col) => col.type !== 'PASSWORD'),
            rows: safeRows
        };
    }

    async linkRecords(rel, side, recordId, targetId, user) {
        const id = toInt(recordId, t('Record ID'));
        const target = toInt(targetId, t('Target record ID'));

        if (FK_TYPES.includes(rel.rel_type)) {
            const { isReadOnly } = await this.getLinkFieldFlags(rel);
            if (isReadOnly) throw new Error(t('This relationship field is read-only.'));

            // The link field lives on the target record (and, for one-to-one, on the record it replaces)
            const released = rel.rel_type === 'one_to_one'
                ? await executeQuery(`SELECT id FROM \`${rel.related_table}\` WHERE \`${rel.fk_field}\` = ? AND id <> ?`, [id, target])
                : [];

            const changedIds = [target, ...released.map((row) => row.id)];
            await withRecordLogic(rel.related_table, changedIds, { [rel.fk_field]: id }, user, () => (
                auditService.trackChanges(rel.related_table, changedIds, user, async () => {
                    if (rel.rel_type === 'one_to_one') {
                        // Only one record may point at this one: release the current link first
                        await executeQuery(
                            `UPDATE \`${rel.related_table}\` SET \`${rel.fk_field}\` = NULL WHERE \`${rel.fk_field}\` = ? AND id <> ?`,
                            [id, target]
                        );
                    }
                    await executeQuery(`UPDATE \`${rel.related_table}\` SET \`${rel.fk_field}\` = ? WHERE id = ?`, [id, target]);
                })
            ));
            return true;
        }

        const [lhs, rhs] = side === 'primary' ? [id, target] : [target, id];
        await executeQuery(`INSERT IGNORE INTO \`${rel.join_table}\` (lhs_id, rhs_id) VALUES (?, ?)`, [lhs, rhs]);
        return true;
    }

    async unlinkRecords(rel, side, recordId, targetId, user) {
        const id = toInt(recordId, t('Record ID'));
        const target = toInt(targetId, t('Target record ID'));

        if (FK_TYPES.includes(rel.rel_type)) {
            const { isRequired, isReadOnly } = await this.getLinkFieldFlags(rel);
            if (isReadOnly) throw new Error(t('This relationship field is read-only.'));
            if (isRequired) throw new Error(t('This relationship is required and cannot be removed.'));

            await withRecordLogic(rel.related_table, [target], { [rel.fk_field]: null }, user, () => (
                auditService.trackChanges(rel.related_table, [target], user, () => executeQuery(
                    `UPDATE \`${rel.related_table}\` SET \`${rel.fk_field}\` = NULL WHERE id = ? AND \`${rel.fk_field}\` = ?`,
                    [target, id]
                ))
            ));
            return true;
        }

        const [lhs, rhs] = side === 'primary' ? [id, target] : [target, id];
        await executeQuery(`DELETE FROM \`${rel.join_table}\` WHERE lhs_id = ? AND rhs_id = ?`, [lhs, rhs]);
        return true;
    }
}

module.exports = new RelationshipService();

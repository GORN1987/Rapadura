const { executeQuery } = require('../db');
const { t } = require('../i18n');

/*
 * Field audit trail for module records.
 *
 *  - A field is audited when registry_module_fields.is_audited = 1 (set in the Module Builder).
 *    PASSWORD fields are never audited, so their values never reach the log.
 *  - Changes are detected by reading the audited columns before and after a write, so every
 *    path that changes a record (record form, inline edit, subpanel links) logs the same way.
 *  - record_audit_log keeps one row per changed field: old / new value, who and when.
 */

const AUDIT_TABLE = 'record_audit_log';

const validateIdentifier = (str) => typeof str === 'string' && /^[a-z0-9_]+$/i.test(str);

// Stored as text: dates as ISO strings, everything else as its string form
const toAuditValue = (value) => {
    if (value === null || value === undefined) return null;
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value.toISOString();
    if (Buffer.isBuffer(value)) return value.toString('utf8');
    return String(value);
};

class AuditService {
    ensureTable() {
        return executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${AUDIT_TABLE}\` (
                id INT AUTO_INCREMENT PRIMARY KEY,
                module_table VARCHAR(100) NOT NULL,
                record_id INT NOT NULL,
                field_name VARCHAR(255) NOT NULL,
                old_value TEXT NULL,
                new_value TEXT NULL,
                changed_by INT NULL,
                changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                KEY idx_audit_record (module_table, record_id, changed_at)
            )
        `);
    }

    async getAuditedFields(tableName) {
        const rows = await executeQuery(
            `SELECT field_name FROM registry_module_fields
             WHERE module_table_name = ? AND is_audited = 1 AND field_type <> 'PASSWORD'`,
            [tableName]
        );
        return rows.map((row) => row.field_name).filter(validateIdentifier);
    }

    // Map of record id -> { field: auditValue } for the given audited fields
    async snapshot(tableName, recordIds, fields) {
        const ids = recordIds.map(Number).filter((id) => Number.isInteger(id) && id > 0);
        if (!fields.length || !ids.length) return new Map();

        const columns = fields.map((field) => `\`${field}\``).join(', ');
        const rows = await executeQuery(`SELECT id, ${columns} FROM \`${tableName}\` WHERE id IN (?)`, [ids]);
        return new Map(rows.map((row) => [
            row.id,
            Object.fromEntries(fields.map((field) => [field, toAuditValue(row[field])]))
        ]));
    }

    /**
     * Runs `mutate` and logs the audited fields of `recordIds` that it changed.
     * Returns whatever `mutate` returns.
     */
    async trackChanges(tableName, recordIds, user, mutate) {
        if (!validateIdentifier(tableName)) return mutate();

        const fields = await this.getAuditedFields(tableName);
        if (!fields.length) return mutate();

        const before = await this.snapshot(tableName, recordIds, fields);
        const result = await mutate();
        const after = await this.snapshot(tableName, recordIds, fields);

        const changedBy = Number.isInteger(Number(user?.id)) && Number(user?.id) > 0 ? Number(user.id) : null;
        const entries = [];
        for (const [recordId, oldValues] of before.entries()) {
            const newValues = after.get(recordId);
            if (!newValues) continue;
            for (const field of fields) {
                if (oldValues[field] !== newValues[field]) {
                    entries.push([tableName, recordId, field, oldValues[field], newValues[field], changedBy]);
                }
            }
        }

        if (entries.length) {
            await executeQuery(
                `INSERT INTO \`${AUDIT_TABLE}\` (module_table, record_id, field_name, old_value, new_value, changed_by) VALUES ?`,
                [entries]
            );
        }
        return result;
    }

    // Newest first, with the name of the user who made each change
    async getRecordAudit(tableName, recordId) {
        const rows = await executeQuery(
            `SELECT a.id, a.field_name, a.old_value, a.new_value, a.changed_at, a.changed_by,
                    COALESCE(NULLIF(u.display_name, ''), NULLIF(TRIM(CONCAT_WS(' ', u.first_name, u.last_name)), ''), u.email) AS changed_by_name
             FROM \`${AUDIT_TABLE}\` a
             LEFT JOIN users u ON u.id = a.changed_by
             WHERE a.module_table = ? AND a.record_id = ?
             ORDER BY a.changed_at DESC, a.id DESC`,
            [tableName, recordId]
        );

        return rows.map((row) => ({
            id: row.id,
            fieldName: row.field_name,
            oldValue: row.old_value,
            newValue: row.new_value,
            changedAt: row.changed_at,
            changedBy: row.changed_by ? { id: row.changed_by, name: row.changed_by_name || t('User #{changed_by}', { changed_by: row.changed_by }) } : null
        }));
    }

    deleteRecordAudit(tableName, recordId) {
        return executeQuery(`DELETE FROM \`${AUDIT_TABLE}\` WHERE module_table = ? AND record_id = ?`, [tableName, recordId]);
    }

    deleteModuleAudit(tableName) {
        return executeQuery(`DELETE FROM \`${AUDIT_TABLE}\` WHERE module_table = ?`, [tableName]);
    }
}

module.exports = new AuditService();

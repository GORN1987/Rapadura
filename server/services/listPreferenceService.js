const { executeQuery } = require('../db');
const { t } = require('../i18n');

/*
 * Per-user list view preferences of a module: the columns the user shows, in their order
 * (chosen with the Columns picker and by dragging headers). Stored per user id, so they follow
 * the user across browsers and devices. No preference means the module's layout default applies
 * (the layout's "List View Columns", or every field when the layout sets none).
 */

const PREFERENCES_TABLE = 'user_list_preferences';

const validateIdentifier = (str) => typeof str === 'string' && /^[a-z0-9_]+$/i.test(str);

const parseColumns = (value) => {
    try {
        const parsed = typeof value === 'string' ? JSON.parse(value) : value;
        return Array.isArray(parsed) ? parsed.filter(validateIdentifier) : [];
    } catch (e) {
        return [];
    }
};

class ListPreferenceService {
    ensureTable() {
        return executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${PREFERENCES_TABLE}\` (
                user_id INT NOT NULL,
                module_table VARCHAR(100) NOT NULL,
                visible_columns TEXT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, module_table)
            )
        `);
    }

    async getPreferences(userId, tableName) {
        const rows = await executeQuery(
            `SELECT visible_columns FROM \`${PREFERENCES_TABLE}\` WHERE user_id = ? AND module_table = ?`,
            [userId, tableName]
        );
        return { visibleColumns: rows.length ? parseColumns(rows[0].visible_columns) : [] };
    }

    // An empty list removes the preference, so the list goes back to the layout default
    async saveVisibleColumns(userId, tableName, visibleColumns) {
        if (!Array.isArray(visibleColumns) || visibleColumns.length > 500 || !visibleColumns.every(validateIdentifier)) {
            throw new Error(t('Visible columns must be a list of column names.'));
        }

        if (!visibleColumns.length) {
            await executeQuery(`DELETE FROM \`${PREFERENCES_TABLE}\` WHERE user_id = ? AND module_table = ?`, [userId, tableName]);
            return;
        }

        await executeQuery(
            `INSERT INTO \`${PREFERENCES_TABLE}\` (user_id, module_table, visible_columns) VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE visible_columns = VALUES(visible_columns)`,
            [userId, tableName, JSON.stringify([...new Set(visibleColumns)])]
        );
    }

    deleteModulePreferences(tableName) {
        return executeQuery(`DELETE FROM \`${PREFERENCES_TABLE}\` WHERE module_table = ?`, [tableName]);
    }
}

module.exports = new ListPreferenceService();

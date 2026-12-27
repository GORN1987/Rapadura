const { executeQuery, listForeignKeys, dialect } = require('../db');
const crypto = require('crypto');
const teamService = require('./teamService');
const auditService = require('./auditService');
const { SYSTEM_FIELDS, SYSTEM_FIELD_NAMES, SYSTEM_FIELD_TYPE, isSystemField } = require('./systemFields');
const listPreferenceService = require('./listPreferenceService');
const templateService = require('./templateService');
const uploadService = require('./uploadService');
const valueListService = require('./valueListService');
const translationService = require('./translationService');
const moduleLogicService = require('./moduleLogicService');
const workflowService = require('./workflowService');
const { normalizeEmailValue } = require('./emailAddresses');
const { t } = require('../i18n');

const ALGORITHM = 'aes-256-gcm';
const RAW_KEY = process.env.ENCRYPTION_KEY || 'd6F3E0a4F1b2C3d4E5f6A7b8C9d0E1f2';
const ENCRYPTION_KEY = crypto.createHash('sha256').update(RAW_KEY).digest(); 
const IV_LENGTH = 12;

const validateIdentifier = (str) => typeof str === 'string' && /^[a-z0-9_]+$/i.test(str);

const VALID_TYPES = [
    'VARCHAR(255)', 'TEXT', 'INT', 'DECIMAL(10,2)', 'BOOLEAN', 
    'DATETIME', 'RELATIONSHIP', 'EMAIL', 'URL', 'PASSWORD', 'FILE', 'LIST'
];

const DATE_TYPES = ['DATETIME', 'DATE', 'TIMESTAMP'];

// FILE fields hold the link to a file uploaded to server/upload (/upload/<file name>), nothing else
const validateFileValue = (field, val) => {
    if (val === '' || val === null || val === undefined || uploadService.isFieldFilePath(val)) return;
    throw new Error(t('Invalid file for field "{field}": upload the file instead of typing its link.', { field }));
};

// LIST fields hold the key of one item of their value list
const validateListValue = (field, val, keys) => {
    if (val === '' || val === null || val === undefined || keys.includes(String(val))) return;
    throw new Error(t('Invalid value for field "{field}": "{val}" is not an item of its list.', { field, val }));
};

// The value list of a LIST field (null for other types); the list must exist
const resolveListId = async (field) => {
    if (field.type !== 'LIST') return null;
    const listId = Number(field.listId ?? field.list_id);
    if (!Number.isInteger(listId) || !(await valueListService.exists(listId))) {
        throw new Error(t('Choose the value list of the list field "{name}".', { name: field.name }));
    }
    return listId;
};

// Module icons are icon keys from the client's icon set (e.g. "Business"); empty means the default icon
const normalizeIcon = (icon) => {
    if (icon === undefined) return undefined;
    if (icon === null || icon === '') return null;
    if (typeof icon !== 'string' || !/^[A-Za-z0-9]{1,50}$/.test(icon)) throw new Error(t('Invalid module icon: "{icon}"', { icon }));
    return icon;
};

// Field names managed by the system: the virtual "teams" field of team-scoped modules
const isReservedField = (field) =>
    String(field?.name || '').trim().toLowerCase() === teamService.TEAMS_FIELD
    || field?.type === 'TEAMS'
    || Boolean(field?.isVirtual);

// Passwords are never audited, so their values can't end up in the audit log
const isAuditedField = (field) => Boolean(field?.isAudited ?? field?.is_audited) && field?.type !== 'PASSWORD';

// Password fields are write-only, so a blank value on update means "keep the stored password"
const isEmptyPassword = (val) => val === null || val === undefined || String(val).trim() === '';

// Pulls the "teams" selection (if sent) out of a record payload
const extractTeams = (recordData = {}) => {
    const key = Object.keys(recordData).find((k) => k.toLowerCase() === teamService.TEAMS_FIELD);
    if (key === undefined) return { teams: undefined, data: { ...recordData } };
    const { [key]: teams, ...data } = recordData;
    return { teams: Array.isArray(teams) ? teams : [], data };
};

// Convert incoming date strings (e.g. ISO "2026-07-31T04:46:00.000Z" or "2026-07-31T04:46")
// into Date objects so mysql2 formats them with the same timezone it uses when reading.
const normalizeDateValue = (val) => {
    if (val === '' || val === null || val === undefined || val instanceof Date) return val;
    const parsed = new Date(val);
    if (isNaN(parsed.getTime())) {
        throw new Error(t('Invalid date value: "{val}"', { val }));
    }
    return parsed;
};

class ModuleService {

    /**
     * Helper to encrypt a sensitive plaintext value using AES-256-GCM
     */
    encrypt(text) {
        if (text === null || text === undefined || text === '') return null;
        try {
            const iv = crypto.randomBytes(IV_LENGTH);
            const cipher = crypto.createCipheriv(ALGORITHM, ENCRYPTION_KEY, iv);
            
            let encrypted = cipher.update(String(text), 'utf8', 'hex');
            encrypted += cipher.final('hex');
            
            const authTag = cipher.getAuthTag().toString('hex');
            return `${iv.toString('hex')}:${authTag}:${encrypted}`;
        } catch (err) {
            console.error('Encryption failed:', err);
            throw new Error(t('Failed to encrypt sensitive field data.'));
        }
    }

    /**
     * Helper to decrypt an encrypted storage payload
     */
    decrypt(encryptedData) {
        if (!encryptedData || typeof encryptedData !== 'string') return encryptedData;
        
        const parts = encryptedData.split(':');
        if (parts.length !== 3) return encryptedData;

        const [ivHex, authTagHex, encryptedHex] = parts;

        try {
            const iv = Buffer.from(ivHex, 'hex');
            const authTag = Buffer.from(authTagHex, 'hex');
            const decipher = crypto.createDecipheriv(ALGORITHM, ENCRYPTION_KEY, iv);
            
            decipher.setAuthTag(authTag);
            
            let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
            decrypted += decipher.final('utf8');
            return decrypted;
        } catch (err) {
            console.error('Decryption failed, returning raw payload:', err.message);
            return encryptedData; 
        }
    }

    /**
     * Helper to flatten layout definitions and retrieve field config rules
     */
    extractLayoutFieldConfigs(layoutObj) {
        const fieldMap = new Map();
        if (!layoutObj) return fieldMap;

        const traverse = (node) => {
            if (!node) return;
            if (Array.isArray(node)) {
                node.forEach(traverse);
                return;
            }
            if (typeof node === 'object') {
                const fieldName = node.field || node.fieldName || node.name || node.id;
                if (fieldName && typeof fieldName === 'string') {
                    fieldMap.set(fieldName.toLowerCase(), {
                        defaultValue: node.defaultValue ?? node.default ?? null,
                        isReadOnly: node.isReadOnly ?? node.readOnly ?? node.disabled ?? false,
                        hidden: node.hidden ?? node.hide ?? false
                    });
                }
                
                ['children', 'components', 'fields', 'elements', 'sections', 'rows', 'cols', 'tabs', 'items'].forEach(key => {
                    if (node[key]) traverse(node[key]);
                });
            }
        };

        traverse(layoutObj);
        return fieldMap;
    }

    /**
     * Sanitizes and enforces stored registry_module_layouts options on input data
     */
    // ignoreReadOnly: keep values of read-only fields (changes made by workflows, not by users)
    async applyLayoutConstraints(tableName, recordData, isUpdate = false, { ignoreReadOnly = false } = {}) {
        const layoutObj = await this.getModuleLayout(tableName);
        if (!layoutObj) return { ...recordData };

        const layoutFields = this.extractLayoutFieldConfigs(layoutObj);
        const processedData = { ...recordData };

        for (const [fieldName, config] of layoutFields.entries()) {
            const originalKey = Object.keys(processedData).find(k => k.toLowerCase() === fieldName);

            // Apply default values on record creation if omitted
            if (!isUpdate && !config.isReadOnly) {
                if ((originalKey === undefined || processedData[originalKey] === null || processedData[originalKey] === '') && config.defaultValue !== null) {
                    processedData[originalKey || fieldName] = config.defaultValue;
                }
            }

            // Strip updates to read-only layout fields
            if (isUpdate && config.isReadOnly && !ignoreReadOnly && originalKey !== undefined) {
                delete processedData[originalKey];
            }
        }

        return processedData;
    }

    /**
     * Stores or updates the custom JSON layout design for a given module table
     */
    async saveModuleLayout(tableName, layoutObj) {
        if (!validateIdentifier(tableName)) {
            throw new Error(t('Invalid table parameter.'));
        }

        const layoutJsonString = typeof layoutObj === 'string' ? layoutObj : JSON.stringify(layoutObj);

        const sql = `
            INSERT INTO registry_module_layouts (module_table_name, layout_json)
            VALUES (?, ?)
            ON DUPLICATE KEY UPDATE layout_json = ?
        `;

        await executeQuery(sql, [tableName, layoutJsonString, layoutJsonString]);
        return true;
    }

    /**
     * Retrieves the custom layout for a module. Returns null if none is configured.
     */
    async getModuleLayout(tableName) {
        if (!validateIdentifier(tableName)) {
            throw new Error(t('Invalid table parameter.'));
        }

        const sql = `SELECT layout_json FROM registry_module_layouts WHERE module_table_name = ?`;
        const rows = await executeQuery(sql, [tableName]);

        if (!rows || rows.length === 0) {
            return null;
        }

        try {
            return typeof rows[0].layout_json === 'string' 
                ? JSON.parse(rows[0].layout_json) 
                : rows[0].layout_json;
        } catch (e) {
            console.error('Failed parsing layout JSON configuration from DB:', e);
            return null;
        }
    }

    /**
     * Helper to fetch valid column definitions assigned to a specific module table
     */
    async getRegisteredFieldsForTable(tableName) {
        const sql = `SELECT field_name, field_type, list_id FROM registry_module_fields WHERE module_table_name = ?`;
        return await executeQuery(sql, [tableName]);
    }

    getPhysicalType(type) {
        if (type === 'RELATIONSHIP') return 'INT';
        if (['EMAIL', 'URL', 'PASSWORD', 'FILE', 'LIST'].includes(type)) return 'VARCHAR(255)';
        return type;
    }

    async createModuleSchema(displayName, tableName, fields, icon = null) {
        if (!validateIdentifier(tableName)) {
            throw new Error(t('Invalid or unsafe module name layout.'));
        }

        const columnDefinitions = ['`id` INT AUTO_INCREMENT PRIMARY KEY'];
        const foreignKeys = [];
        const listIds = new Map();

        for (const field of fields) {
            const cleanedName = field.name.trim();
            if (!validateIdentifier(cleanedName)) {
                throw new Error(t('Unsafe field name detected: "{cleanedName}"', { cleanedName }));
            }
            if (isReservedField(field) || isSystemField(cleanedName)) {
                throw new Error(t('"{cleanedName}" is a reserved field name.', { cleanedName }));
            }
            if (!VALID_TYPES.includes(field.type)) {
                throw new Error(t('Unauthorized column data type selection: "{type}"', { type: field.type }));
            }
            listIds.set(field, await resolveListId(field));

            const nullConstraint = field.isRequired ? 'NOT NULL' : 'NULL';
            const physicalType = this.getPhysicalType(field.type);

            if (field.isRelationship || field.type === 'RELATIONSHIP') {
                if (!validateIdentifier(field.relatedTable)) {
                    throw new Error(t('Invalid related table destination: "{relatedTable}"', { relatedTable: field.relatedTable }));
                }
                // FIXED: Explicit space added around nullConstraint
                columnDefinitions.push(`\`${cleanedName}\` INT ${nullConstraint}`);
                foreignKeys.push(`CONSTRAINT \`fk_${tableName}_${cleanedName}\` FOREIGN KEY (\`${cleanedName}\`) REFERENCES \`${field.relatedTable}\`(\`id\`) ON DELETE SET NULL`);
            } else {
                columnDefinitions.push(`\`${cleanedName}\` ${physicalType} ${nullConstraint}`);
            }
        }

        // Out-of-the-box date fields, filled by the database
        Object.entries(SYSTEM_FIELDS).forEach(([name, definition]) => columnDefinitions.push(`\`${name}\` ${definition}`));
        const allDefinitions = [...columnDefinitions, ...foreignKeys];
        
        const createTableSql = `CREATE TABLE \`${tableName}\` (${allDefinitions.join(', ')});`;
        const registrySql = `INSERT INTO registry_modules (display_name, table_name, icon) VALUES (?, ?, ?)`;
        const moduleIcon = normalizeIcon(icon) ?? null;

        await executeQuery(createTableSql);
        await executeQuery(registrySql, [displayName.trim(), tableName, moduleIcon]);

        for (const field of fields) {
            const showInList = field.showInList ?? field.show_in_list ?? field.in_list_view ?? true;
            const insertFieldSql = `
                INSERT INTO registry_module_fields 
                (module_table_name, field_name, field_type, related_table, is_required, is_read_only, show_in_list, is_audited, list_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `;
            await executeQuery(insertFieldSql, [
                tableName, 
                field.name.trim(), 
                field.type,
                (field.type === 'RELATIONSHIP' || field.isRelationship) ? field.relatedTable : null,
                field.isRequired ? 1 : 0,
                field.isReadOnly ? 1 : 0,
                showInList ? 1 : 0,
                isAuditedField(field) ? 1 : 0,
                listIds.get(field)
            ]);
        }
        await this.registerSystemFields(tableName);

        return true;
    }

    /**
     * Registers the out-of-the-box date fields of a module (read-only; the columns must exist).
     * Returns how many were newly registered.
     */
    async registerSystemFields(tableName) {
        let added = 0;
        for (const name of SYSTEM_FIELD_NAMES) {
            const result = await executeQuery(
                `INSERT IGNORE INTO registry_module_fields
                 (module_table_name, field_name, field_type, related_table, is_required, is_read_only, show_in_list, is_audited)
                 VALUES (?, ?, ?, NULL, 0, 1, 1, 0)`,
                [tableName, name, SYSTEM_FIELD_TYPE]
            );
            added += result.affectedRows;
        }
        // Whatever was registered before, these are never editable
        await executeQuery(
            'UPDATE registry_module_fields SET is_read_only = 1, is_required = 0, field_type = ? WHERE module_table_name = ? AND LOWER(field_name) IN (?)',
            [SYSTEM_FIELD_TYPE, tableName, SYSTEM_FIELD_NAMES]
        );
        return added;
    }

    /**
     * Pass `{ user }` to restrict the rows to the records that user may access through their teams.
     */
    async getModuleDataAndSchema(tableName, filters = [], { user } = {}) {
        if (!validateIdentifier(tableName)) {
            throw new Error(t('Invalid table identifier.'));
        }

        // Fetch custom layout configuration
        const layout = await this.getModuleLayout(tableName);

        const metadataSql = `
            SELECT field_name as name, field_type as type, related_table as relatedTable, 
                   is_required as isRequired, is_read_only as isReadOnly, show_in_list as showInList,
                   is_audited as isAudited, list_id as listId
            FROM registry_module_fields
            WHERE module_table_name = ?
            ORDER BY CASE WHEN LOWER(field_name) IN (?) THEN 1 ELSE 0 END, id
        `;
        // Out-of-the-box date fields always come after the module's own fields
        const registeredFields = await executeQuery(metadataSql, [tableName, SYSTEM_FIELD_NAMES]);

        const listItems = await valueListService.getItems(
            registeredFields.filter((field) => field.type === 'LIST').map((field) => field.listId)
        );

        const columns = registeredFields.map(field => ({
            ...(field.type === 'LIST' && {
                listId: field.listId,
                // Rendered as a select by the record forms; values are the item keys
                options: (listItems.get(field.listId) || []).map(({ key, label }) => ({ value: key, label }))
            }),
            name: field.name,
            type: field.type, 
            isRelationship: field.type === 'RELATIONSHIP',
            relatedTable: field.relatedTable,
            isRequired: field.isRequired === 1,
            isReadOnly: field.isReadOnly === 1,
            isAudited: field.isAudited === 1,
            showInList: field.showInList !== undefined ? field.showInList === 1 : true
        }));

        columns.unshift({ 
            name: 'id', 
            type: 'INT', 
            isRelationship: false, 
            relatedTable: null, 
            isRequired: true, 
            isReadOnly: true,
            showInList: true 
        });

        let dataSql = `SELECT * FROM \`${tableName}\``;
        const whereClauses = [];
        const queryValues = [];
        const validColumnNames = registeredFields.map(f => f.name.toLowerCase());
        validColumnNames.push('id');

        const passwordFields = registeredFields.filter(f => f.type === 'PASSWORD').map(f => f.name.toLowerCase());

        if (Array.isArray(filters) && filters.length > 0) {
            const ALLOWED_OPERATORS = ['=', '!=', '>', '<', 'LIKE', 'IN', 'EQUALS', 'CONTAINS'];

            for (const f of filters) {
                if (!f || typeof f !== 'object') continue;

                const rawColumn = f.field || f.column || f.name || '';
                const rawOperator = f.operator || f.op || '=';

                const columnClean = String(rawColumn).trim().toLowerCase();
                let opClean = String(rawOperator).trim().toUpperCase();

                if (opClean === 'EQUALS') opClean = '=';
                if (opClean === 'CONTAINS') opClean = 'LIKE';

                if (!columnClean || !validColumnNames.includes(columnClean)) continue; 
                if (!ALLOWED_OPERATORS.includes(opClean)) continue;

                let targetValue = f.value !== undefined ? f.value : f.val;
                if (targetValue === undefined || targetValue === null) continue;

                if (passwordFields.includes(columnClean) && opClean === '=') {
                    targetValue = this.encrypt(String(targetValue));
                }

                if (opClean === 'IN') {
                    let valuesArray = Array.isArray(targetValue) 
                        ? targetValue 
                        : String(targetValue).split(',').map(v => v.trim());
                    
                    if (valuesArray.length === 0) continue;

                    const placeholders = valuesArray.map(() => '?').join(', ');
                    whereClauses.push(`\`${columnClean}\` IN (${placeholders})`);
                    queryValues.push(...valuesArray);
                } else {
                    whereClauses.push(`\`${columnClean}\` ${opClean} ?`);
                    const processedValue = opClean === 'LIKE' ? `%${targetValue}%` : targetValue;
                    queryValues.push(processedValue);
                }
            }
        }

        if (user) {
            const accessFilter = await teamService.buildAccessFilter(tableName, user);
            if (accessFilter) {
                whereClauses.push(accessFilter.sql);
                queryValues.push(...accessFilter.params);
            }
        }

        if (whereClauses.length > 0) {
            dataSql += ` WHERE ${whereClauses.join(' AND ')}`;
        }
        dataSql += ` ORDER BY id DESC;`;

        const rows = await executeQuery(dataSql, queryValues);

        // Password values are write-only: they never leave the server, and a blank value on save keeps
        // the stored one (sending them out also let a save re-encrypt an undecryptable value)
        if (passwordFields.length > 0 && Array.isArray(rows)) {
            for (const row of rows) {
                for (const key of Object.keys(row)) {
                    if (passwordFields.includes(key.toLowerCase())) row[key] = null;
                }
            }
        }

        if (await teamService.isTeamScoped(tableName)) {
            columns.push(teamService.getTeamsColumn());
            const teamsById = await teamService.getRecordTeams(tableName, rows.map((row) => row.id));
            rows.forEach((row) => { row[teamService.TEAMS_FIELD] = teamsById.get(row.id) || []; });
        }

        return { layout, columns, rows };
    }

    async updateModuleSchema(displayName, tableName, submittedFields, icon) {
        if (!validateIdentifier(tableName)) {
            throw new Error(t('Invalid table identifier parameters.'));
        }
        const moduleIcon = normalizeIcon(icon);

        // The virtual teams field is managed by the system, never stored as a column
        const fields = submittedFields.filter((field) => !isReservedField(field) && !isSystemField(field.name));
        // Checked before anything changes, so a missing list leaves the module as it was
        const listIds = new Map();
        for (const field of fields) listIds.set(field, await resolveListId(field));

        const physicalColumnsRows = await executeQuery(
            'SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
            [tableName]
        );
        const existingPhysicalColumns = physicalColumnsRows.map(row => row.COLUMN_NAME.toLowerCase());

        // The out-of-the-box date fields stay registered as they are
        await executeQuery(
            'DELETE FROM registry_module_fields WHERE module_table_name = ? AND LOWER(field_name) NOT IN (?)',
            [tableName, SYSTEM_FIELD_NAMES]
        );

        const alterQueries = [];
        const foreignKeysToCreate = [];

        for (const field of fields) {
            const cleanedName = field.name.trim();
            const lowerCleanedName = cleanedName.toLowerCase();
            const isRel = field.type === 'RELATIONSHIP' || field.isRelationship;
            
            const columnTypeString = this.getPhysicalType(field.type);
            const nullConstraint = field.isRequired ? 'NOT NULL' : 'NULL';
            const showInList = field.showInList ?? field.show_in_list ?? field.in_list_view ?? true;

            if (!validateIdentifier(cleanedName)) {
                throw new Error(t('Unsafe field name detected: "{cleanedName}"', { cleanedName }));
            }

            const insertFieldSql = `
                INSERT INTO registry_module_fields 
                (module_table_name, field_name, field_type, related_table, is_required, is_read_only, show_in_list, is_audited, list_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            `;
            await executeQuery(insertFieldSql, [
                tableName, 
                cleanedName, 
                field.type,
                isRel ? field.relatedTable : null,
                field.isRequired ? 1 : 0,
                field.isReadOnly ? 1 : 0,
                showInList ? 1 : 0,
                isAuditedField(field) ? 1 : 0,
                listIds.get(field)
            ]);

            if (lowerCleanedName === 'id') continue;

            // FIXED: Added spaces between column types and null constraints in ALTER statements
            if (existingPhysicalColumns.includes(lowerCleanedName)) {
                alterQueries.push(`MODIFY \`${cleanedName}\` ${columnTypeString} ${nullConstraint}`);
            } else {
                alterQueries.push(`ADD \`${cleanedName}\` ${columnTypeString} ${nullConstraint}`);
                
                if (isRel && field.relatedTable) {
                    if (!validateIdentifier(field.relatedTable)) {
                        throw new Error(t('Invalid related table destination: "{relatedTable}"', { relatedTable: field.relatedTable }));
                    }
                    foreignKeysToCreate.push(
                        `ADD CONSTRAINT \`fk_${tableName}_${cleanedName}_${Date.now()}\` FOREIGN KEY (\`${cleanedName}\`) REFERENCES \`${field.relatedTable}\`(\`id\`) ON DELETE SET NULL`
                    );
                }
            }
        }

        if (alterQueries.length > 0) {
            const alterTableSql = `ALTER TABLE \`${tableName}\` ${alterQueries.join(', ')};`;
            await executeQuery(alterTableSql);
        }

        if (foreignKeysToCreate.length > 0) {
            const alterFkSql = `ALTER TABLE \`${tableName}\` ${foreignKeysToCreate.join(', ')};`;
            await executeQuery(alterFkSql);
        }

        await executeQuery('UPDATE registry_modules SET display_name = ? WHERE table_name = ?', [displayName.trim(), tableName]);
        if (moduleIcon !== undefined) {
            await executeQuery('UPDATE registry_modules SET icon = ? WHERE table_name = ?', [moduleIcon, tableName]);
        }
        return true;
    }

    /**
     * Drops a non-system module: its table, registry entries (fields and layout cascade),
     * record teams, permissions, saved reports and dashlets. Relationships must be removed first
     * (relationshipService.deleteRelationship); leftover foreign keys pointing at the table are dropped.
     */
    async deleteModuleSchema(tableName) {
        if (!validateIdentifier(tableName)) throw new Error(t('Invalid table identifier.'));

        const modules = await executeQuery('SELECT is_system FROM registry_modules WHERE table_name = ?', [tableName]);
        if (!modules.length) throw new Error(t('Module "{tableName}" does not exist.', { tableName }));
        if (modules[0].is_system) throw new Error(t('System modules cannot be deleted.'));

        const inboundKeys = await listForeignKeys({ referencedTable: tableName, excludeTable: tableName });
        for (const { tableName: owner, name } of inboundKeys) {
            await executeQuery(`ALTER TABLE \`${owner}\` DROP FOREIGN KEY \`${name}\`;`);
        }

        await executeQuery(`DROP TABLE IF EXISTS \`${tableName}\`;`);
        await executeQuery('DELETE FROM registry_module_fields WHERE module_table_name = ? OR related_table = ?', [tableName, tableName]);
        await executeQuery('DELETE FROM registry_module_layouts WHERE module_table_name = ?', [tableName]);
        await executeQuery('DELETE FROM registry_modules WHERE table_name = ?', [tableName]);
        await executeQuery('DELETE FROM record_teams WHERE module_table = ?', [tableName]);
        await auditService.deleteModuleAudit(tableName);
        await listPreferenceService.deleteModulePreferences(tableName);
        await executeQuery('DELETE FROM user_permissions WHERE module_name = ?', [tableName]);
        await executeQuery('DELETE FROM saved_reports WHERE module_name = ?', [tableName]);
        await templateService.deleteModuleTemplates(tableName);
        await workflowService.deleteModuleWorkflows(tableName);
        await translationService.deleteModuleCaptions(tableName);

        const dashboards = await executeQuery('SELECT id, dashlets_config FROM user_dashboards');
        for (const dashboard of dashboards) {
            let dashlets;
            try {
                dashlets = JSON.parse(dashboard.dashlets_config || '[]');
            } catch (e) {
                continue;
            }
            if (!Array.isArray(dashlets)) continue;
            const remaining = dashlets.filter((dashlet) => dashlet?.module !== tableName);
            if (remaining.length !== dashlets.length) {
                await executeQuery('UPDATE user_dashboards SET dashlets_config = ? WHERE id = ?', [JSON.stringify(remaining), dashboard.id]);
            }
        }

        return true;
    }

    async getAllModules() {
        return await executeQuery('SELECT display_name, table_name, is_system, icon, capture_config FROM registry_modules ORDER BY display_name ASC');
    }

    async deleteModuleRecord(tableName, recordId) {
        if (!validateIdentifier(tableName)) throw new Error(t('Invalid table.'));
        if (!Number.isInteger(Number(recordId))) throw new Error(t('Record ID must be an integer.'));

        if (tableName === teamService.TEAMS_TABLE && Number(recordId) === await teamService.getGlobalTeamId()) {
            throw new Error(t('The Global team cannot be deleted.'));
        }

        if (dialect === 'mssql') await this.releaseLinksTo(tableName, Number(recordId));
        const result = await executeQuery(`DELETE FROM \`${tableName}\` WHERE id = ?;`, [recordId]);
        await teamService.deleteRecordTeams(tableName, Number(recordId));
        await auditService.deleteRecordAudit(tableName, Number(recordId));
        return result;
    }

    /*
     * What the foreign keys' ON DELETE actions do in MySQL: clears the link fields pointing at the record
     * and removes its many-to-many links. SQL Server refuses those actions on cyclic or doubled paths
     * (e.g. users.reports_to -> users), so its keys may not carry them.
     */
    async releaseLinksTo(tableName, recordId) {
        const linkFields = await executeQuery(
            `SELECT module_table_name AS ownerTable, field_name AS field FROM registry_module_fields
             WHERE related_table = ? AND field_type = 'RELATIONSHIP'`,
            [tableName]
        );
        for (const { ownerTable, field } of linkFields) {
            if (!validateIdentifier(ownerTable) || !validateIdentifier(field)) continue;
            await executeQuery(`UPDATE \`${ownerTable}\` SET \`${field}\` = NULL WHERE \`${field}\` = ?`, [recordId]);
        }

        const joinTables = await executeQuery(
            `SELECT join_table, primary_table, related_table FROM registry_relationships
             WHERE rel_type = 'many_to_many' AND join_table IS NOT NULL AND (primary_table = ? OR related_table = ?)`,
            [tableName, tableName]
        );
        for (const rel of joinTables) {
            if (!validateIdentifier(rel.join_table)) continue;
            if (rel.primary_table === tableName) await executeQuery(`DELETE FROM \`${rel.join_table}\` WHERE lhs_id = ?`, [recordId]);
            if (rel.related_table === tableName) await executeQuery(`DELETE FROM \`${rel.join_table}\` WHERE rhs_id = ?`, [recordId]);
        }
    }

    // Applies the teams selection of a saved record (records without teams go to Global)
    async saveRecordTeams(tableName, recordId, teams, isNewRecord) {
        if (!(await teamService.isTeamScoped(tableName))) return;
        if (teams !== undefined || isNewRecord) {
            await teamService.setRecordTeams(tableName, Number(recordId), teams || []);
        }
    }

    // The record row as stored, for module logic hooks (null when missing)
    async getRecordRow(tableName, recordId) {
        const rows = await executeQuery(`SELECT * FROM \`${tableName}\` WHERE id = ?`, [recordId]);
        return rows[0] || null;
    }

    /*
     * Options: user (who saves), skipWorkflows (don't run the module's workflows).
     * The result carries workflowMessages: messages of the workflows to show the user.
     */
    async insertModuleRecord(tableName, rawRecordData, { user, skipWorkflows = false } = {}) {
        if (!validateIdentifier(tableName)) throw new Error(t('Unsafe table identifier.'));

        const { teams, data: submittedData } = extractTeams(rawRecordData);
        const recordData = await this.applyLayoutConstraints(tableName, submittedData, false);
        // Custom module logic (server/moduleLogic) may change the values or reject the record
        await moduleLogicService.runBefore('beforeCreate', { tableName, recordId: null, data: recordData, before: null, user });
        const registeredFields = await this.getRegisteredFieldsForTable(tableName);
        const registeredFieldNames = registeredFields.map(f => f.field_name.toLowerCase());

        const fields = Object.keys(recordData).filter(f => {
            const lower = f.toLowerCase();
            return lower !== 'id' && !isSystemField(lower) && registeredFieldNames.includes(lower);
        });

        if (fields.length === 0) {
            throw new Error(t('Cannot insert record: No valid columns matching module schema were provided.'));
        }

        for (const field of fields) {
            if (!validateIdentifier(field)) throw new Error(t('Unsafe column injection: "{field}"', { field }));
        }

        const passwordFields = registeredFields.filter(f => f.field_type === 'PASSWORD').map(f => f.field_name.toLowerCase());
        const dateFields = registeredFields.filter(f => DATE_TYPES.includes(String(f.field_type).toUpperCase())).map(f => f.field_name.toLowerCase());
        const fileFields = registeredFields.filter(f => f.field_type === 'FILE').map(f => f.field_name.toLowerCase());
        const emailFields = registeredFields.filter(f => f.field_type === 'EMAIL').map(f => f.field_name.toLowerCase());
        const listFields = registeredFields.filter(f => f.field_type === 'LIST');
        const listItems = await valueListService.getItems(listFields.map(f => f.list_id));
        const listKeysByField = new Map(listFields.map(f => [
            f.field_name.toLowerCase(), (listItems.get(f.list_id) || []).map(item => item.key)
        ]));
        const finalRecordData = { ...recordData };

        for (const field of fields) {
            if (passwordFields.includes(field.toLowerCase()) && finalRecordData[field]) {
                finalRecordData[field] = this.encrypt(finalRecordData[field]);
            }
            if (dateFields.includes(field.toLowerCase())) {
                finalRecordData[field] = normalizeDateValue(finalRecordData[field]);
            }
            if (fileFields.includes(field.toLowerCase())) {
                validateFileValue(field, finalRecordData[field]);
            }
            if (emailFields.includes(field.toLowerCase())) {
                finalRecordData[field] = normalizeEmailValue(field, finalRecordData[field]);
            }
            if (listKeysByField.has(field.toLowerCase())) {
                validateListValue(field, finalRecordData[field], listKeysByField.get(field.toLowerCase()));
            }
        }

        const columnsString = fields.map(field => `\`${field}\``).join(', ');
        const placeholders = fields.map(() => '?').join(', ');
        const values = fields.map(field => {
            const val = finalRecordData[field];
            return (val === '' || val === undefined) ? null : val;
        });

        const result = await executeQuery(`INSERT INTO \`${tableName}\` (${columnsString}) VALUES (${placeholders});`, values);

        await this.saveRecordTeams(tableName, result.insertId, teams, true);
        if (tableName === 'users') await teamService.addUserToGlobalTeam(result.insertId);

        if (moduleLogicService.hasHandlers(tableName, ['afterCreate'])) {
            const after = await this.getRecordRow(tableName, result.insertId);
            moduleLogicService.runAfter('afterCreate', { tableName, recordId: result.insertId, before: null, after, user });
        }

        result.workflowMessages = await this.runWorkflows('create', tableName, result.insertId, null, user, skipWorkflows);
        return result;
    }

    /*
     * Options: user (who saves), skipWorkflows (don't run the module's workflows: used by workflows'
     * own changes), ignoreReadOnly (also write fields the layout makes read-only).
     * The result carries workflowMessages: messages of the workflows to show the user.
     */
    async updateModuleRecord(tableName, recordId, rawRecordData, { user, skipWorkflows = false, ignoreReadOnly = false } = {}) {
        if (!validateIdentifier(tableName)) throw new Error(t('Unsafe table identifier.'));
        if (!Number.isInteger(Number(recordId))) throw new Error(t('Record ID must be an integer.'));

        const { teams, data: submittedData } = extractTeams(rawRecordData);
        const recordData = await this.applyLayoutConstraints(tableName, submittedData, true, { ignoreReadOnly });

        // Custom module logic (server/moduleLogic) and workflows compare the record before and after
        // the save; module logic may change the submitted values or reject the update
        const hasLogic = moduleLogicService.hasHandlers(tableName, ['beforeUpdate', 'afterUpdate']);
        const hasWorkflows = !skipWorkflows && (await workflowService.getEnabled(tableName)).length > 0;
        const before = hasLogic || hasWorkflows ? await this.getRecordRow(tableName, recordId) : null;
        if (before && hasLogic) {
            await moduleLogicService.runBefore('beforeUpdate', { tableName, recordId: Number(recordId), data: recordData, before, user });
        }

        const registeredFields = await this.getRegisteredFieldsForTable(tableName);
        const registeredFieldNames = registeredFields.map(f => f.field_name.toLowerCase());
        const passwordFields = registeredFields.filter(f => f.field_type === 'PASSWORD').map(f => f.field_name.toLowerCase());

        // A blank password keeps the stored one (password values are never sent to the client)
        const fields = Object.keys(recordData).filter(f => {
            const lower = f.toLowerCase();
            if (passwordFields.includes(lower) && isEmptyPassword(recordData[f])) return false;
            return lower !== 'id' && !isSystemField(lower) && registeredFieldNames.includes(lower);
        });

        // Only the teams changed (e.g. inline edit of the teams cell)
        if (fields.length === 0 && teams !== undefined) {
            await this.saveRecordTeams(tableName, recordId, teams, false);
            // Teams live outside the record row, so the row's "on update" doesn't fire
            await executeQuery(`UPDATE \`${tableName}\` SET date_modified = CURRENT_TIMESTAMP WHERE id = ?`, [recordId]);
            const workflowMessages = await this.runWorkflows('update', tableName, Number(recordId), before, user, !hasWorkflows);
            return { affectedRows: 1, workflowMessages };
        }

        if (fields.length === 0) {
            throw new Error(t('Cannot update record: No valid columns matching module schema were provided.'));
        }

        for (const field of fields) {
            if (!validateIdentifier(field)) throw new Error(t('Unsafe column injection: "{field}"', { field }));
        }

        const dateFields = registeredFields.filter(f => DATE_TYPES.includes(String(f.field_type).toUpperCase())).map(f => f.field_name.toLowerCase());
        const fileFields = registeredFields.filter(f => f.field_type === 'FILE').map(f => f.field_name.toLowerCase());
        const emailFields = registeredFields.filter(f => f.field_type === 'EMAIL').map(f => f.field_name.toLowerCase());
        const listFields = registeredFields.filter(f => f.field_type === 'LIST');
        const listItems = await valueListService.getItems(listFields.map(f => f.list_id));
        const listKeysByField = new Map(listFields.map(f => [
            f.field_name.toLowerCase(), (listItems.get(f.list_id) || []).map(item => item.key)
        ]));
        const finalRecordData = { ...recordData };

        for (const field of fields) {
            if (passwordFields.includes(field.toLowerCase()) && finalRecordData[field]) {
                finalRecordData[field] = this.encrypt(finalRecordData[field]);
            }
            if (dateFields.includes(field.toLowerCase())) {
                finalRecordData[field] = normalizeDateValue(finalRecordData[field]);
            }
            if (fileFields.includes(field.toLowerCase())) {
                validateFileValue(field, finalRecordData[field]);
            }
            if (emailFields.includes(field.toLowerCase())) {
                finalRecordData[field] = normalizeEmailValue(field, finalRecordData[field]);
            }
            if (listKeysByField.has(field.toLowerCase())) {
                validateListValue(field, finalRecordData[field], listKeysByField.get(field.toLowerCase()));
            }
        }

        const setString = fields.map(field => `\`${field}\` = ?`).join(', ');
        const values = fields.map(field => {
            const val = finalRecordData[field];
            return (val === '' || val === undefined) ? null : val;
        });
        values.push(recordId);

        // Audited fields changed by this update are written to the record audit log
        const result = await auditService.trackChanges(tableName, [Number(recordId)], user, () => (
            executeQuery(`UPDATE \`${tableName}\` SET ${setString} WHERE id = ?;`, values)
        ));
        await this.saveRecordTeams(tableName, recordId, teams, false);

        if (before && hasLogic) {
            const after = await this.getRecordRow(tableName, recordId);
            moduleLogicService.runAfter('afterUpdate', { tableName, recordId: Number(recordId), before, after, user });
        }
        result.workflowMessages = await this.runWorkflows('update', tableName, Number(recordId), before, user, !hasWorkflows);
        return result;
    }

    // Runs the module's workflows on a saved record; resolves to the messages to show the user
    async runWorkflows(event, tableName, recordId, before, user, skip = false) {
        if (skip) return [];
        try {
            if (!(await workflowService.getEnabled(tableName)).length) return [];
            const after = await this.getRecordRow(tableName, recordId);
            if (!after) return [];
            return await workflowService.run({ event, tableName, recordId: Number(recordId), before, after, user });
        } catch (err) {
            console.error(`Workflows of ${tableName} #${recordId} failed:`, err);
            return [];
        }
    }
}

module.exports = new ModuleService();
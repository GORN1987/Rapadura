const moduleService = require('../services/moduleService');
const permissionService = require('../services/permissionService');
const teamService = require('../services/teamService');
const auditService = require('../services/auditService');
const listPreferenceService = require('../services/listPreferenceService');
const uploadService = require('../services/uploadService');
const workflowService = require('../services/workflowService');
const moduleCaptureService = require('../services/moduleCaptureService');
const { executeQuery } = require('../db');
const { fieldLabel, getLanguage, listItemLabel, moduleLabel, t } = require('../i18n');

// Only admins may grant or revoke admin rights, even when they can edit user records
const stripAdminOnlyFields = (req) => {
    const { tableName } = req.params;
    if (tableName !== 'users' || teamService.isAdminUser(req.user) || !req.body) return req.body;
    return Object.fromEntries(Object.entries(req.body).filter(([key]) => key.toLowerCase() !== 'is_admin'));
};

// Non-admins may only change records that share a team with them; others look like missing records
const ensureRecordAccess = async (req, res) => {
    const { tableName, id } = req.params;
    if (!sanitizeIdentifier(tableName) || !Number.isInteger(Number(id))) {
        res.status(400).json({ success: false, message: t('Invalid record reference.') });
        return false;
    }
    if (!(await teamService.canAccessRecord(tableName, Number(id), req.user))) {
        res.status(404).json({ success: false, message: t('Record not found or not accessible to your teams.') });
        return false;
    }
    return true;
};

// Identifier sanitizer to prevent SQL injection while allowing safe standard column names
const sanitizeIdentifier = (identifier) => {
    if (typeof identifier !== 'string') return null;
    const trimmed = identifier.trim();
    return /^[a-zA-Z0-9_]+$/.test(trimmed) ? trimmed : null;
};

// Helper to safely parse stringified array payloads or JSON parameters
const parseArrayData = (data) => {
    if (!data) return [];
    if (Array.isArray(data)) return data;
    if (typeof data === 'object') return [data];
    if (typeof data === 'string') {
        try {
            let parsed = JSON.parse(data);
            if (typeof parsed === 'string') parsed = JSON.parse(parsed);
            return Array.isArray(parsed) ? parsed : (typeof parsed === 'object' ? [parsed] : []);
        } catch (e) {
            return [];
        }
    }
    return [];
};

class ModuleController {
    constructor() {
        // Auto-bind class methods to retain 'this' context when used as Express route callbacks
        const methodNames = Object.getOwnPropertyNames(ModuleController.prototype);
        for (const name of methodNames) {
            if (name !== 'constructor' && typeof this[name] === 'function') {
                this[name] = this[name].bind(this);
            }
        }
    }

    /**
     * Normalizes visibility flags across various frontend schema expectations
     */
    static normalizeColumnFlags(columns) {
        if (!Array.isArray(columns)) return [];

        return columns.map(col => {
            const isHidden = col.is_hidden === true || col.is_hidden === 1 || col.isHidden === true;
            const explicitVis = col.showInList ?? col.show_in_list ?? col.in_list_view ?? col.inListView ?? col.visible;
            const isVisible = isHidden ? false : (explicitVis !== undefined ? Boolean(explicitVis) : true);

            return {
                ...col,
                showInList: isVisible,
                show_in_list: isVisible,
                inListView: isVisible,
                in_list_view: isVisible,
                visible: isVisible,
                is_hidden: !isVisible,
                isHidden: !isVisible
            };
        });
    }

    /**
     * Maps essential UI key aliases (field, accessorKey, headerName, etc.) to columns
     * preventing fallback captions like "col 1", "col 2".
     */
    static formatColumnsForUI(columns, tableName) {
        const normalized = ModuleController.normalizeColumnFlags(columns);

        return normalized.map(col => {
            const rawName = col.name || col.field || col.Field || col.column_name || '';

            // Caption in the user's language (without a translation, "test_date" -> "Test Date")
            const humanizedLabel = rawName ? fieldLabel(tableName, rawName) : t('Unnamed Column');

            return {
                ...col,
                ...(Array.isArray(col.options) && {
                    options: col.options.map((option) => ({ ...option, label: listItemLabel(col.listId, option.value, option.label) }))
                }),
                name: rawName,
                field: rawName,
                key: rawName,
                accessorKey: rawName,
                dataIndex: rawName,

                label: humanizedLabel,
                header: humanizedLabel,
                headerName: humanizedLabel,
                title: humanizedLabel,
                displayName: humanizedLabel,

                searchable: col.searchable !== undefined ? col.searchable : true,
                filterable: col.filterable !== undefined ? col.filterable : true,
                sortable: col.sortable !== undefined ? col.sortable : true
            };
        });
    }

    async getUserPermissions(userId) {
        try {
            const query = `
                SELECT module_name, can_view, can_create, can_edit, can_delete 
                FROM user_permissions 
                WHERE user_id = ?
            `;
            const rows = await executeQuery(query, [userId]);
            const permissions = [];

            for (const row of rows) {
                const moduleName = (row.module_name || '').toLowerCase();
                if (row.can_view) permissions.push(`${moduleName}:read`);
                if (row.can_create) permissions.push(`${moduleName}:create`);
                if (row.can_edit) permissions.push(`${moduleName}:update`);
                if (row.can_delete) permissions.push(`${moduleName}:delete`);
            }

            return permissions;
        } catch (err) {
            console.error('Error fetching user permissions:', err);
            return [];
        }
    }

    async updateUserPermissions(req, res) {
        try {
            const { userId } = req.params;
            const { permissions } = req.body;

            if (!userId) {
                return res.status(400).json({ success: false, message: t('User ID is required.') });
            }

            if (!Array.isArray(permissions)) {
                return res.status(400).json({ success: false, message: t('Permissions payload must be an array.') });
            }

            await permissionService.updateUserPermissions(userId, permissions);

            return res.json({
                success: true,
                message: t('Permissions updated successfully.')
            });
        } catch (error) {
            console.error('Error in updateUserPermissions:', error);
            return res.status(500).json({
                success: false,
                message: t('Failed to update permissions.'),
                error: error.message
            });
        }
    }

    async createDynamicTable(req, res) {
        const { displayName, tableName, fields, icon, capture } = req.body;

        if (!displayName || !tableName || !fields || !Array.isArray(fields) || fields.length === 0) {
            return res.status(400).json({ success: false, message: t('Missing module configuration schema properties.') });
        }

        try {
            await moduleService.createModuleSchema(displayName, tableName, fields, icon);
            if (capture !== undefined) await moduleCaptureService.saveConfig(tableName, capture);
            return res.json({ success: true, message: t('Table deployed successfully.') });
        } catch (error) {
            console.error('Module Generation Failure:', error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    async updateModuleSchema(req, res) {
        const { displayName, tableName, fields, icon, capture } = req.body;

        if (!displayName || !tableName || !fields || !Array.isArray(fields) || fields.length === 0) {
            return res.status(400).json({
                success: false,
                message: t('Missing updated module structural schema configurations.')
            });
        }

        try {
            await moduleService.updateModuleSchema(displayName, tableName, fields, icon);
            if (capture !== undefined) await moduleCaptureService.saveConfig(tableName, capture);
            return res.json({
                success: true,
                message: t('Module schema definitions altered successfully.')
            });
        } catch (error) {
            console.error(`Module schema structural mutation crash on table "${tableName}":`, error);
            return res.status(500).json({
                success: false,
                message: error.message || t('System engine migration error.')
            });
        }
    }

    async updateModuleRecord(req, res) {
        const { tableName, id } = req.params;
        const recordData = stripAdminOnlyFields(req);

        try {
            if (!(await ensureRecordAccess(req, res))) return undefined;
            const result = await moduleService.updateModuleRecord(tableName, id, recordData, { user: req.user });
            // Messages of the module's workflows, shown to the user
            return res.json({ success: true, message: t('Dynamic engine data matrix row updated successfully.'), workflowMessages: result?.workflowMessages || [] });
        } catch (error) {
            console.error(`Dynamic record adjustment failure on "${tableName}" for ID ${id}:`, error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    async getModuleContent(req, res) {
        const { tableName } = req.params;
        try {
            // Extracts and normalizes filters array from query params strictly as an array
            const rawFilters = req.query.filters || req.query.query || req.query.search;
            const parsedFilters = parseArrayData(rawFilters);

            const payload = await moduleService.getModuleDataAndSchema(tableName, parsedFilters, { user: req.user });

            let formattedColumns = [];
            if (payload && Array.isArray(payload.columns)) {
                formattedColumns = ModuleController.formatColumnsForUI(payload.columns, tableName);
            }

            const rowsData = payload?.rows || payload?.data || [];

            return res.json({
                success: true,
                columns: formattedColumns,
                rows: rowsData,
                data: rowsData,
                meta: {
                    totalRows: rowsData.length,
                    searchable: true,
                    filterable: true,
                    tableName
                }
            });
        } catch (error) {
            console.error(`Failed loading dynamic data for ${tableName}:`, error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    async getModules(req, res) {
        try {
            const modules = (await moduleService.getAllModules()).map(({ capture_config: captureConfig, ...module }) => ({
                ...module,
                // Filling records from a picture or PDF, set in the Module Builder
                capture: moduleCaptureService.parseConfig(captureConfig),
                display_name: moduleLabel(module.table_name, module.display_name),
                // Name as typed in the Module Builder, before translation
                source_name: module.display_name
            }));
            modules.sort((a, b) => a.display_name.localeCompare(b.display_name, getLanguage()));
            return res.json({ success: true, modules });
        } catch (error) {
            console.error('Failed to look up dynamic layout registers:', error);
            return res.status(500).json({ success: false, message: t('Internal engine failure.') });
        }
    }

    async saveLayoutConfig(req, res) {
        const { tableName } = req.params;
        let layout = req.body.layout || req.body;

        if (typeof layout === 'string') {
            try {
                layout = JSON.parse(layout);
            } catch (e) {
                return res.status(400).json({ success: false, message: t('Invalid layout JSON string.') });
            }
        }

        const isValidPayload = Boolean(
            layout && (
                Array.isArray(layout) ||
                Array.isArray(layout.tabs) ||
                Array.isArray(layout.columns) ||
                Array.isArray(layout.listViewColumns) ||
                Array.isArray(layout.fields) ||
                Array.isArray(layout.layout_definition) ||
                typeof layout === 'object'
            )
        );

        if (!isValidPayload) {
            return res.status(400).json({ success: false, message: t('Invalid or missing layout configuration payload format.') });
        }

        try {
            await moduleService.saveModuleLayout(tableName, layout);
            return res.json({ success: true, message: t('Layout configuration stored successfully.') });
        } catch (error) {
            console.error(`Failed to store layout for table "${tableName}":`, error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    async getLayoutConfig(req, res) {
        const { tableName } = req.params;

        try {
            let layout = await moduleService.getModuleLayout(tableName);

            while (typeof layout === 'string') {
                try {
                    layout = JSON.parse(layout);
                } catch (e) {
                    break;
                }
            }

            return res.json({ success: true, layout: layout || null });
        } catch (error) {
            console.error(`Failed to retrieve layout for table "${tableName}":`, error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    async createModuleRecord(req, res) {
        const { tableName } = req.params;
        const recordData = stripAdminOnlyFields(req);
        try {
            const result = await moduleService.insertModuleRecord(tableName, recordData, { user: req.user });
            return res.json({ success: true, id: result.insertId, message: t('Dynamic engine data matrix updated successfully.'), workflowMessages: result.workflowMessages || [] });
        } catch (error) {
            console.error(`Dynamic record deployment failure on "${tableName}":`, error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    // POST /api/modules/:tableName/files?name=<original file name> — body: the file of a FILE field;
    // returns its path (/upload/<file>), the value to save on the record
    async uploadFieldFile(req, res) {
        try {
            const file = await uploadService.saveFieldFile(req.body, req.query.name);
            return res.status(201).json({ success: true, ...file });
        } catch (error) {
            if (error instanceof uploadService.UploadError) {
                return res.status(400).json({ success: false, message: error.message });
            }
            console.error(`File upload failure on "${req.params.tableName}":`, error);
            return res.status(500).json({ success: false, message: t('Failed to upload file.') });
        }
    }

    async deleteModuleRecord(req, res) {
        const { tableName, id } = req.params;
        try {
            if (!(await ensureRecordAccess(req, res))) return undefined;
            await moduleService.deleteModuleRecord(tableName, id);
            return res.json({ success: true, message: t('Record removed successfully.') });
        } catch (error) {
            console.error(`Dynamic record removal failure on "${tableName}" for record ID ${id}:`, error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    // GET /api/modules/:tableName/list-preferences — the signed-in user's list settings (visible columns, in order)
    async getListPreferences(req, res) {
        const tableName = sanitizeIdentifier(req.params.tableName);
        if (!tableName) return res.status(400).json({ success: false, message: t('Invalid table identifier.') });
        // The built-in system admin login has no user record to store preferences on
        if (!req.user?.id) return res.json({ success: true, stored: false, preferences: { visibleColumns: [] } });

        try {
            const preferences = await listPreferenceService.getPreferences(req.user.id, tableName);
            return res.json({ success: true, stored: true, preferences });
        } catch (error) {
            console.error(`Failed loading list preferences for "${tableName}":`, error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    // PUT /api/modules/:tableName/list-preferences  { visibleColumns: [...] } (empty = layout default)
    async saveListPreferences(req, res) {
        const tableName = sanitizeIdentifier(req.params.tableName);
        if (!tableName) return res.status(400).json({ success: false, message: t('Invalid table identifier.') });
        if (!req.user?.id) return res.json({ success: true, stored: false });

        try {
            await listPreferenceService.saveVisibleColumns(req.user.id, tableName, req.body?.visibleColumns);
            return res.json({ success: true, stored: true });
        } catch (error) {
            console.error(`Failed saving list preferences for "${tableName}":`, error);
            return res.status(error.code ? 500 : 400).json({ success: false, message: error.message });
        }
    }

    // GET /api/modules/:tableName/record/:id/audit — changes to the record's audited fields, newest first
    // GET /api/modules/:tableName/record/:id/workflow-runs — the record's workflow processes,
    // in progress and finished: { inProgress, finished }
    async getRecordWorkflowRuns(req, res) {
        const { tableName, id } = req.params;
        try {
            if (!(await ensureRecordAccess(req, res))) return undefined;
            const runs = await workflowService.listRecordRuns(tableName, id);
            return res.json({ success: true, ...runs });
        } catch (error) {
            console.error(`Failed to load the workflow runs of ${tableName} #${id}:`, error);
            return res.status(500).json({ success: false, message: t('Failed to load the workflow processes.') });
        }
    }

    async getRecordAudit(req, res) {
        const { tableName, id } = req.params;
        try {
            if (!(await ensureRecordAccess(req, res))) return undefined;
            const [auditedFields, entries] = await Promise.all([
                auditService.getAuditedFields(tableName),
                auditService.getRecordAudit(tableName, Number(id))
            ]);
            return res.json({ success: true, auditedFields, entries });
        } catch (error) {
            console.error(`Failed loading audit log for "${tableName}" record ${id}:`, error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    async searchModuleContent(req, res) {
        const { tableName } = req.params;
        try {
            const filterData = req.body.filters || req.body.query || req.body.search || req.query.filters || req.query.query || req.query.search;
            const parsedFilters = parseArrayData(filterData);

            const payload = await moduleService.getModuleDataAndSchema(tableName, parsedFilters, { user: req.user });

            let formattedColumns = [];
            if (payload && Array.isArray(payload.columns)) {
                formattedColumns = ModuleController.formatColumnsForUI(payload.columns, tableName);
            }

            const rowsData = payload?.rows || payload?.data || [];

            return res.json({
                success: true,
                columns: formattedColumns,
                rows: rowsData,
                data: rowsData,
                meta: {
                    totalRows: rowsData.length,
                    searchable: true,
                    filterable: true,
                    tableName
                }
            });
        } catch (error) {
            console.error(`Failed searching dynamic data for ${tableName}:`, error);
            return res.status(500).json({ success: false, message: error.message });
        }
    }

    async getModuleSchema(req, res) {
        const { tableName } = req.params;
        const cleanTable = sanitizeIdentifier(tableName);
        if (!cleanTable) {
            return res.status(400).json({ success: false, message: t('Invalid table identifier.') });
        }

        try {
            const query = `DESCRIBE \`${cleanTable}\``;
            const columns = await executeQuery(query);

            return res.json({
                success: true,
                columns: columns.map(col => ({ Field: col.Field, Type: col.Type }))
            });
        } catch (err) {
            console.error(`Error fetching schema for ${tableName}:`, err);
            return res.status(500).json({ success: false, message: t('Failed to retrieve table schema.') });
        }
    }

    async generateModuleReport(req, res) {
        const { tableName } = req.params;
        const cleanTable = sanitizeIdentifier(tableName);
        const { columns = [], filters = [], groupBy } = req.body;

        if (!cleanTable) {
            return res.status(400).json({ success: false, message: t('Invalid table name.') });
        }

        try {
            const selectedCols = columns.length > 0
                ? columns.map(col => sanitizeIdentifier(col)).filter(Boolean).map(col => `\`${col}\``).join(', ')
                : '*';

            let query = `SELECT ${selectedCols || '*'} FROM \`${cleanTable}\``;
            const queryParams = [];
            const conditions = [];

            if (filters && filters.length > 0) {
                filters.forEach(filter => {
                    const cleanCol = sanitizeIdentifier(filter.column || filter.field);
                    if (cleanCol && filter.value !== undefined) {
                        const validOperators = ['=', 'LIKE', '>', '<', '>=', '<='];
                        const operator = validOperators.includes(filter.operator) ? filter.operator : '=';

                        conditions.push(`\`${cleanCol}\` ${operator} ?`);
                        queryParams.push(operator === 'LIKE' ? `%${filter.value}%` : filter.value);
                    }
                });
            }

            const accessFilter = await teamService.buildAccessFilter(cleanTable, req.user);
            if (accessFilter) {
                conditions.push(accessFilter.sql);
                queryParams.push(...accessFilter.params);
            }

            if (conditions.length > 0) {
                query += ` WHERE ${conditions.join(' AND ')}`;
            }

            if (groupBy && sanitizeIdentifier(groupBy)) {
                query += ` GROUP BY \`${sanitizeIdentifier(groupBy)}\``;
            }

            const data = await executeQuery(query, queryParams);

            return res.json({
                success: true,
                data,
                rows: data
            });
        } catch (err) {
            console.error(`Error generating report for ${tableName}:`, err);
            return res.status(500).json({ success: false, message: t('Failed to generate report.') });
        }
    }
}

module.exports = new ModuleController();
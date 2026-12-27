const { executeQuery, SQL } = require('../db');
const teamService = require('./teamService');
const valueListService = require('./valueListService');
const { hasModulePermission } = require('../middlewares/authorizeModule');
const { fieldLabel, listItemLabel, moduleLabel, t } = require('../i18n');

/*
 * Report definitions (saved_reports.report_config):
 *   {
 *     type: 'list' | 'aggregate',
 *     module: '<table_name>',
 *     columns: [{ source: 'base' | '<link key>', field, aggregate? }],
 *     filters: { type: 'group', logic: 'AND' | 'OR', children: [<group> | <condition>] },
 *       condition: { type: 'condition', source: 'base' | '<link key>', field, operator, value }
 *     chart: 'none' | 'bar' | 'line' | 'pie'          (aggregate reports only)
 *   }
 *
 * A "link" is a relationship one hop away from the report module (see getReportSchema).
 * In aggregate reports every column is either a grouping (GROUP, GROUP_DAY, ...) or a
 * measure (COUNT, SUM, ...). Links used by columns are LEFT JOINed; links only used by
 * filters become EXISTS sub-queries, so they never multiply the report rows. Conditions of one
 * group on the same filter-only link share one EXISTS, so with AND a single related record must
 * match all of them. A plain array of conditions (older reports) is an AND group.
 */

const REPORT_TYPES = ['list', 'aggregate'];
const CHART_TYPES = ['none', 'bar', 'line', 'pie'];
const BASE_SOURCE = 'base';
const ROW_LIMIT = 1000;
const MAX_COLUMNS = 50;
const MAX_FILTERS = 50;
const MAX_FILTER_DEPTH = 5;
const FILTER_LOGICS = ['AND', 'OR'];

const FK_TYPES = ['one_to_one', 'one_to_many'];

const validateIdentifier = (str) => typeof str === 'string' && /^[a-z0-9_]+$/i.test(str);
const quote = (identifier) => `\`${identifier}\``;

// Registry field type -> report kind (drives the available aggregations and operators)
const KIND_BY_TYPE = {
    'INT': 'number',
    'DECIMAL(10,2)': 'number',
    'DATETIME': 'date',
    'BOOLEAN': 'boolean',
    'RELATIONSHIP': 'reference',
    'VARCHAR(255)': 'text',
    'TEXT': 'text',
    'EMAIL': 'text',
    'URL': 'text',
    'FILE': 'text'
};

const MEASURES_BY_KIND = {
    number: ['COUNT', 'COUNT_DISTINCT', 'SUM', 'AVG', 'MIN', 'MAX'],
    date: ['COUNT', 'COUNT_DISTINCT', 'MIN', 'MAX'],
    text: ['COUNT', 'COUNT_DISTINCT'],
    boolean: ['COUNT', 'COUNT_DISTINCT'],
    reference: ['COUNT', 'COUNT_DISTINCT'],
    id: ['COUNT', 'COUNT_DISTINCT']
};

const GROUPINGS_BY_KIND = {
    date: ['GROUP', 'GROUP_DAY', 'GROUP_MONTH', 'GROUP_YEAR']
};

const OPERATORS_BY_KIND = {
    text: ['equals', 'not_equals', 'contains', 'not_contains', 'starts_with', 'ends_with', 'is_empty', 'is_not_empty'],
    number: ['equals', 'not_equals', 'greater_than', 'greater_or_equal', 'less_than', 'less_or_equal', 'is_empty', 'is_not_empty'],
    id: ['equals', 'not_equals', 'greater_than', 'less_than'],
    reference: ['equals', 'not_equals', 'is_empty', 'is_not_empty'],
    date: ['equals', 'not_equals', 'greater_than', 'greater_or_equal', 'less_than', 'less_or_equal', 'is_empty', 'is_not_empty'],
    boolean: ['is_true', 'is_false']
};

const VALUELESS_OPERATORS = ['is_empty', 'is_not_empty', 'is_true', 'is_false'];

const MEASURE_LABELS = {
    get COUNT() { return t('Count of'); },
    get COUNT_DISTINCT() { return t('Distinct count of'); },
    get SUM() { return t('Sum of'); },
    get AVG() { return t('Average of'); },
    get MIN() { return t('Minimum of'); },
    get MAX() { return t('Maximum of'); }
};

const GROUP_UNITS = { GROUP_DAY: 'day', GROUP_MONTH: 'month', GROUP_YEAR: 'year' };
const GROUP_LABELS = {
    get GROUP_DAY() { return t('day'); },
    get GROUP_MONTH() { return t('month'); },
    get GROUP_YEAR() { return t('year'); }
};

const escapeLike = (value) => String(value).replace(/[\\%_]/g, (c) => `\\${c}`);

class ReportError extends Error {}

const fail = (message) => { throw new ReportError(message); };

// `options` are the items of a list field: records store their keys, people read their labels
const describeField = (table, name, kind, options = null) => ({
    name,
    label: fieldLabel(table, name),
    kind,
    ...(options && { options }),
    aggregations: [...(GROUPINGS_BY_KIND[kind] || ['GROUP']), ...MEASURES_BY_KIND[kind]],
    operators: OPERATORS_BY_KIND[kind]
});

class ReportService {
    /**
     * Reportable fields of each table: id, the registered fields (never passwords) and the
     * date_entered / date_modified timestamps when the table has them.
     */
    async getReportableFields(tableNames) {
        const tables = [...new Set(tableNames)].filter(validateIdentifier);
        const result = Object.fromEntries(tables.map((table) => [table, [describeField(table, 'id', 'id')]]));
        if (!tables.length) return result;

        const registered = await executeQuery(
            `SELECT module_table_name AS tableName, field_name AS name, field_type AS type, list_id AS listId
             FROM registry_module_fields
             WHERE module_table_name IN (?) AND field_type <> 'PASSWORD'
             ORDER BY id ASC`,
            [tables]
        );
        const physical = await executeQuery(
            `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?)`,
            [tables]
        );
        const physicalSet = new Set(physical.map((col) => `${col.tableName}.${String(col.name).toLowerCase()}`));
        const exists = (table, name) => physicalSet.has(`${table}.${String(name).toLowerCase()}`);

        const lists = await valueListService.getItems(registered.filter((field) => field.type === 'LIST').map((field) => field.listId));
        const optionsOf = (field) => (field.type === 'LIST'
            ? (lists.get(field.listId) || []).map(({ key, label }) => ({ value: key, label: listItemLabel(field.listId, key, label) }))
            : null);

        registered.forEach((field) => {
            if (!validateIdentifier(field.name) || !exists(field.tableName, field.name)) return;
            if (field.name.toLowerCase() === 'id') return;
            const kind = KIND_BY_TYPE[String(field.type).toUpperCase()] || 'text';
            result[field.tableName].push(describeField(field.tableName, field.name, kind, optionsOf(field)));
        });

        tables.forEach((table) => {
            ['date_entered', 'date_modified'].forEach((name) => {
                const taken = result[table].some((field) => field.name.toLowerCase() === name);
                if (!taken && exists(table, name)) result[table].push(describeField(table, name, 'date'));
            });
        });

        return result;
    }

    /**
     * The report module, its fields, and every relationship one hop away whose target
     * module the user may read. Link keys are `rel<id>_<side>`, where side follows the
     * subpanel convention: "primary" when the module is the relationship's primary table.
     */
    async getReportSchema(tableName, user) {
        if (!validateIdentifier(tableName)) fail(t('Invalid module name.'));
        if (!hasModulePermission(user, tableName, 'read')) {
            fail(t('You lack \'read\' permission for the \'{tableName}\' module.', { tableName }));
        }

        const modules = await executeQuery('SELECT table_name, display_name FROM registry_modules');
        const displayNames = new Map(modules.map((row) => [row.table_name, moduleLabel(row.table_name, row.display_name)]));
        if (!displayNames.has(tableName)) fail(t('Module "{tableName}" does not exist.', { tableName }));

        const rels = await executeQuery(
            'SELECT * FROM registry_relationships WHERE primary_table = ? OR related_table = ? ORDER BY id ASC',
            [tableName, tableName]
        );

        const links = [];
        for (const rel of rels) {
            const sides = [];
            if (rel.primary_table === tableName) sides.push('primary');
            if (rel.related_table === tableName) sides.push('related');

            for (const side of sides) {
                const link = this.describeLink(rel, side, displayNames);
                if (link && hasModulePermission(user, link.targetTable, 'read')) links.push(link);
            }
        }

        const fields = await this.getReportableFields([tableName, ...links.map((link) => link.targetTable)]);
        return {
            module: {
                table: tableName,
                displayName: displayNames.get(tableName) || tableName,
                fields: fields[tableName] || []
            },
            links: links.map((link) => ({ ...link, fields: fields[link.targetTable] || [] }))
        };
    }

    describeLink(rel, side, displayNames) {
        const targetTable = side === 'primary' ? rel.related_table : rel.primary_table;
        if (!validateIdentifier(targetTable)) return null;

        const isFk = FK_TYPES.includes(rel.rel_type);
        if (isFk && !validateIdentifier(rel.fk_field)) return null;
        if (!isFk && (rel.rel_type !== 'many_to_many' || !validateIdentifier(rel.join_table))) return null;

        const targetName = displayNames.get(targetTable) || targetTable;
        let cardinality;
        let description;
        if (!isFk) {
            cardinality = 'many';
            description = t('Many to Many');
        } else if (side === 'related') {
            cardinality = 'one';
            description = t('Linked through the "{fk_field}" field', { fk_field: fieldLabel(rel.related_table, rel.fk_field) });
        } else {
            cardinality = rel.rel_type === 'one_to_one' ? 'one' : 'many';
            description = t('{targetName} records whose "{fk_field}" points here', { targetName, fk_field: fieldLabel(rel.related_table, rel.fk_field) });
        }

        return {
            key: `rel${rel.id}_${side}`,
            relationshipId: rel.id,
            side,
            relType: rel.rel_type,
            cardinality,
            targetTable,
            label: targetName,
            description,
            // Internal join details, stripped before the schema is sent to the client
            join: { fkField: rel.fk_field, joinTable: rel.join_table }
        };
    }

    // Removes the join internals from the schema sent to the client
    toClientSchema(schema) {
        return {
            module: schema.module,
            links: schema.links.map(({ join, ...link }) => link)
        };
    }

    /**
     * FROM tables and correlation condition joining `link` (aliased `alias`) to the base row `t0`.
     */
    linkSql(link, alias) {
        const target = `${quote(link.targetTable)} ${quote(alias)}`;
        const { fkField, joinTable } = link.join;

        if (link.relType === 'many_to_many') {
            const joinAlias = `${alias}_j`;
            const [own, other] = link.side === 'primary' ? ['lhs_id', 'rhs_id'] : ['rhs_id', 'lhs_id'];
            return {
                tables: `(${quote(joinTable)} ${quote(joinAlias)} INNER JOIN ${target} ON ${quote(alias)}.\`id\` = ${quote(joinAlias)}.${quote(other)})`,
                condition: `${quote(joinAlias)}.${quote(own)} = \`t0\`.\`id\``
            };
        }
        if (link.side === 'related') {
            return { tables: target, condition: `${quote(alias)}.\`id\` = \`t0\`.${quote(fkField)}` };
        }
        return { tables: target, condition: `${quote(alias)}.${quote(fkField)} = \`t0\`.\`id\`` };
    }

    normalizeConfig(rawConfig) {
        const config = typeof rawConfig === 'string' ? JSON.parse(rawConfig) : (rawConfig || {});
        const type = REPORT_TYPES.includes(config.type) ? config.type : fail(t('Report type must be "list" or "aggregate".'));
        const columns = Array.isArray(config.columns) ? config.columns : [];
        const filters = this.normalizeFilterNode(config.filters, 0);

        if (!columns.length) fail(t('Select at least one column.'));
        if (columns.length > MAX_COLUMNS) fail(t('A report can have at most {maxColumns} columns.', { maxColumns: MAX_COLUMNS }));
        if (this.countConditions(filters) > MAX_FILTERS) fail(t('A report can have at most {maxFilters} filters.', { maxFilters: MAX_FILTERS }));

        return {
            type,
            module: String(config.module || ''),
            columns: columns.map((col) => ({
                source: String(col?.source || BASE_SOURCE),
                field: String(col?.field || ''),
                ...(type === 'aggregate' ? { aggregate: String(col?.aggregate || 'GROUP').toUpperCase() } : {})
            })),
            filters,
            chart: type === 'aggregate' && CHART_TYPES.includes(config.chart) ? config.chart : 'none'
        };
    }

    // Filter tree node: arrays and nodes with children are groups (the root always is one)
    normalizeFilterNode(node, depth) {
        const isGroup = depth === 0 || Array.isArray(node) || node?.type === 'group' || Array.isArray(node?.children);
        if (!isGroup) {
            return {
                type: 'condition',
                source: String(node?.source || BASE_SOURCE),
                field: String(node?.field || node?.column || ''),
                operator: String(node?.operator || ''),
                value: node?.value ?? ''
            };
        }
        if (depth > MAX_FILTER_DEPTH) fail(t('Filter groups can be nested at most {maxFilterDepth} levels deep.', { maxFilterDepth: MAX_FILTER_DEPTH }));

        const children = Array.isArray(node) ? node : (Array.isArray(node?.children) ? node.children : []);
        const logic = String(node?.logic || 'AND').toUpperCase();
        if (!FILTER_LOGICS.includes(logic)) fail(t('Filter groups combine with AND or OR, not "{logic}".', { logic }));
        return {
            type: 'group',
            logic,
            children: children.map((child) => this.normalizeFilterNode(child, depth + 1))
        };
    }

    countConditions(node) {
        return node.type === 'group'
            ? node.children.reduce((sum, child) => sum + this.countConditions(child), 0)
            : 1;
    }

    /**
     * Validates a report definition for `user` and compiles it into a parameterized query.
     * Returns { config, sql, params, columns } where columns describe the result keys.
     */
    async buildQuery(rawConfig, user, { limit = ROW_LIMIT } = {}) {
        const config = this.normalizeConfig(rawConfig);
        const schema = await this.getReportSchema(config.module, user);
        const linksByKey = new Map(schema.links.map((link) => [link.key, link]));

        const resolve = (source, fieldName, context) => {
            const link = source === BASE_SOURCE ? null : linksByKey.get(source);
            if (source !== BASE_SOURCE && !link) fail(t('{context}: the relationship "{source}" is not available.', { context, source }));
            const fields = link ? link.fields : schema.module.fields;
            const field = fields.find((f) => f.name.toLowerCase() === fieldName.toLowerCase());
            if (!field) fail(t('{context}: the field "{fieldName}" is not available.', { context, fieldName }));
            return { link, field };
        };

        // Links used by columns are joined (aliases l1, l2, ...); filter-only links use EXISTS
        const joinAliases = new Map();
        const aliasFor = (link) => {
            if (!link) return 't0';
            if (!joinAliases.has(link.key)) joinAliases.set(link.key, `l${joinAliases.size + 1}`);
            return joinAliases.get(link.key);
        };

        const selectParts = [];
        const groupParts = [];
        const resultColumns = [];

        config.columns.forEach((column, index) => {
            const { link, field } = resolve(column.source, column.field, t('Column {index}', { index: index + 1 }));
            const expr = `${quote(aliasFor(link))}.${quote(field.name)}`;
            const key = `c${index}`;
            const baseLabel = link ? `${link.label} › ${field.label}` : field.label;
            let sqlExpr = expr;
            let label = baseLabel;
            let role = 'value';

            if (config.type === 'aggregate') {
                const op = column.aggregate;
                if (!field.aggregations.includes(op)) fail(t('"{op}" is not available for {baseLabel}.', { op, baseLabel }));

                if (op.startsWith('GROUP')) {
                    role = 'group';
                    if (GROUP_UNITS[op]) {
                        sqlExpr = SQL.dateGroup(expr, GROUP_UNITS[op]);
                        label = `${baseLabel} (${GROUP_LABELS[op]})`;
                    }
                    groupParts.push(sqlExpr);
                } else {
                    role = 'measure';
                    if (op === 'COUNT_DISTINCT') sqlExpr = `COUNT(DISTINCT ${expr})`;
                    else if (op === 'AVG') sqlExpr = SQL.average(expr);
                    else sqlExpr = `${op}(${expr})`;
                    label = `${MEASURE_LABELS[op]} ${baseLabel}`;
                }
            }

            selectParts.push(`${sqlExpr} AS ${quote(key)}`);
            resultColumns.push({
                key,
                label,
                role,
                kind: field.kind,
                source: column.source,
                field: field.name,
                ...(field.options && role !== 'measure' && { options: field.options }),
                ...(config.type === 'aggregate' ? { aggregate: column.aggregate } : {})
            });
        });

        if (config.type === 'aggregate' && !resultColumns.some((col) => col.role === 'measure')) {
            fail(t('An aggregate report needs at least one column with an operation such as Count or Sum.'));
        }

        // JOIN clauses (team visibility of the joined records goes in the ON clause)
        const joinParts = [];
        const joinParams = [];
        for (const [key, alias] of joinAliases) {
            const link = linksByKey.get(key);
            const { tables, condition } = this.linkSql(link, alias);
            const access = await teamService.buildAccessFilter(link.targetTable, user, `${quote(alias)}.\`id\``);
            joinParts.push(`LEFT JOIN ${tables} ON ${condition}${access ? ` AND ${access.sql}` : ''}`);
            if (access) joinParams.push(...access.params);
        }

        const whereParts = [];
        const whereParams = [];
        const filterSql = await this.compileFilterGroup(config.filters, {
            user,
            resolve,
            aliasFor: (link) => (!link || joinAliases.has(link.key) ? aliasFor(link) : null),
            counters: { condition: 0, exists: 0 }
        });
        if (filterSql) {
            whereParts.push(filterSql.sql);
            whereParams.push(...filterSql.params);
        }

        const baseAccess = await teamService.buildAccessFilter(config.module, user, '`t0`.`id`');
        if (baseAccess) {
            whereParts.push(baseAccess.sql);
            whereParams.push(...baseAccess.params);
        }

        const rowLimit = Math.max(1, Math.min(Number(limit) || ROW_LIMIT, ROW_LIMIT));
        let sql = `SELECT ${selectParts.join(', ')} FROM ${quote(config.module)} \`t0\``;
        if (joinParts.length) sql += ` ${joinParts.join(' ')}`;
        if (whereParts.length) sql += ` WHERE ${whereParts.join(' AND ')}`;
        if (config.type === 'aggregate') {
            if (groupParts.length) sql += ` GROUP BY ${groupParts.join(', ')} ORDER BY ${groupParts.join(', ')}`;
        } else {
            sql += ' ORDER BY `t0`.`id` DESC';
        }
        sql += ` LIMIT ${rowLimit}`;

        return { config, sql, params: [...joinParams, ...whereParams], columns: resultColumns };
    }

    /**
     * Compiles a filter group into { sql, params }, or null when it holds no conditions.
     * `ctx.aliasFor(link)` gives the alias of tables already in the FROM clause (null for
     * filter-only links, which are matched through EXISTS).
     */
    async compileFilterGroup(group, ctx) {
        const parts = [];
        const existsByLink = new Map(); // link key -> { link, alias, conditions } sharing one EXISTS

        for (const node of group.children) {
            if (node.type === 'group') {
                const nested = await this.compileFilterGroup(node, ctx);
                if (nested) parts.push(nested);
                continue;
            }

            ctx.counters.condition += 1;
            const context = t('Filter {condition}', { condition: ctx.counters.condition });
            const { link, field } = ctx.resolve(node.source, node.field, context);
            if (!field.operators.includes(node.operator)) {
                fail(t('{context}: "{operator}" is not available for {label}.', { context, operator: node.operator, label: field.label }));
            }
            if (!VALUELESS_OPERATORS.includes(node.operator) && String(node.value).trim() === '') {
                fail(t('{context}: a value is required for {label}.', { context, label: field.label }));
            }

            const alias = ctx.aliasFor(link);
            if (alias) {
                parts.push(this.buildCondition(`${quote(alias)}.${quote(field.name)}`, field, node));
                continue;
            }

            if (!existsByLink.has(link.key)) {
                ctx.counters.exists += 1;
                const entry = { link, alias: `e${ctx.counters.exists}`, conditions: [] };
                existsByLink.set(link.key, entry);
                parts.push(entry); // keeps its place among the group's parts
            }
            const entry = existsByLink.get(link.key);
            entry.conditions.push(this.buildCondition(`${quote(entry.alias)}.${quote(field.name)}`, field, node));
        }

        const compiled = [];
        for (const part of parts) {
            if (!part.conditions) {
                compiled.push(part);
                continue;
            }
            // A related record matching the group's conditions on that relationship
            const { link, alias, conditions } = part;
            const { tables, condition } = this.linkSql(link, alias);
            const access = await teamService.buildAccessFilter(link.targetTable, ctx.user, `${quote(alias)}.\`id\``);
            const matches = this.joinParts(conditions, group.logic);
            compiled.push({
                sql: `EXISTS (SELECT 1 FROM ${tables} WHERE ${[condition, ...(access ? [access.sql] : []), matches.sql].join(' AND ')})`,
                params: [...(access ? access.params : []), ...matches.params]
            });
        }

        return compiled.length ? this.joinParts(compiled, group.logic) : null;
    }

    joinParts(parts, logic) {
        if (parts.length === 1) return parts[0];
        return {
            sql: `(${parts.map((part) => part.sql).join(` ${logic} `)})`,
            params: parts.flatMap((part) => part.params)
        };
    }

    buildCondition(expr, field, { operator, value }) {
        const text = String(value).trim();
        const isText = field.kind === 'text';
        // Dates compare on the calendar day when the value has no time part
        const target = field.kind === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(text) ? SQL.dateOnly(expr) : expr;

        switch (operator) {
            case 'equals': return { sql: `${target} = ?`, params: [text] };
            case 'not_equals': return { sql: `(${target} <> ? OR ${expr} IS NULL)`, params: [text] };
            case 'contains': return { sql: `${expr} LIKE ?`, params: [`%${escapeLike(text)}%`] };
            case 'not_contains': return { sql: `(${expr} NOT LIKE ? OR ${expr} IS NULL)`, params: [`%${escapeLike(text)}%`] };
            case 'starts_with': return { sql: `${expr} LIKE ?`, params: [`${escapeLike(text)}%`] };
            case 'ends_with': return { sql: `${expr} LIKE ?`, params: [`%${escapeLike(text)}`] };
            case 'greater_than': return { sql: `${target} > ?`, params: [text] };
            case 'greater_or_equal': return { sql: `${target} >= ?`, params: [text] };
            case 'less_than': return { sql: `${target} < ?`, params: [text] };
            case 'less_or_equal': return { sql: `${target} <= ?`, params: [text] };
            case 'is_empty': return { sql: isText ? `(${expr} IS NULL OR ${expr} = '')` : `${expr} IS NULL`, params: [] };
            case 'is_not_empty': return { sql: isText ? `(${expr} IS NOT NULL AND ${expr} <> '')` : `${expr} IS NOT NULL`, params: [] };
            case 'is_true': return { sql: `${expr} = 1`, params: [] };
            case 'is_false': return { sql: `(${expr} = 0 OR ${expr} IS NULL)`, params: [] };
            default: return fail(t('Unsupported filter operator "{operator}".', { operator }));
        }
    }

    async run(rawConfig, user, options) {
        const { config, sql, params, columns } = await this.buildQuery(rawConfig, user, options);
        const rows = await executeQuery(sql, params);
        return { config, columns, rows };
    }

    /**
     * Report definition of a saved_reports row; rows saved before report_config existed
     * are translated from their legacy columns.
     */
    configFromRow(row) {
        let stored = row.report_config;
        if (typeof stored === 'string') {
            try { stored = JSON.parse(stored); } catch (e) { stored = null; }
        }
        if (stored && typeof stored === 'object') return stored;

        const module = row.table_name || row.module_name || '';
        const parseList = (value) => {
            if (Array.isArray(value)) return value;
            try {
                let parsed = JSON.parse(value || '[]');
                if (typeof parsed === 'string') parsed = JSON.parse(parsed);
                return Array.isArray(parsed) ? parsed : [];
            } catch (e) {
                return [];
            }
        };
        const filters = parseList(row.filters).map((f) => ({
            source: BASE_SOURCE,
            field: f.field || f.column || f.name,
            operator: f.operator,
            value: f.value
        }));

        const fn = String(row.aggregate_function || 'NONE').toUpperCase();
        if (fn !== 'NONE' && row.group_by_column) {
            const measureField = fn === 'COUNT' || !row.aggregate_column || row.aggregate_column === '*' ? 'id' : row.aggregate_column;
            return {
                type: 'aggregate',
                module,
                columns: [
                    { source: BASE_SOURCE, field: row.group_by_column, aggregate: 'GROUP' },
                    { source: BASE_SOURCE, field: measureField, aggregate: MEASURE_LABELS[fn] ? fn : 'COUNT' }
                ],
                filters,
                chart: CHART_TYPES.includes(row.chart_type) ? row.chart_type : 'bar'
            };
        }

        return {
            type: 'list',
            module,
            columns: parseList(row.selected_columns).map((field) => ({ source: BASE_SOURCE, field })),
            filters,
            chart: 'none'
        };
    }
}

const reportService = new ReportService();
reportService.ReportError = ReportError;

module.exports = reportService;

/*
 * Translates the MySQL dialect the services are written in into T-SQL (SQL Server / Azure SQL).
 *
 * Pure functions only (no database access): mssqlClient runs the statements and does the parts that
 * need to look at the schema (upsert keys, column changes, triggers, foreign key fallbacks).
 *
 * Covered: `?` placeholders (arrays expand like mysql2: `IN (?)`, `VALUES ?`), backtick identifiers,
 * LIMIT / OFFSET, NOW() / INTERVAL arithmetic, DATABASE(), CAST(... AS CHAR), LIKE escaping,
 * INSERT IGNORE / ON DUPLICATE KEY UPDATE (as MERGE), CREATE TABLE [IF NOT EXISTS] and ALTER TABLE
 * with MySQL column types, DESCRIBE.
 */

const MAX_NVARCHAR = 4000;

// --- String literals and identifiers --------------------------------------------------------------

/*
 * Masks the string literals ('...') so later rewrites can't touch their content, and turns
 * backtick identifiers into [bracketed] ones. unmask() puts the literals back.
 */
const mask = (sql) => {
    const literals = [];
    let out = '';
    let i = 0;
    while (i < sql.length) {
        const ch = sql[i];
        if (ch === "'") {
            let j = i + 1;
            let literal = "'";
            while (j < sql.length) {
                if (sql[j] === '\\' && j + 1 < sql.length) {
                    // MySQL escape: \' or \\ -> T-SQL has no backslash escapes
                    const next = sql[j + 1];
                    literal += next === "'" ? "''" : (next === '\\' ? '\\' : `\\${next}`);
                    j += 2;
                    continue;
                }
                if (sql[j] === "'") {
                    if (sql[j + 1] === "'") {
                        literal += "''";
                        j += 2;
                        continue;
                    }
                    literal += "'";
                    j += 1;
                    break;
                }
                literal += sql[j];
                j += 1;
            }
            literals.push(literal);
            out += `\u0001${literals.length - 1}\u0001`;
            i = j;
        } else if (ch === '`') {
            const end = sql.indexOf('`', i + 1);
            if (end === -1) throw new Error('Unterminated identifier in SQL statement.');
            out += `[${sql.slice(i + 1, end)}]`;
            i = end + 1;
        } else {
            out += ch;
            i += 1;
        }
    }
    return { text: out, literals };
};

const unmask = (text, literals) => text.replace(/\u0001(\d+)\u0001/g, (_, n) => literals[Number(n)]);

const IDENT = String.raw`(?:\[[^\]]+\]|[A-Za-z0-9_$]+)`;

const bare = (identifier) => String(identifier).trim().replace(/^\[|\]$/g, '');
const bracket = (identifier) => `[${bare(identifier).replace(/]/g, ']]')}]`;
const bracketList = (list) => splitTopLevel(list).map(bracket).join(', ');

// Splits on commas outside parentheses
const splitTopLevel = (text, separator = ',') => {
    const parts = [];
    let depth = 0;
    let current = '';
    for (const ch of text) {
        if (ch === '(') depth += 1;
        if (ch === ')') depth -= 1;
        if (ch === separator && depth === 0) {
            parts.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
};

// Index of the parenthesis closing the one at `open`
const matchParen = (text, open) => {
    let depth = 0;
    for (let i = open; i < text.length; i += 1) {
        if (text[i] === '(') depth += 1;
        if (text[i] === ')') {
            depth -= 1;
            if (depth === 0) return i;
        }
    }
    throw new Error('Unbalanced parentheses in SQL statement.');
};

const depthAt = (text, position) => {
    let depth = 0;
    for (let i = 0; i < position; i += 1) {
        if (text[i] === '(') depth += 1;
        else if (text[i] === ')') depth -= 1;
    }
    return depth;
};

// --- Parameters -----------------------------------------------------------------------------------

const isSafeInteger = (value) => typeof value === 'number' && Number.isSafeInteger(value);

/*
 * Replaces the `?` placeholders with @p0, @p1... Arrays expand like mysql2 does: `IN (?)` gets one
 * placeholder per item (integers are inlined, so long id lists stay under the parameter limit) and
 * `VALUES ?` with an array of rows gets one (...) group per row.
 */
const bindParameters = (text, params = []) => {
    const inputs = [];
    let index = 0;
    const add = (value) => {
        const name = `p${inputs.length}`;
        inputs.push({ name, value: value === undefined ? null : value });
        return `@${name}`;
    };
    const expand = (value) => {
        if (!Array.isArray(value)) return add(value);
        if (!value.length) return 'NULL';
        // Integers are inlined: SQL Server allows 2100 parameters per request and id lists can be longer
        if (value.every(isSafeInteger)) return value.join(', ');
        return value.map((item) => (Array.isArray(item) ? `(${item.map(add).join(', ')})` : add(item))).join(', ');
    };

    const out = text.replace(/(\bVALUES\s*)?\?/gi, (match, values) => {
        if (index >= params.length) throw new Error('Not enough parameters for the SQL statement.');
        const value = params[index];
        index += 1;
        if (values && Array.isArray(value) && value.every(Array.isArray)) {
            return values + value.map((row) => `(${row.map(add).join(', ')})`).join(', ');
        }
        return (values || '') + expand(value);
    });
    return { text: out, inputs };
};

// --- Expressions ----------------------------------------------------------------------------------

const rewriteExpressions = (text) => text
    .replace(/\bDATE_ADD\(\s*(?:NOW\(\)|CURRENT_TIMESTAMP)\s*,\s*INTERVAL\s+(@p\d+|\d+)\s+DAY\s*\)/gi, 'DATEADD(day, $1, GETDATE())')
    .replace(/\b(?:NOW\(\)|CURRENT_TIMESTAMP)\s*-\s*INTERVAL\s+(@p\d+|\d+)\s+DAY\b/gi, 'DATEADD(day, -($1), GETDATE())')
    .replace(/\bTIMESTAMPDIFF\(\s*SECOND\s*,/gi, 'DATEDIFF(second,')
    .replace(/\bNOW\(\)/gi, 'GETDATE()')
    .replace(/\bDATABASE\(\)/gi, 'SCHEMA_NAME()')
    .replace(/\bCAST\(([^()]+?)\s+AS\s+CHAR\)/gi, 'CAST($1 AS NVARCHAR(MAX))')
    .replace(/\bIFNULL\(/gi, 'ISNULL(');

/*
 * MySQL's LIKE escapes with a backslash by default; T-SQL needs ESCAPE '\' and also treats [ as a
 * wildcard, so the [ of those parameters is escaped. Returns the parameter names to escape.
 */
const rewriteLike = (text) => {
    const likeParams = new Set();
    const out = text.replace(/\bLIKE\s+@(p\d+)(?!\s+ESCAPE)/gi, (match, name) => {
        likeParams.add(name);
        return `LIKE @${name} ESCAPE '\\'`;
    });
    return { text: out, likeParams };
};

/*
 * LIMIT n [OFFSET m] -> TOP (n) when the query has no ORDER BY, otherwise OFFSET m ROWS FETCH NEXT n
 * ROWS ONLY (which needs an ORDER BY). Works on sub-queries too.
 */
const rewriteLimits = (input) => {
    let text = input;
    const limitRe = /\bLIMIT\s+(@p\d+|\d+)(?:\s*,\s*(@p\d+|\d+))?(?:\s+OFFSET\s+(@p\d+|\d+))?/gi;

    for (;;) {
        const matches = [...text.matchAll(limitRe)];
        if (!matches.length) return text;
        const match = matches[matches.length - 1];
        let count = match[1];
        let offset = match[3] || null;
        if (match[2]) {
            offset = match[1];
            count = match[2];
        }

        const depth = depthAt(text, match.index);
        const selects = [...text.slice(0, match.index).matchAll(/\bSELECT\b/gi)]
            .filter((select) => depthAt(text, select.index) === depth);
        if (!selects.length) throw new Error('LIMIT is only supported on SELECT statements.');
        const select = selects[selects.length - 1];

        const between = text.slice(select.index, match.index);
        const hasOrderBy = [...between.matchAll(/\bORDER\s+BY\b/gi)]
            .some((order) => depthAt(text, select.index + order.index) === depth);

        const before = text.slice(0, match.index).replace(/\s+$/, '');
        const after = text.slice(match.index + match[0].length);

        if (hasOrderBy || offset) {
            const order = hasOrderBy ? '' : ' ORDER BY (SELECT NULL)';
            text = `${before}${order} OFFSET ${offset || 0} ROWS FETCH NEXT ${count} ROWS ONLY${after}`;
        } else {
            const head = text.slice(select.index).match(/^SELECT(\s+DISTINCT)?/i)[0];
            const insertAt = select.index + head.length;
            const withoutLimit = `${before}${after}`;
            text = `${withoutLimit.slice(0, insertAt)} TOP (${count})${withoutLimit.slice(insertAt)}`;
        }
    }
};

// --- Column definitions ---------------------------------------------------------------------------

/*
 * MySQL column definition (after the name) -> T-SQL. Returns { definition, onUpdate, unique }:
 * onUpdate when it had ON UPDATE CURRENT_TIMESTAMP (done with a trigger), unique for an inline UNIQUE
 * (done with a filtered unique index, since MySQL unique keys allow several NULLs).
 */
const mapColumnType = (rest) => {
    let definition = ` ${rest.trim()} `;
    const onUpdate = /\sON\s+UPDATE\s+CURRENT_TIMESTAMP(\(\))?/i.test(definition);
    definition = definition.replace(/\sON\s+UPDATE\s+CURRENT_TIMESTAMP(\(\))?/gi, ' ');

    const unique = /\sUNIQUE(\s+KEY)?\s/i.test(definition);
    definition = definition.replace(/\sUNIQUE(\s+KEY)?(?=\s)/gi, ' ');

    definition = definition
        .replace(/\s(?:CHARACTER\s+SET|CHARSET)\s+\w+/gi, ' ')
        .replace(/\sCOLLATE\s+\w+/gi, ' ')
        .replace(/\sCOMMENT\s+\u0001\d+\u0001/gi, ' ')
        .replace(/\sAUTO_INCREMENT\b/gi, ' IDENTITY(1,1)')
        .replace(/\sDEFAULT\s+TRUE\b/gi, ' DEFAULT 1')
        .replace(/\sDEFAULT\s+FALSE\b/gi, ' DEFAULT 0')
        .replace(/\sDEFAULT\s+CURRENT_TIMESTAMP\(\)/gi, ' DEFAULT CURRENT_TIMESTAMP')
        .replace(/\sUNSIGNED\b/gi, ' ');

    const typeRules = [
        [/^\s(TINYINT)(\(\d+\))?/i, ' TINYINT'],
        [/^\s(BOOLEAN|BOOL)\b/i, ' TINYINT'],
        [/^\s(SMALLINT)(\(\d+\))?/i, ' SMALLINT'],
        [/^\s(MEDIUMINT|INTEGER|INT)(\(\d+\))?/i, ' INT'],
        [/^\s(BIGINT)(\(\d+\))?/i, ' BIGINT'],
        [/^\s(VARCHAR|CHAR)\((\d+)\)/i, (m, type, size) => (Number(size) > MAX_NVARCHAR ? ' NVARCHAR(MAX)' : ` N${type.toUpperCase()}(${size})`)],
        [/^\s(TINYTEXT|MEDIUMTEXT|LONGTEXT|TEXT|JSON)\b/i, ' NVARCHAR(MAX)'],
        [/^\s(DATETIME|TIMESTAMP)(\(\d\))?/i, ' DATETIME2(0)'],
        [/^\s(DOUBLE|FLOAT)(\(\d+(,\d+)?\))?/i, ' FLOAT'],
        [/^\s(TINYBLOB|MEDIUMBLOB|LONGBLOB|BLOB)\b/i, ' VARBINARY(MAX)']
    ];
    for (const [pattern, replacement] of typeRules) {
        if (pattern.test(definition)) {
            definition = definition.replace(pattern, replacement);
            break;
        }
    }

    return { definition: definition.replace(/\s+/g, ' ').trim(), onUpdate, unique };
};

// "`name` TYPE ..." -> { name, definition, onUpdate, unique }
const parseColumn = (columnSql) => {
    const match = columnSql.trim().match(new RegExp(`^(${IDENT})\\s+([\\s\\S]+)$`));
    if (!match) throw new Error(`Unsupported column definition: ${columnSql}`);
    return { name: bare(match[1]), ...mapColumnType(match[2]) };
};

// Parsed T-SQL type of a mapped definition, to compare with INFORMATION_SCHEMA.COLUMNS
const describeType = (definition) => {
    const match = definition.match(/^(\w+)(?:\(\s*(MAX|\d+)\s*(?:,\s*(\d+))?\s*\))?/i);
    return {
        type: match[1].toLowerCase(),
        size: match[2] ? (match[2].toUpperCase() === 'MAX' ? -1 : Number(match[2])) : null,
        scale: match[3] !== undefined ? Number(match[3]) : null,
        nullable: !/\bNOT\s+NULL\b/i.test(definition) && !/\bPRIMARY\s+KEY\b/i.test(definition),
        defaultSql: (definition.match(/\bDEFAULT\s+('(?:[^']|'')*'|\u0001\d+\u0001|\([^)]*\)|[\w.-]+)/i) || [])[1] || null
    };
};

const shortName = (name) => (name.length > 128 ? name.slice(0, 128) : name);

const indexName = (prefix, table, columns) => shortName(`${prefix}_${bare(table)}_${splitTopLevel(columns).map(bare).join('_')}`);

const FK_RE = new RegExp(
    `^(?:CONSTRAINT\\s+(${IDENT})\\s+)?FOREIGN\\s+KEY\\s*\\(([^)]+)\\)\\s*REFERENCES\\s+(${IDENT})\\s*\\(([^)]+)\\)`
    + String.raw`(?:\s+ON\s+DELETE\s+(CASCADE|SET\s+NULL|RESTRICT|NO\s+ACTION|SET\s+DEFAULT))?`
    + String.raw`(?:\s+ON\s+UPDATE\s+(?:CASCADE|SET\s+NULL|RESTRICT|NO\s+ACTION|SET\s+DEFAULT))?\s*$`,
    'i'
);

const foreignKeyOperation = (table, match) => {
    const onDelete = match[5] ? match[5].toUpperCase().replace(/\s+/g, ' ') : null;
    return {
        op: 'addForeignKey',
        table,
        name: match[1] ? bare(match[1]) : indexName('fk', table, match[2]),
        columns: bracketList(match[2]),
        refTable: bare(match[3]),
        refColumns: bracketList(match[4]),
        onDelete: onDelete === 'RESTRICT' ? null : onDelete
    };
};

const UNIQUE_RE = new RegExp(`^(?:CONSTRAINT\\s+${IDENT}\\s+)?UNIQUE(?:\\s+(?:KEY|INDEX))?(?:\\s+(${IDENT}))?\\s*\\(([^)]+)\\)$`, 'i');
const INDEX_RE = new RegExp(`^(?:KEY|INDEX)(?:\\s+(${IDENT}))?\\s*\\(([^)]+)\\)$`, 'i');

const indexOperation = (table, nameSql, columns, unique) => ({
    op: 'createIndex',
    table,
    name: nameSql ? bare(nameSql) : indexName(unique ? 'uq' : 'ix', table, columns),
    columns: splitTopLevel(columns).map(bare),
    unique
});

// --- Statements -----------------------------------------------------------------------------------

/*
 * CREATE TABLE -> { table, ifNotExists, createSql, operations }: the table with its columns and
 * primary key, then its indexes, foreign keys and ON UPDATE triggers as separate operations.
 */
const parseCreateTable = (text) => {
    const head = text.match(new RegExp(`^\\s*CREATE\\s+TABLE\\s+(IF\\s+NOT\\s+EXISTS\\s+)?(${IDENT})\\s*\\(`, 'i'));
    const open = head.index + head[0].length - 1;
    const close = matchParen(text, open);
    const table = bare(head[2]);
    const columns = [];
    const operations = [];
    const onUpdateColumns = [];

    for (const part of splitTopLevel(text.slice(open + 1, close))) {
        let match;
        if (/^PRIMARY\s+KEY\s*\(/i.test(part)) {
            const cols = part.slice(part.indexOf('(') + 1, part.lastIndexOf(')'));
            columns.push(`PRIMARY KEY (${bracketList(cols)})`);
        } else if ((match = part.match(UNIQUE_RE))) {
            operations.push(indexOperation(table, match[1], match[2], true));
        } else if ((match = part.match(INDEX_RE))) {
            operations.push(indexOperation(table, match[1], match[2], false));
        } else if ((match = part.match(FK_RE))) {
            operations.push(foreignKeyOperation(table, match));
        } else {
            const column = parseColumn(part);
            columns.push(`${bracket(column.name)} ${column.definition}`);
            if (column.unique) operations.push(indexOperation(table, null, column.name, true));
            if (column.onUpdate) onUpdateColumns.push(column.name);
        }
    }
    if (onUpdateColumns.length) operations.push({ op: 'onUpdateTrigger', table, columns: onUpdateColumns });

    return {
        table,
        ifNotExists: Boolean(head[1]),
        createSql: `CREATE TABLE ${bracket(table)} (${columns.join(', ')})`,
        operations
    };
};

// ALTER TABLE t <clause>, <clause>... -> one operation per clause
const parseAlterTable = (text) => {
    const head = text.match(new RegExp(`^\\s*ALTER\\s+TABLE\\s+(${IDENT})\\s+`, 'i'));
    const table = bare(head[1]);
    const body = text.slice(head[0].length).replace(/;\s*$/, '');

    return splitTopLevel(body).map((clause) => {
        let match;
        if ((match = clause.match(/^ADD\s+([\s\S]+)$/i)) && FK_RE.test(match[1])) {
            return foreignKeyOperation(table, match[1].match(FK_RE));
        }
        if ((match = clause.match(/^ADD\s+([\s\S]+)$/i)) && UNIQUE_RE.test(match[1])) {
            const unique = match[1].match(UNIQUE_RE);
            return indexOperation(table, unique[1], unique[2], true);
        }
        if ((match = clause.match(/^ADD\s+([\s\S]+)$/i)) && INDEX_RE.test(match[1])) {
            const index = match[1].match(INDEX_RE);
            return indexOperation(table, index[1], index[2], false);
        }
        if ((match = clause.match(/^ADD\s+(?:COLUMN\s+)?([\s\S]+)$/i))) {
            return { op: 'addColumn', table, column: parseColumn(match[1]) };
        }
        if ((match = clause.match(/^MODIFY\s+(?:COLUMN\s+)?([\s\S]+)$/i))) {
            return { op: 'modifyColumn', table, column: parseColumn(match[1]) };
        }
        if ((match = clause.match(new RegExp(`^CHANGE\\s+(?:COLUMN\\s+)?(${IDENT})\\s+([\\s\\S]+)$`, 'i')))) {
            return { op: 'changeColumn', table, from: bare(match[1]), column: parseColumn(match[2]) };
        }
        if ((match = clause.match(new RegExp(`^DROP\\s+FOREIGN\\s+KEY\\s+(${IDENT})$`, 'i')))) {
            return { op: 'dropConstraint', table, name: bare(match[1]) };
        }
        if ((match = clause.match(new RegExp(`^DROP\\s+(?:INDEX|KEY)\\s+(${IDENT})$`, 'i')))) {
            return { op: 'dropIndex', table, name: bare(match[1]) };
        }
        if ((match = clause.match(new RegExp(`^DROP\\s+(?:COLUMN\\s+)?(${IDENT})$`, 'i')))) {
            return { op: 'dropColumn', table, name: bare(match[1]) };
        }
        throw new Error(`Unsupported ALTER TABLE clause for SQL Server: ${clause}`);
    });
};

/*
 * INSERT IGNORE / INSERT ... ON DUPLICATE KEY UPDATE -> parts for a MERGE (built by the client once it
 * knows the table's unique keys). Returns null for a plain INSERT.
 */
const parseUpsert = (text) => {
    const match = text.match(new RegExp(
        `^\\s*INSERT\\s+(IGNORE\\s+)?INTO\\s+(${IDENT})\\s*\\(([^)]*)\\)\\s*([\\s\\S]*?)`
        + String.raw`(?:\s+ON\s+DUPLICATE\s+KEY\s+UPDATE\s+([\s\S]*?))?\s*;?\s*$`,
        'i'
    ));
    if (!match || (!match[1] && !match[5])) return null;

    const columns = splitTopLevel(match[3]).map(bare);
    const source = match[4].trim();
    const assignments = [];
    for (const assignment of match[5] ? splitTopLevel(match[5]) : []) {
        const eq = assignment.indexOf('=');
        const column = bare(assignment.slice(0, eq));
        const expression = assignment.slice(eq + 1).trim()
            .replace(new RegExp(`\\bVALUES\\s*\\(\\s*(${IDENT})\\s*\\)`, 'gi'), (m, col) => `src.${bracket(col)}`);
        if (bare(expression).toLowerCase() === column.toLowerCase()) continue; // "col = col" changes nothing
        assignments.push({ column, expression });
    }

    let using;
    if (/^VALUES\b/i.test(source)) using = `(${source})`;
    else if (/^SELECT\b/i.test(source)) using = `(${source})`;
    else throw new Error(`Unsupported INSERT source for SQL Server: ${source}`);

    return { table: bare(match[2]), columns, using, assignments };
};

// MERGE for an upsert, matching any of `keys` (lists of column names)
const buildMerge = ({ table, columns, using, assignments }, keys) => {
    const lowerColumns = columns.map((c) => c.toLowerCase());
    const usable = keys.filter((key) => key.every((col) => lowerColumns.includes(col.toLowerCase())));
    const columnList = columns.map(bracket).join(', ');

    if (!usable.length) {
        // No unique key among the inserted columns: nothing can collide
        return `INSERT INTO ${bracket(table)} (${columnList}) SELECT * FROM ${using} AS src (${columnList})`;
    }

    const on = usable
        .map((key) => `(${key.map((col) => `tgt.${bracket(col)} = src.${bracket(col)}`).join(' AND ')})`)
        .join(' OR ');
    const matched = assignments.length
        ? ` WHEN MATCHED THEN UPDATE SET ${assignments.map((a) => `tgt.${bracket(a.column)} = ${a.expression}`).join(', ')}`
        : '';
    return `MERGE INTO ${bracket(table)} WITH (HOLDLOCK) AS tgt USING ${using} AS src (${columnList}) ON ${on}${matched}`
        + ` WHEN NOT MATCHED THEN INSERT (${columnList}) VALUES (${columns.map((c) => `src.${bracket(c)}`).join(', ')});`;
};

const DESCRIBE_RE = new RegExp(`^\\s*(?:DESCRIBE|DESC|SHOW\\s+COLUMNS\\s+FROM)\\s+(${IDENT})\\s*;?\\s*$`, 'i');

/*
 * Translates one statement. Returns { kind, text, inputs, ... } where kind is:
 *  select | insert | upsert | createTable | alterTable | dml (anything else)
 * `text` is final T-SQL except for upsert / createTable / alterTable, which the client completes.
 */
const translate = (sql, params = []) => {
    const masked = mask(String(sql));
    const bound = bindParameters(masked.text, params);
    const like = rewriteLike(rewriteLimits(rewriteExpressions(bound.text)));
    const text = like.text;
    const inputs = bound.inputs.map((input) => (
        like.likeParams.has(input.name) && typeof input.value === 'string'
            ? { ...input, value: input.value.replace(/\[/g, '\\[') }
            : input
    ));
    const restore = (value) => unmask(value, masked.literals);
    const trimmed = text.trim();

    const describe = trimmed.match(DESCRIBE_RE);
    if (describe) {
        return {
            kind: 'select',
            text: `SELECT COLUMN_NAME AS Field, DATA_TYPE AS Type, IS_NULLABLE AS [Null] FROM INFORMATION_SCHEMA.COLUMNS
                   WHERE TABLE_SCHEMA = SCHEMA_NAME() AND TABLE_NAME = @describeTable ORDER BY ORDINAL_POSITION`,
            inputs: [{ name: 'describeTable', value: bare(describe[1]) }]
        };
    }
    if (/^(SELECT|WITH)\b/i.test(trimmed) || /^\(\s*SELECT\b/i.test(trimmed)) {
        return { kind: 'select', text: restore(trimmed), inputs };
    }
    if (/^CREATE\s+TABLE\b/i.test(trimmed)) {
        const create = parseCreateTable(trimmed);
        const restoreOperation = (operation) => (operation.column
            ? { ...operation, column: { ...operation.column, definition: restore(operation.column.definition) } }
            : operation);
        return {
            kind: 'createTable',
            ...create,
            createSql: restore(create.createSql),
            operations: create.operations.map(restoreOperation),
            inputs
        };
    }
    if (/^ALTER\s+TABLE\b/i.test(trimmed)) {
        const operations = parseAlterTable(trimmed).map((operation) => (operation.column
            ? { ...operation, column: { ...operation.column, definition: restore(operation.column.definition) } }
            : operation));
        return { kind: 'alterTable', operations, inputs };
    }
    if (/^INSERT\b/i.test(trimmed)) {
        const upsert = parseUpsert(trimmed);
        if (upsert) {
            return {
                kind: 'upsert',
                upsert: {
                    ...upsert,
                    using: restore(upsert.using),
                    assignments: upsert.assignments.map((a) => ({ ...a, expression: restore(a.expression) }))
                },
                inputs
            };
        }
        return { kind: 'insert', text: restore(trimmed.replace(/;\s*$/, '')), inputs };
    }
    return { kind: 'dml', text: restore(trimmed), inputs };
};

module.exports = {
    translate,
    buildMerge,
    describeType,
    bracket,
    bare,
    // exported for tests
    mask,
    bindParameters,
    rewriteLimits,
    mapColumnType,
    parseCreateTable,
    parseAlterTable,
    parseUpsert
};

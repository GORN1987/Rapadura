const { translate, buildMerge } = require('./mssqlTranslator');

describe('mssqlTranslator', () => {
    test('placeholders, backticks and array expansion', () => {
        const { text, inputs } = translate('SELECT * FROM `t` WHERE id IN (?) AND name IN (?) AND x = ?', [[1, 2], ['a', 'b'], 5]);
        expect(text).toBe('SELECT * FROM [t] WHERE id IN (1, 2) AND name IN (@p0, @p1) AND x = @p2');
        expect(inputs.map((i) => i.value)).toEqual(['a', 'b', 5]);
    });

    test('empty arrays never match', () => {
        expect(translate('SELECT 1 FROM t WHERE id IN (?)', [[]]).text).toBe('SELECT 1 FROM t WHERE id IN (NULL)');
    });

    test('string literals are left alone', () => {
        const { text } = translate("SELECT 'it''s ? `x`' AS q, a FROM t WHERE b = ?", [1]);
        expect(text).toBe("SELECT 'it''s ? `x`' AS q, a FROM t WHERE b = @p0");
    });

    test('LIMIT without ORDER BY becomes TOP', () => {
        expect(translate('SELECT id FROM t WHERE a = 1 LIMIT 1').text).toBe('SELECT TOP (1) id FROM t WHERE a = 1');
        expect(translate('SELECT DISTINCT id FROM t LIMIT 5').text).toBe('SELECT DISTINCT TOP (5) id FROM t');
    });

    test('LIMIT / OFFSET with ORDER BY becomes OFFSET FETCH, in sub-queries too', () => {
        const { text } = translate('SELECT l.* FROM (SELECT * FROM t ORDER BY id DESC LIMIT ? OFFSET ?) l ORDER BY l.id', [10, 20]);
        expect(text).toBe('SELECT l.* FROM (SELECT * FROM t ORDER BY id DESC OFFSET @p1 ROWS FETCH NEXT @p0 ROWS ONLY) l ORDER BY l.id');
    });

    test('TIMESTAMPDIFF in seconds becomes DATEDIFF', () => {
        expect(translate('SELECT TIMESTAMPDIFF(SECOND, a, COALESCE(b, CURRENT_TIMESTAMP)) AS d FROM t').text)
            .toBe('SELECT DATEDIFF(second, a, COALESCE(b, CURRENT_TIMESTAMP)) AS d FROM t');
    });

    test('date arithmetic and functions', () => {
        expect(translate('DELETE FROM t WHERE created_at < NOW() - INTERVAL ? DAY', [7]).text)
            .toBe('DELETE FROM t WHERE created_at < DATEADD(day, -(@p0), GETDATE())');
        expect(translate('SELECT DATE_ADD(NOW(), INTERVAL ? DAY), CAST(d AS CHAR) FROM t', [1]).text)
            .toBe('SELECT DATEADD(day, @p0, GETDATE()), CAST(d AS NVARCHAR(MAX)) FROM t');
    });

    test('LIKE escapes like MySQL', () => {
        const { text, inputs } = translate('SELECT 1 FROM t WHERE a LIKE ?', ['%a[b%']);
        expect(text).toBe("SELECT 1 FROM t WHERE a LIKE @p0 ESCAPE '\\'");
        expect(inputs[0].value).toBe('%a\\[b%');
    });

    test('bulk VALUES ?', () => {
        const { text, kind } = translate('INSERT INTO t (a, b) VALUES ?', [[[1, 'x'], [2, 'y']]]);
        expect(kind).toBe('insert');
        expect(text).toBe('INSERT INTO t (a, b) VALUES (@p0, @p1), (@p2, @p3)');
    });

    test('ON DUPLICATE KEY UPDATE becomes MERGE on the unique key', () => {
        const statement = translate(
            'INSERT INTO prefs (user_id, module_table, cols) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE cols = VALUES(cols)',
            [1, 'm', '[]']
        );
        expect(statement.kind).toBe('upsert');
        const merge = buildMerge(statement.upsert, [['user_id', 'module_table']]);
        expect(merge).toContain('USING (VALUES (@p0, @p1, @p2)) AS src ([user_id], [module_table], [cols])');
        expect(merge).toContain('ON (tgt.[user_id] = src.[user_id] AND tgt.[module_table] = src.[module_table])');
        expect(merge).toContain('WHEN MATCHED THEN UPDATE SET tgt.[cols] = src.[cols]');
    });

    test('INSERT IGNORE ... SELECT only inserts missing rows', () => {
        const statement = translate('INSERT IGNORE INTO `m` (lhs_id, rhs_id) SELECT ?, id FROM users', [1]);
        const merge = buildMerge(statement.upsert, [['lhs_id', 'rhs_id']]);
        expect(merge).toContain('USING (SELECT @p0, id FROM users) AS src');
        expect(merge).not.toContain('WHEN MATCHED');
    });

    test('CREATE TABLE maps types and moves keys, indexes and ON UPDATE out', () => {
        const statement = translate(`CREATE TABLE IF NOT EXISTS t (
            id INT AUTO_INCREMENT PRIMARY KEY, flag TINYINT(1) NOT NULL DEFAULT 0, body MEDIUMTEXT NULL, cfg JSON NULL,
            name VARCHAR(100) NOT NULL, at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            team_id INT NOT NULL, UNIQUE KEY uq_t (name), KEY ix_team (team_id),
            CONSTRAINT fk_t FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE)`);
        expect(statement.ifNotExists).toBe(true);
        expect(statement.createSql).toBe('CREATE TABLE [t] ([id] INT IDENTITY(1,1) PRIMARY KEY, [flag] TINYINT NOT NULL DEFAULT 0, '
            + '[body] NVARCHAR(MAX) NULL, [cfg] NVARCHAR(MAX) NULL, [name] NVARCHAR(100) NOT NULL, '
            + '[at] DATETIME2(0) DEFAULT CURRENT_TIMESTAMP, [team_id] INT NOT NULL)');
        expect(statement.operations.map((o) => o.op)).toEqual(['createIndex', 'createIndex', 'addForeignKey', 'onUpdateTrigger']);
        expect(statement.operations[0]).toMatchObject({ name: 'uq_t', unique: true, columns: ['name'] });
        expect(statement.operations[2]).toMatchObject({ refTable: 'teams', onDelete: 'CASCADE' });
    });

    test('ALTER TABLE splits into operations', () => {
        const { operations } = translate('ALTER TABLE `t` MODIFY `a` VARCHAR(255) NULL, ADD `b` INT NULL, DROP FOREIGN KEY `fk_x`');
        expect(operations.map((o) => o.op)).toEqual(['modifyColumn', 'addColumn', 'dropConstraint']);
        expect(operations[0].column).toMatchObject({ name: 'a', definition: 'NVARCHAR(255) NULL' });
    });
});

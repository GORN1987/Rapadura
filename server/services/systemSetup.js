const { executeQuery } = require('../db');
const relationshipService = require('./relationshipService');
const teamService = require('./teamService');
const auditService = require('./auditService');
const listPreferenceService = require('./listPreferenceService');
const templateService = require('./templateService');
const uploadService = require('./uploadService');
const moduleService = require('./moduleService');
const valueListService = require('./valueListService');
const emailAccountService = require('./emailAccountService');
const moduleLogicService = require('./moduleLogicService');
const workflowService = require('./workflowService');
const emailLogService = require('./emailLogService');
const mcpOAuth = require('../mcp/oauthProvider');
const aiSettingsService = require('./aiSettingsService');
const emailAiSearchService = require('./emailAiSearchService');
const documentAiSearchService = require('./documentAiSearchService');
const translationService = require('./translationService');
const { SYSTEM_FIELDS } = require('./systemFields');
const { ensureCoreTables } = require('./coreSchema');
const { STANDARD_LAYOUTS } = require('./standardLayouts');

/*
 * Idempotent setup of the system modules, run on every server start:
 *  - `users` and `teams` are system modules (flagged is_system, can't be removed)
 *  - the Global team, the teams ↔ users membership relationship and the `record_teams` link table
 *  - every user belongs to the Global team; every record without teams is assigned to Global
 */

const { TEAMS_TABLE, GLOBAL_TEAM_NAME } = teamService;

const columnExists = async (table, column) => {
    const rows = await executeQuery(
        `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [table, column]
    );
    return rows.length > 0;
};

const addColumnIfMissing = async (table, column, definition) => {
    if (!(await columnExists(table, column))) {
        await executeQuery(`ALTER TABLE \`${table}\` ADD \`${column}\` ${definition}`);
    }
};

const registerSystemModule = async (tableName, displayName, fields) => {
    await executeQuery(
        `INSERT INTO registry_modules (display_name, table_name) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE table_name = table_name`,
        [displayName, tableName]
    );
    await executeQuery('UPDATE registry_modules SET is_system = 1 WHERE table_name = ?', [tableName]);

    for (const [fieldName, fieldType, isRequired] of fields) {
        await executeQuery(
            `INSERT IGNORE INTO registry_module_fields
             (module_table_name, field_name, field_type, related_table, is_required, is_read_only, show_in_list)
             VALUES (?, ?, ?, NULL, ?, 0, 1)`,
            [tableName, fieldName, fieldType, isRequired ? 1 : 0]
        );
    }
};

// Standard user fields: [name, type, required] (all plain columns, added to the table when missing)
const USER_STANDARD_FIELDS = [
    ['is_admin', 'BOOLEAN', false],
    ['title', 'VARCHAR(255)', false],
    ['department', 'VARCHAR(255)', false],
    ['mobile_phone', 'VARCHAR(255)', false],
    ['address_street', 'VARCHAR(255)', false],
    ['address_city', 'VARCHAR(255)', false],
    ['address_state', 'VARCHAR(255)', false],
    ['address_postal_code', 'VARCHAR(255)', false],
    ['address_country', 'VARCHAR(255)', false],
    ['description', 'TEXT', false]
];

const ensureUsersModule = async () => {
    for (const [fieldName, fieldType] of USER_STANDARD_FIELDS) {
        await addColumnIfMissing('users', fieldName, `${fieldType} NULL`);
    }
    await registerSystemModule('users', 'User Accounts', USER_STANDARD_FIELDS);

    // Display preference set from the user's profile (Preferences tab); not a form field
    await addColumnIfMissing('users', 'theme_mode', `VARCHAR(10) NULL DEFAULT 'dark'`);

    // Language chosen in the Preferences tab; NULL follows the system language
    await addColumnIfMissing('users', 'language', 'VARCHAR(10) NULL');

    // Set while the user signs in with a temporary password (the root admin's first one): the next
    // sign-in asks for a new password; not a form field
    await addColumnIfMissing('users', 'must_change_password', 'TINYINT(1) NOT NULL DEFAULT 0');

    // Users can have several addresses, the first one being their primary address (see emailAddresses)
    await addColumnIfMissing('users', 'email', 'VARCHAR(255) NULL');
    await registerSystemModule('users', 'User Accounts', [['email', 'EMAIL', false]]);
    await executeQuery(`UPDATE registry_module_fields SET field_type = 'EMAIL' WHERE module_table_name = 'users' AND field_name = 'email'`);

    // "Reports To": users ↔ users link field, created through the regular relationship logic
    const reportsTo = await executeQuery(
        `SELECT id FROM registry_relationships WHERE primary_table = 'users' AND related_table = 'users' AND fk_field = 'reports_to'`
    );
    const relId = reportsTo.length
        ? reportsTo[0].id
        : await relationshipService.createRelationship({ type: 'one_to_many', primaryTable: 'users', relatedTable: 'users', fieldName: 'reports_to' });
    await executeQuery('UPDATE registry_relationships SET is_system = 1 WHERE id = ?', [relId]);

    // Standard record layout (Permission Matrix / Preferences tabs) until an admin saves another one
    if (!(await moduleService.getModuleLayout('users'))) {
        await moduleService.saveModuleLayout('users', STANDARD_LAYOUTS.users);
    }
};

const ensureTeamsModule = async () => {
    await executeQuery(`
        CREATE TABLE IF NOT EXISTS \`${TEAMS_TABLE}\` (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            description TEXT NULL,
            is_global TINYINT(1) NOT NULL DEFAULT 0,
            date_entered ${SYSTEM_FIELDS.date_entered},
            date_modified ${SYSTEM_FIELDS.date_modified}
        )
    `);
    await registerSystemModule(TEAMS_TABLE, 'Teams', [['name', 'VARCHAR(255)', true], ['description', 'TEXT', false]]);

    const globalTeam = await executeQuery(`SELECT id FROM \`${TEAMS_TABLE}\` WHERE is_global = 1 LIMIT 1`);
    if (!globalTeam.length) {
        await executeQuery(
            `INSERT INTO \`${TEAMS_TABLE}\` (name, description, is_global) VALUES (?, ?, 1)`,
            [GLOBAL_TEAM_NAME, 'Default team every user belongs to.']
        );
    }
};

const ensureMembershipRelationship = async () => {
    const existing = await executeQuery(
        `SELECT id FROM registry_relationships
         WHERE rel_type = 'many_to_many' AND primary_table = ? AND related_table = 'users'
         ORDER BY is_system DESC, id ASC LIMIT 1`,
        [TEAMS_TABLE]
    );

    const relId = existing.length
        ? existing[0].id
        : await relationshipService.createRelationship({ type: 'many_to_many', primaryTable: TEAMS_TABLE, relatedTable: 'users' });

    await executeQuery('UPDATE registry_relationships SET is_system = 1 WHERE id = ?', [relId]);
};

const ensureRecordTeamsTable = () => executeQuery(`
    CREATE TABLE IF NOT EXISTS record_teams (
        id INT AUTO_INCREMENT PRIMARY KEY,
        module_table VARCHAR(100) NOT NULL,
        record_id INT NOT NULL,
        team_id INT NOT NULL,
        UNIQUE KEY uq_record_team (module_table, record_id, team_id),
        KEY idx_record_teams_team (team_id),
        CONSTRAINT fk_record_teams_team FOREIGN KEY (team_id) REFERENCES \`${TEAMS_TABLE}\`(id) ON DELETE CASCADE
    )
`);

const backfillDefaults = async () => {
    const globalTeamId = await teamService.getGlobalTeamId();
    const membership = await teamService.getMembershipTable();

    await executeQuery(
        `INSERT IGNORE INTO \`${membership}\` (lhs_id, rhs_id) SELECT ?, id FROM users`,
        [globalTeamId]
    );

    const modules = await executeQuery('SELECT table_name FROM registry_modules WHERE is_system = 0');
    for (const { table_name: tableName } of modules) {
        if (!/^[a-z0-9_]+$/i.test(tableName)) continue;
        await executeQuery(
            `INSERT INTO record_teams (module_table, record_id, team_id)
             SELECT ?, r.id, ? FROM \`${tableName}\` r
             WHERE NOT EXISTS (SELECT 1 FROM record_teams rt WHERE rt.module_table = ? AND rt.record_id = r.id)`,
            [tableName, globalTeamId, tableName]
        );
    }
};

// Report definitions live in report_config; the older columns are kept for reports saved before it
const ensureSavedReportsTable = async () => {
    await executeQuery(`
        CREATE TABLE IF NOT EXISTS saved_reports (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            module_name VARCHAR(255) NOT NULL,
            selected_columns TEXT NOT NULL,
            filters TEXT NULL,
            group_by_column VARCHAR(255) NULL,
            aggregate_function VARCHAR(50) NULL DEFAULT 'NONE',
            aggregate_column VARCHAR(255) NULL,
            chart_type VARCHAR(50) NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
    `);
    await addColumnIfMissing('saved_reports', 'report_type', 'VARCHAR(20) NULL');
    await addColumnIfMissing('saved_reports', 'report_config', 'JSON NULL');
};

// Puts the date fields in the first field tab of the module's saved layout (modules without a saved
// layout show unplaced fields automatically)
const addDateFieldsToLayout = async (tableName) => {
    const layout = await moduleService.getModuleLayout(tableName);
    const tab = layout?.tabs?.find((candidate) => !candidate.isProgrammatic && Array.isArray(candidate.columns) && candidate.columns.length);
    if (!tab) return;

    const placed = new Set(layout.tabs.flatMap((t) => (t.columns || []).flatMap((col) => col.fields || [])));
    const [first, second = first] = tab.columns;
    if (!placed.has('date_entered')) first.fields = [...(first.fields || []), 'date_entered'];
    if (!placed.has('date_modified')) second.fields = [...(second.fields || []), 'date_modified'];
    await moduleService.saveModuleLayout(tableName, layout);
};

/*
 * Every module gets the out-of-the-box date_entered / date_modified fields. Older tables carried the
 * same data as created_at / updated_at: those columns are renamed so existing dates are kept.
 */
const ensureStandardDateFields = async () => {
    const modules = await executeQuery('SELECT table_name FROM registry_modules');
    for (const { table_name: tableName } of modules) {
        if (!/^[a-z0-9_]+$/i.test(tableName)) continue;
        const exists = await executeQuery(
            'SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
            [tableName]
        );
        if (!exists.length) continue;

        if (!(await columnExists(tableName, 'date_entered'))) {
            const action = (await columnExists(tableName, 'created_at')) ? 'CHANGE `created_at`' : 'ADD';
            await executeQuery(`ALTER TABLE \`${tableName}\` ${action} \`date_entered\` ${SYSTEM_FIELDS.date_entered}`);
        }

        if (!(await columnExists(tableName, 'date_modified'))) {
            if (await columnExists(tableName, 'updated_at')) {
                await executeQuery(`ALTER TABLE \`${tableName}\` CHANGE \`updated_at\` \`date_modified\` ${SYSTEM_FIELDS.date_modified}`);
            } else {
                await executeQuery(`ALTER TABLE \`${tableName}\` ADD \`date_modified\` ${SYSTEM_FIELDS.date_modified}`);
                // Records never modified since this column existed: last change = creation
                await executeQuery(`UPDATE \`${tableName}\` SET date_modified = date_entered`);
            }
        }

        const newlyRegistered = await moduleService.registerSystemFields(tableName);
        if (newlyRegistered) await addDateFieldsToLayout(tableName);
    }
};

const runSystemSetup = async () => {
    await ensureCoreTables();
    await addColumnIfMissing('registry_modules', 'is_system', 'TINYINT(1) NOT NULL DEFAULT 0');
    await addColumnIfMissing('registry_modules', 'icon', 'VARCHAR(50) NULL');
    // Settings of filling records from a picture or PDF (see moduleCaptureService)
    await addColumnIfMissing('registry_modules', 'capture_config', 'TEXT NULL');
    await relationshipService.syncFieldRelationships(); // creates registry_relationships if needed
    await addColumnIfMissing('registry_relationships', 'is_system', 'TINYINT(1) NOT NULL DEFAULT 0');

    await ensureUsersModule();
    await ensureTeamsModule();
    await ensureMembershipRelationship();
    await ensureRecordTeamsTable();
    await backfillDefaults();
    await ensureSavedReportsTable();
    await addColumnIfMissing('registry_module_fields', 'is_audited', 'TINYINT(1) NOT NULL DEFAULT 0');
    await valueListService.ensureTables();
    // LIST fields: the value list their items come from
    await addColumnIfMissing('registry_module_fields', 'list_id', 'INT NULL');
    await auditService.ensureTable();
    await listPreferenceService.ensureTable();
    await templateService.ensureTable();
    await uploadService.ensureDirectory();
    await emailAccountService.ensureTable();
    await moduleLogicService.ensureTable();
    await workflowService.ensureTable();
    await emailLogService.ensureTables();
    await mcpOAuth.ensureTables();
    await aiSettingsService.ensureTable();
    // Model that reads images and scanned PDFs in the document AI search
    await addColumnIfMissing('ai_settings', 'vision_model', 'VARCHAR(255) NULL');
    // The assistant (chat agent): shown or not, name, avatar and model
    await addColumnIfMissing('ai_settings', 'agent_enabled', 'TINYINT(1) NOT NULL DEFAULT 1');
    await addColumnIfMissing('ai_settings', 'agent_name', 'VARCHAR(100) NULL');
    await addColumnIfMissing('ai_settings', 'agent_avatar', 'VARCHAR(255) NULL');
    await addColumnIfMissing('ai_settings', 'agent_model', 'VARCHAR(255) NULL');
    await emailAiSearchService.ensureTables();
    await documentAiSearchService.ensureTables();
    // Emails a user marked as reviewed in the email list
    await addColumnIfMissing('unread_emails', 'reviewed_at', 'DATETIME NULL');
    await addColumnIfMissing('unread_emails', 'reviewed_by', 'INT NULL');
    await ensureStandardDateFields();
    await translationService.ensureTables();
    await translationService.load();
};

module.exports = { runSystemSetup };

const { executeQuery } = require('../db');

/*
 * Base tables the rest of the setup builds on. Older databases already have them (created by hand),
 * so each one is only created when missing; a brand-new database (e.g. a fresh Azure SQL database)
 * gets all of them. The other tables are created by the services that own them (see systemSetup).
 */

const tableExists = async (tableName) => {
    const rows = await executeQuery(
        'SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
        [tableName]
    );
    return rows.length > 0;
};

const CORE_TABLES = {
    registry_modules: `
        CREATE TABLE registry_modules (
            id INT AUTO_INCREMENT PRIMARY KEY,
            display_name VARCHAR(255) NOT NULL,
            table_name VARCHAR(64) NOT NULL,
            is_system TINYINT(1) NOT NULL DEFAULT 0,
            icon VARCHAR(50) NULL,
            capture_config TEXT NULL,
            UNIQUE KEY uq_registry_modules_table (table_name)
        )`,
    registry_module_fields: `
        CREATE TABLE registry_module_fields (
            id INT AUTO_INCREMENT PRIMARY KEY,
            module_table_name VARCHAR(64) NOT NULL,
            field_name VARCHAR(64) NOT NULL,
            field_type VARCHAR(50) NOT NULL,
            related_table VARCHAR(64) NULL,
            is_required TINYINT(1) NOT NULL DEFAULT 0,
            is_read_only TINYINT(1) NOT NULL DEFAULT 0,
            show_in_list TINYINT(1) NOT NULL DEFAULT 1,
            is_audited TINYINT(1) NOT NULL DEFAULT 0,
            list_id INT NULL,
            UNIQUE KEY uq_registry_module_fields (module_table_name, field_name)
        )`,
    registry_module_layouts: `
        CREATE TABLE registry_module_layouts (
            module_table_name VARCHAR(64) NOT NULL PRIMARY KEY,
            layout_json LONGTEXT NULL
        )`,
    users: `
        CREATE TABLE users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_name VARCHAR(255) NULL,
            first_name VARCHAR(255) NULL,
            last_name VARCHAR(255) NULL,
            display_name VARCHAR(255) NULL,
            email VARCHAR(255) NULL,
            password VARCHAR(512) NULL,
            google_id VARCHAR(255) NULL,
            profile_picture TEXT NULL,
            active_dashboard_id INT NULL,
            UNIQUE KEY uq_users_google_id (google_id)
        )`,
    user_permissions: `
        CREATE TABLE user_permissions (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            module_name VARCHAR(64) NOT NULL,
            can_view TINYINT(1) NOT NULL DEFAULT 0,
            can_create TINYINT(1) NOT NULL DEFAULT 0,
            can_edit TINYINT(1) NOT NULL DEFAULT 0,
            can_delete TINYINT(1) NOT NULL DEFAULT 0,
            UNIQUE KEY uq_user_permissions (user_id, module_name)
        )`,
    user_dashboards: `
        CREATE TABLE user_dashboards (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            title VARCHAR(255) NOT NULL,
            dashlets_config LONGTEXT NULL,
            KEY idx_user_dashboards_user (user_id)
        )`,
    unread_emails: `
        CREATE TABLE unread_emails (
            id INT AUTO_INCREMENT PRIMARY KEY,
            mail_uuid VARCHAR(255) NOT NULL,
            sender_email VARCHAR(512) NULL,
            subject TEXT NULL,
            received_at DATETIME NULL,
            snippet TEXT NULL,
            is_read TINYINT(1) NOT NULL DEFAULT 0,
            raw_body LONGTEXT NULL,
            UNIQUE KEY uq_unread_emails_uuid (mail_uuid)
        )`
};

// Fields of the users module that systemSetup doesn't register (older databases have them already)
const USER_BASE_FIELDS = [
    ['user_name', 'VARCHAR(255)'],
    ['first_name', 'VARCHAR(255)'],
    ['last_name', 'VARCHAR(255)'],
    ['display_name', 'VARCHAR(255)'],
    ['password', 'PASSWORD']
];

const ensureCoreTables = async () => {
    const created = [];
    for (const [tableName, createSql] of Object.entries(CORE_TABLES)) {
        if (await tableExists(tableName)) continue;
        await executeQuery(createSql);
        created.push(tableName);
    }
    if (created.length) console.log(`Created base tables: ${created.join(', ')}`);

    if (created.includes('users')) {
        await executeQuery(
            `INSERT IGNORE INTO registry_modules (display_name, table_name, is_system) VALUES ('User Accounts', 'users', 1)`
        );
        for (const [fieldName, fieldType] of USER_BASE_FIELDS) {
            await executeQuery(
                `INSERT IGNORE INTO registry_module_fields
                 (module_table_name, field_name, field_type, related_table, is_required, is_read_only, show_in_list)
                 VALUES ('users', ?, ?, NULL, 0, 0, ?)`,
                [fieldName, fieldType, fieldType === 'PASSWORD' ? 0 : 1]
            );
        }
    }
};

module.exports = { ensureCoreTables };

/*
 * Module packages: a JSON snapshot of modules (fields, value lists, relationships, subpanels and
 * record layouts) that can be installed on another database.
 *
 *  - exportPackage reads the modules from the current database.
 *  - installPackage creates them through the same services as the Module Builder and Relationship
 *    Manager. A package installs once: the install is recorded in registry_packages, and a package is
 *    refused when it is already recorded or when any of its modules already exists. A failed install
 *    removes what it created.
 */
const { executeQuery } = require('../db');
const moduleService = require('./moduleService');
const moduleCaptureService = require('./moduleCaptureService');
const relationshipService = require('./relationshipService');
const valueListService = require('./valueListService');
const { isSystemField } = require('./systemFields');

const PACKAGES_TABLE = 'registry_packages';

class PackageError extends Error {}

const parseJson = (value) => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value !== 'string') return value;
    try {
        return JSON.parse(value);
    } catch (e) {
        return null;
    }
};

const ensurePackagesTable = () => executeQuery(`
    CREATE TABLE IF NOT EXISTS \`${PACKAGES_TABLE}\` (
        name VARCHAR(100) NOT NULL PRIMARY KEY,
        version VARCHAR(20) NOT NULL,
        installed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
`);

const getInstalledPackage = async (name) => {
    await ensurePackagesTable();
    const rows = await executeQuery(`SELECT name, version, installed_at FROM \`${PACKAGES_TABLE}\` WHERE name = ?`, [name]);
    return rows[0] || null;
};

const existingModules = async (tableNames) => {
    const found = [];
    for (const tableName of tableNames) {
        const registered = await executeQuery('SELECT 1 FROM registry_modules WHERE table_name = ?', [tableName]);
        const physical = await executeQuery(
            'SELECT 1 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
            [tableName]
        );
        if (registered.length || physical.length) found.push(tableName);
    }
    return found;
};

const validatePackage = (pkg) => {
    if (!pkg || typeof pkg.name !== 'string' || !/^[a-z0-9-]{1,100}$/.test(pkg.name)) {
        throw new PackageError('The package has no valid name.');
    }
    if (typeof pkg.version !== 'string' || !pkg.version) throw new PackageError('The package has no version.');
    if (!Array.isArray(pkg.modules) || !pkg.modules.length) throw new PackageError('The package has no modules.');
};

/**
 * Snapshot of the given modules (default: every non-system module) as a package object.
 */
const exportPackage = async ({ name, version, description = '', tableNames } = {}) => {
    const modules = tableNames?.length
        ? await executeQuery(
            `SELECT table_name, display_name, icon FROM registry_modules WHERE table_name IN (${tableNames.map(() => '?').join(', ')}) ORDER BY id`,
            tableNames
        )
        : await executeQuery('SELECT table_name, display_name, icon FROM registry_modules WHERE is_system = 0 ORDER BY id');
    const missing = (tableNames || []).filter((table) => !modules.some((module) => module.table_name === table));
    if (missing.length) throw new PackageError(`Unknown modules: ${missing.join(', ')}`);

    const packageTables = new Set(modules.map((module) => module.table_name));
    const lists = new Map((await executeQuery('SELECT id, name, description FROM value_lists')).map((list) => [list.id, list]));
    const usedListIds = new Set();

    const relationships = (await executeQuery(
        'SELECT id, rel_type, primary_table, related_table, fk_field, subpanel_config FROM registry_relationships WHERE is_system = 0 ORDER BY id'
    )).filter((rel) => packageTables.has(rel.primary_table) || packageTables.has(rel.related_table));

    const outside = relationships
        .flatMap((rel) => [rel.primary_table, rel.related_table])
        .filter((table) => !packageTables.has(table));

    const allFields = await executeQuery(
        `SELECT module_table_name, field_name, field_type, related_table, is_required, is_read_only, show_in_list, is_audited, list_id
         FROM registry_module_fields ORDER BY id`
    );
    const linkFlags = new Map();

    const packageModules = [];
    for (const module of modules) {
        const fields = [];
        for (const field of allFields.filter((row) => row.module_table_name === module.table_name)) {
            if (isSystemField(field.field_name)) continue;
            const flags = {
                isRequired: Boolean(field.is_required),
                isReadOnly: Boolean(field.is_read_only),
                showInList: Boolean(field.show_in_list),
                isAudited: Boolean(field.is_audited)
            };
            // Link fields are created by their relationship; only their flags are kept here
            if (field.field_type === 'RELATIONSHIP') {
                linkFlags.set(`${field.module_table_name}.${field.field_name}`, flags);
                continue;
            }
            const entry = { name: field.field_name, type: field.field_type, ...flags };
            if (field.field_type === 'LIST') {
                const list = lists.get(field.list_id);
                if (!list) throw new PackageError(`List field ${module.table_name}.${field.field_name} has no value list.`);
                usedListIds.add(list.id);
                entry.list = list.name;
            }
            fields.push(entry);
        }

        const captureConfig = await moduleCaptureService.getConfig(module.table_name);
        packageModules.push({
            tableName: module.table_name,
            displayName: module.display_name,
            icon: module.icon || null,
            fields,
            // Filling records from a picture or PDF, only for the modules that have it on
            ...(captureConfig.enabled ? { capture: captureConfig } : {}),
            layout: await moduleService.getModuleLayout(module.table_name)
        });
    }

    const unlinked = allFields.filter((field) => field.field_type === 'RELATIONSHIP'
        && packageTables.has(field.module_table_name)
        && !relationships.some((rel) => rel.related_table === field.module_table_name && rel.fk_field === field.field_name));
    if (unlinked.length) {
        throw new PackageError(`Link fields without a relationship: ${unlinked.map((f) => `${f.module_table_name}.${f.field_name}`).join(', ')}`);
    }

    const valueLists = [];
    for (const id of usedListIds) {
        const list = await valueListService.get(id);
        valueLists.push({
            name: list.name,
            description: list.description || null,
            items: list.items.map(({ key, label }) => ({ key, label }))
        });
    }

    return {
        name,
        version,
        description,
        exportedAt: new Date().toISOString(),
        requires: [...new Set(outside)].sort(),
        valueLists: valueLists.sort((a, b) => a.name.localeCompare(b.name)),
        modules: packageModules,
        relationships: relationships.map((rel) => ({
            type: rel.rel_type,
            primaryTable: rel.primary_table,
            relatedTable: rel.related_table,
            ...(rel.fk_field ? { fieldName: rel.fk_field, field: linkFlags.get(`${rel.related_table}.${rel.fk_field}`) } : {}),
            ...(parseJson(rel.subpanel_config) ? { subpanels: parseJson(rel.subpanel_config) } : {})
        }))
    };
};

/**
 * Installs a package once. With `adopt`, a database that already has every module of the package
 * (created before packages existed) is only recorded as having it, nothing is created.
 */
const installPackage = async (pkg, { adopt = false, log = () => {} } = {}) => {
    validatePackage(pkg);

    const installed = await getInstalledPackage(pkg.name);
    if (installed) {
        throw new PackageError(`Package "${pkg.name}" is already installed (version ${installed.version}). It cannot be installed twice.`);
    }

    const tableNames = pkg.modules.map((module) => module.tableName);
    const existing = await existingModules(tableNames);

    if (adopt) {
        const absent = tableNames.filter((table) => !existing.includes(table));
        if (absent.length) throw new PackageError(`Cannot adopt "${pkg.name}": these modules do not exist: ${absent.join(', ')}`);
        await executeQuery(`INSERT INTO \`${PACKAGES_TABLE}\` (name, version) VALUES (?, ?)`, [pkg.name, pkg.version]);
        log(`Recorded the existing modules as package "${pkg.name}" ${pkg.version}.`);
        return { adopted: true };
    }

    if (existing.length) {
        throw new PackageError(
            `Package "${pkg.name}" cannot be installed: these modules already exist: ${existing.join(', ')}. `
            + 'If they were created before packages existed, record them with --adopt.'
        );
    }

    const missing = [];
    for (const table of pkg.requires || []) {
        const rows = await executeQuery('SELECT 1 FROM registry_modules WHERE table_name = ?', [table]);
        if (!rows.length) missing.push(table);
    }
    if (missing.length) throw new PackageError(`Package "${pkg.name}" needs these modules first: ${missing.join(', ')}`);

    // The record doubles as a lock: a second install of the same package fails on the primary key
    await executeQuery(`INSERT INTO \`${PACKAGES_TABLE}\` (name, version) VALUES (?, ?)`, [pkg.name, pkg.version]);

    const created = { lists: [], modules: [], relationships: [] };
    try {
        await valueListService.ensureTables();
        const listIds = new Map();
        for (const list of pkg.valueLists || []) {
            const rows = await executeQuery('SELECT id FROM value_lists WHERE name = ?', [list.name]);
            if (rows.length) {
                listIds.set(list.name, rows[0].id);
                log(`Using the existing list "${list.name}".`);
                continue;
            }
            const id = await valueListService.create(list);
            created.lists.push(id);
            listIds.set(list.name, id);
            log(`Created list "${list.name}".`);
        }

        for (const module of pkg.modules) {
            const fields = module.fields.map(({ list, ...field }) => {
                if (field.type !== 'LIST') return field;
                if (!listIds.has(list)) throw new PackageError(`List "${list}" of ${module.tableName}.${field.name} is not in the package.`);
                return { ...field, listId: listIds.get(list) };
            });
            await moduleService.createModuleSchema(module.displayName, module.tableName, fields, module.icon);
            created.modules.push(module.tableName);
            log(`Created module "${module.tableName}".`);
        }

        for (const rel of pkg.relationships || []) {
            const id = await relationshipService.createRelationship(rel);
            created.relationships.push(id);
            if (rel.field) {
                await executeQuery(
                    `UPDATE registry_module_fields SET is_read_only = ?, show_in_list = ?, is_audited = ?
                     WHERE module_table_name = ? AND field_name = ?`,
                    [rel.field.isReadOnly ? 1 : 0, rel.field.showInList ? 1 : 0, rel.field.isAudited ? 1 : 0, rel.relatedTable, rel.fieldName]
                );
            }
            if (rel.subpanels) {
                await executeQuery('UPDATE registry_relationships SET subpanel_config = ? WHERE id = ?', [JSON.stringify(rel.subpanels), id]);
            }
            log(`Created ${rel.type} ${rel.primaryTable} -> ${rel.relatedTable}${rel.fieldName ? ` (${rel.fieldName})` : ''}.`);
        }

        // After the relationships, whose link fields the settings may refer to
        for (const module of pkg.modules) {
            if (module.capture) await moduleCaptureService.saveConfig(module.tableName, module.capture);
        }

        for (const module of pkg.modules) {
            if (!module.layout) continue;
            await moduleService.saveModuleLayout(module.tableName, module.layout);
            log(`Saved layout for "${module.tableName}".`);
        }
    } catch (err) {
        log(`Install failed (${err.message}); removing what was created.`);
        const undo = async (label, remove) => {
            try {
                await remove();
            } catch (e) {
                log(`  could not remove ${label}: ${e.message}`);
            }
        };
        for (const id of created.relationships.reverse()) await undo(`relationship ${id}`, () => relationshipService.deleteRelationship(id));
        for (const table of created.modules.reverse()) await undo(`module ${table}`, () => moduleService.deleteModuleSchema(table));
        for (const id of created.lists.reverse()) await undo(`list ${id}`, () => valueListService.remove(id));
        await executeQuery(`DELETE FROM \`${PACKAGES_TABLE}\` WHERE name = ?`, [pkg.name]);
        throw err;
    }

    return { adopted: false, ...created };
};

module.exports = { exportPackage, installPackage, getInstalledPackage, PackageError, PACKAGES_TABLE };

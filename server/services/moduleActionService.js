const registry = require('../moduleActions/registry');
const moduleService = require('./moduleService');
const { isAdminUser, hasModulePermission } = require('../middlewares/authorizeModule');
const { t } = require('../i18n');

const { ModuleActionError } = registry;

const isEmpty = (value) => value === undefined || value === null || String(value).trim() === ''
    || (Array.isArray(value) && value.length === 0);

// Admin-only actions need an admin; the others need the action's module permission
const canRun = (definition, user) => (
    isAdminUser(user) || (!definition.adminOnly && hasModulePermission(user, definition.module, definition.permission || 'read'))
);

// A field with `showWhen: { field, equals | in }` only applies while that other input matches
const isFieldVisible = (field, values) => {
    const rule = field.showWhen;
    if (!rule?.field) return true;
    const current = values[rule.field];
    if (Array.isArray(rule.in)) return rule.in.map(String).includes(String(current ?? ''));
    return String(current ?? '') === String(rule.equals ?? '');
};

const resolve = async (source, context) => (typeof source === 'function' ? (await source(context)) || [] : (source || []));

// The form of an action as steps; an action with plain `fields` is a single step
const resolveSteps = async (definition, context) => {
    if (Array.isArray(definition.steps) && definition.steps.length) {
        return Promise.all(definition.steps.map(async (step, index) => ({
            key: step.key || `step_${index + 1}`,
            title: step.title || t('Step {index}', { index: index + 1 }),
            description: step.description || '',
            fields: await resolve(step.fields, context)
        })));
    }
    return [{ key: 'main', title: definition.name || definition.key, description: '', fields: await resolve(definition.fields, context) }];
};

/*
 * Lists, previews and runs the module actions of server/moduleActions (see its registry for the
 * definition format). Record actions (scope "record") run on one record the user can read.
 */
class ModuleActionService {
    // The record a record action runs on, as the user may see it (team access applies)
    async loadRecord(tableName, recordId, user) {
        const id = Number(recordId);
        if (!Number.isInteger(id) || id <= 0) throw new ModuleActionError(t('Choose the record to run this action on.'));
        if (!hasModulePermission(user, tableName, 'read')) throw new ModuleActionError(t('You cannot open this record.'), 403);
        const { rows } = await moduleService.getModuleDataAndSchema(tableName, [{ field: 'id', operator: '=', value: id }], { user });
        if (!rows.length) throw new ModuleActionError(t('The record does not exist or you cannot open it.'), 404);
        return rows[0];
    }

    async buildContext(definition, tableName, recordId, user) {
        const context = { tableName, user, recordId: null, record: null };
        if (definition.scope === 'record') {
            context.record = await this.loadRecord(tableName, recordId, user);
            context.recordId = context.record.id;
        }
        return context;
    }

    async getRunnable(tableName, key, user) {
        const definition = registry.getAction(tableName, key);
        if (!definition) throw new ModuleActionError(t('This action does not exist.'), 404);
        if (!canRun(definition, user)) throw new ModuleActionError(t('You are not allowed to run this action.'), 403);
        return definition;
    }

    // Only the form's inputs reach the action: hidden ones are dropped, visible required ones must be filled
    async collectInput(definition, context, input = {}) {
        const steps = await resolveSteps(definition, context);
        const fields = steps.flatMap((step) => step.fields);
        const values = {};
        for (const field of fields) values[field.key] = input?.[field.key] ?? field.default;
        for (const field of fields) {
            if (!isFieldVisible(field, values)) {
                delete values[field.key];
            } else if (field.required && isEmpty(values[field.key])) {
                throw new ModuleActionError(t('{label} is required.', { label: field.label || field.key }));
            }
        }
        return values;
    }

    /*
     * The actions the user may run: module actions (list toolbar) or, with a record id, the record
     * actions of that record (record Actions menu), with their forms prefilled for it.
     */
    async listForModule(tableName, user, { recordId } = {}) {
        const scope = recordId ? 'record' : 'module';
        const actions = registry.getModuleActions(tableName)
            .filter((definition) => definition.scope === scope && canRun(definition, user));
        if (!actions.length) return [];

        const record = scope === 'record' ? await this.loadRecord(tableName, recordId, user) : null;
        return Promise.all(actions.map(async (definition) => {
            const context = { tableName, user, recordId: record?.id ?? null, record };
            const steps = await resolveSteps(definition, context);
            return {
                key: definition.key,
                name: definition.name || definition.key,
                description: definition.description || '',
                icon: definition.icon || null,
                scope,
                submitLabel: definition.submitLabel || t('Run'),
                steps,
                // Single-step actions keep the flat form the dialog always used
                fields: steps.length === 1 ? steps[0].fields : steps.flatMap((step) => step.fields),
                hasPreview: typeof definition.preview === 'function'
            };
        }));
    }

    // What running the action would do, for the review step: { sections, warnings }
    async preview(tableName, key, { recordId, input } = {}, user) {
        const definition = await this.getRunnable(tableName, key, user);
        if (typeof definition.preview !== 'function') throw new ModuleActionError(t('This action has no review step.'));
        const context = await this.buildContext(definition, tableName, recordId, user);
        const values = await this.collectInput(definition, context, input);
        const result = await definition.preview({ ...context, input: values });
        return { sections: result?.sections || [], warnings: result?.warnings || [] };
    }

    async run(tableName, key, { recordId, input } = {}, user) {
        const definition = await this.getRunnable(tableName, key, user);
        const context = await this.buildContext(definition, tableName, recordId, user);
        const values = await this.collectInput(definition, context, input);
        const result = await definition.run({ ...context, input: values });
        return { message: result?.message || t('Done.'), results: result?.results || [] };
    }
}

module.exports = new ModuleActionService();
module.exports.ModuleActionError = ModuleActionError;
module.exports.isFieldVisible = isFieldVisible;

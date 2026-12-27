const { executeQuery } = require('../db');
const { SYSTEM_FIELDS } = require('./systemFields');
const valueListService = require('./valueListService');
const emailAccountService = require('./emailAccountService');
const outboundEmailService = require('./outboundEmailService');
const emailLogService = require('./emailLogService');
const aiSettingsService = require('./aiSettingsService');
const ollamaService = require('./ollamaService');
const engine = require('./workflowEngine');
const workflowAi = require('./workflowAi');
const workflowRunService = require('./workflowRunService');
const { fieldLabel, listItemLabel, moduleLabel, t } = require('../i18n');

/*
 * Workflows: graphs an admin draws in the Workflow Designer (Admin › Workflows) for a module. When a
 * record of the module is created or updated, every enabled workflow of the module whose start event
 * matches runs its steps, following the arrows (see workflowEngine.js for the definition format).
 *
 * Runs happen after the record is saved and before the save request answers, so field changes are
 * in the saved record and messages reach the user who saved it. Emails are sent in the background.
 * A failing workflow never fails the save: the user gets a warning and the error is logged.
 *
 * Timer steps pause their branch: the run puts an item in the shared queue (workflow_queue), due at
 * the end of the timer, and workflowScheduler.js runs the steps after the timer when it is due. The
 * queue lives in the database so that every server instance polls it; an item is claimed by one
 * instance only (a conditional UPDATE). Messages of delayed steps can't reach a save that has
 * long answered: they are sent as in-app notifications to the user who saved.
 */

const TABLE = 'workflows';
const QUEUE_TABLE = 'workflow_queue';
// A failing queue item is tried this many times, a minute apart, then marked failed
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 60 * 1000;
// A claimed item not finished after this long was dropped by a stopped server: it is tried again
const STALE_LOCK_MS = 10 * 60 * 1000;
const QUEUE_BATCH = 25;
// The designer doesn't wait long for the list of AI models
const MODEL_LIST_TIMEOUT_MS = 4000;
const MAX_NAME_LENGTH = 255;
const IDENTIFIER = /^[a-z0-9_]+$/i;
// Fields a workflow can't set (managed by the database or never written in plain text)
const UNSETTABLE_TYPES = ['PASSWORD', 'FILE'];
const SYSTEM_MODULE_PATHS = { users: '/users', teams: '/admin/teams' };

const { WorkflowError, fail } = engine;

const clientUrl = () => (process.env.CLIENT_ORIGIN || 'http://localhost:3000').replace(/\/+$/, '');
const recordLink = (tableName, recordId) => `${clientUrl()}${SYSTEM_MODULE_PATHS[tableName] || `/modules/${tableName}`}/${recordId}`;

// "status = in_process, title = CEO" for the run log (long values cut)
const describeValues = (values) => Object.entries(values || {})
    .map(([field, value]) => {
        const text = value === null || value === undefined || value === '' ? '(empty)' : String(value);
        return `${field} = ${text.length > 80 ? `${text.slice(0, 79)}…` : text}`;
    })
    .join(', ');

const parseJson = (value, fallback) => {
    try {
        return value ? JSON.parse(value) : fallback;
    } catch (err) {
        return fallback;
    }
};

const parseDefinition = (value) => {
    if (!value) return { nodes: [], edges: [] };
    if (typeof value === 'object') return value;
    try {
        return JSON.parse(value);
    } catch (err) {
        return { nodes: [], edges: [] };
    }
};

const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const toRow = (row) => ({
    id: row.id,
    name: row.name,
    module_name: row.module_name,
    description: row.description || '',
    enabled: Boolean(row.enabled),
    date_entered: row.date_entered,
    date_modified: row.date_modified
});

class WorkflowService {
    constructor() {
        // Module table → enabled workflows [{ id, name, definition }]
        this.cache = new Map();
    }

    async ensureTable() {
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${TABLE}\` (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                module_name VARCHAR(100) NOT NULL,
                description TEXT NULL,
                enabled TINYINT(1) NOT NULL DEFAULT 1,
                definition LONGTEXT NULL,
                date_entered ${SYSTEM_FIELDS.date_entered},
                date_modified ${SYSTEM_FIELDS.date_modified},
                KEY idx_workflows_module (module_name)
            )
        `);
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${QUEUE_TABLE}\` (
                id INT AUTO_INCREMENT PRIMARY KEY,
                workflow_id INT NOT NULL,
                module_name VARCHAR(100) NOT NULL,
                record_id INT NOT NULL,
                node_id VARCHAR(64) NOT NULL,
                run_id INT NULL,
                start_ids TEXT NULL,
                user_data TEXT NULL,
                run_at DATETIME NOT NULL,
                status VARCHAR(20) NOT NULL DEFAULT 'pending',
                attempts INT NOT NULL DEFAULT 0,
                locked_at DATETIME NULL,
                last_error TEXT NULL,
                date_entered ${SYSTEM_FIELDS.date_entered},
                date_modified ${SYSTEM_FIELDS.date_modified},
                KEY idx_workflow_queue_due (status, run_at),
                KEY idx_workflow_queue_workflow (workflow_id)
            )
        `);
        // Queues created before runs were tracked
        const runColumn = await executeQuery(
            `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'run_id'`,
            [QUEUE_TABLE]
        );
        if (!runColumn.length) await executeQuery(`ALTER TABLE \`${QUEUE_TABLE}\` ADD \`run_id\` INT NULL`);
        await workflowRunService.ensureTable();
    }

    // --- Configuration (admin) ---

    async list(moduleName = null) {
        const rows = moduleName
            ? await executeQuery(`SELECT * FROM \`${TABLE}\` WHERE module_name = ? ORDER BY name`, [moduleName])
            : await executeQuery(`SELECT * FROM \`${TABLE}\` ORDER BY module_name, name`);
        const modules = await executeQuery('SELECT table_name, display_name FROM registry_modules');
        const names = new Map(modules.map((module) => [module.table_name, moduleLabel(module.table_name, module.display_name)]));
        const counts = await executeQuery(
            `SELECT workflow_id, COUNT(*) AS waiting FROM \`${QUEUE_TABLE}\` WHERE status IN ('pending', 'running') GROUP BY workflow_id`
        );
        const waiting = new Map(counts.map((row) => [row.workflow_id, Number(row.waiting)]));
        return rows.map((row) => {
            const definition = parseDefinition(row.definition);
            return {
                ...toRow(row),
                moduleDisplayName: names.get(row.module_name) || row.module_name,
                stepCount: (definition.nodes || []).length,
                waitingCount: waiting.get(row.id) || 0
            };
        });
    }

    async get(id) {
        const rows = await executeQuery(`SELECT * FROM \`${TABLE}\` WHERE id = ?`, [id]);
        if (!rows.length) return null;
        const definition = parseDefinition(rows[0].definition);
        return { ...toRow(rows[0]), definition, problems: engine.describeProblems(definition) };
    }

    /*
     * What the designer needs about a module: its fields (with list items for LIST fields) and the
     * outbound email accounts.
     */
    async getModuleMeta(moduleName) {
        if (!IDENTIFIER.test(moduleName || '')) fail(t('Invalid module.'));
        const [module] = await executeQuery('SELECT table_name, display_name FROM registry_modules WHERE table_name = ?', [moduleName]);
        if (!module) fail(t('Module not found.'), 404);

        const rows = await executeQuery(
            'SELECT field_name, field_type, related_table, list_id FROM registry_module_fields WHERE module_table_name = ? ORDER BY field_name',
            [moduleName]
        );
        const items = await valueListService.getItems(rows.filter((row) => row.field_type === 'LIST').map((row) => row.list_id));
        const fields = rows.map((row) => ({
            name: row.field_name,
            label: fieldLabel(moduleName, row.field_name),
            type: row.field_type,
            relatedTable: row.related_table || null,
            options: row.field_type === 'LIST'
                ? (items.get(row.list_id) || []).map((item) => ({ ...item, label: listItemLabel(row.list_id, item.key, item.label) }))
                : null,
            settable: !UNSETTABLE_TYPES.includes(row.field_type) && !['date_entered', 'date_modified'].includes(row.field_name)
        }));

        let emailAccounts = [];
        try {
            emailAccounts = (await emailAccountService.list('outbound')).map((account) => ({ id: String(account.id), name: account.name, isDefault: Boolean(account.isDefault) }));
        } catch (err) {
            console.error('Workflow designer: failed to load the outbound email accounts:', err);
        }

        return {
            module: { tableName: module.table_name, displayName: moduleLabel(module.table_name, module.display_name) },
            fields,
            emailAccounts,
            operators: Object.entries(engine.OPERATORS).map(([value, { label, needsValue }]) => ({ value, label, needsValue })),
            ai: await this.getAiInfo(),
            aiOutputTypes: workflowAi.OUTPUT_TYPES
        };
    }

    // Whether the AI provider is set up, its default model and the models installed (for AI steps)
    async getAiInfo() {
        try {
            const settings = await aiSettingsService.getSettings();
            let models = [];
            if (settings.ollamaUrl) {
                models = await Promise.race([
                    ollamaService.listModels(settings.ollamaUrl).then((list) => list.map((model) => model.name)),
                    new Promise((resolve) => { setTimeout(() => resolve([]), MODEL_LIST_TIMEOUT_MS).unref?.(); })
                ]).catch(() => []);
            }
            return { configured: settings.configured, model: settings.model || '', models };
        } catch (err) {
            return { configured: false, model: '', models: [] };
        }
    }

    // The module's fields as the AI step needs them: [{ name, type, options }] (options of LIST fields)
    async getFieldInfo(moduleName) {
        const rows = await executeQuery(
            'SELECT field_name, field_type, list_id FROM registry_module_fields WHERE module_table_name = ?',
            [moduleName]
        );
        const items = await valueListService.getItems(rows.filter((row) => row.field_type === 'LIST').map((row) => row.list_id));
        return rows.map((row) => ({
            name: row.field_name,
            type: row.field_type,
            options: row.field_type === 'LIST' ? (items.get(row.list_id) || []) : null
        }));
    }

    async validatePayload(body = {}, existing = null) {
        const name = String(body.name ?? existing?.name ?? '').trim();
        if (!name) fail(t('Enter a name for the workflow.'));
        if (name.length > MAX_NAME_LENGTH) fail(t('The name can have at most {maxNameLength} characters.', { maxNameLength: MAX_NAME_LENGTH }));

        const moduleName = String(body.module_name ?? existing?.module_name ?? '');
        if (!IDENTIFIER.test(moduleName)) fail(t('Choose the module of the workflow.'));
        if (existing && moduleName !== existing.module_name) fail(t('A workflow\'s module can\'t be changed.'));
        const fieldRows = await executeQuery('SELECT field_name, field_type FROM registry_module_fields WHERE module_table_name = ?', [moduleName]);
        if (!fieldRows.length) fail(t('Module not found.'), 404);

        const definition = engine.sanitizeDefinition(
            body.definition ?? existing?.definition ?? { nodes: [], edges: [] },
            [...fieldRows.map((row) => row.field_name.toLowerCase()), 'id']
        );
        // AI steps can only fill fields whose values the model can write
        const types = new Map(fieldRows.map((row) => [row.field_name.toLowerCase(), row.field_type]));
        for (const node of definition.nodes.filter((item) => item.type === 'ai_prompt')) {
            const bad = node.config.outputs.find((output) => !workflowAi.OUTPUT_TYPES.includes(types.get(output.field.toLowerCase())));
            if (bad) fail(t('The AI can\'t fill the field "{field}" ({types} fields aren\'t supported).', { field: bad.field, types: types.get(bad.field.toLowerCase()) }));
        }

        return {
            name,
            moduleName,
            description: String(body.description ?? existing?.description ?? '').slice(0, 2000),
            enabled: body.enabled === undefined ? (existing ? existing.enabled : true) : Boolean(body.enabled),
            definition
        };
    }

    async create(body) {
        const payload = await this.validatePayload(body);
        const result = await executeQuery(
            `INSERT INTO \`${TABLE}\` (name, module_name, description, enabled, definition) VALUES (?, ?, ?, ?, ?)`,
            [payload.name, payload.moduleName, payload.description, payload.enabled ? 1 : 0, JSON.stringify(payload.definition)]
        );
        this.cache.delete(payload.moduleName);
        return result.insertId;
    }

    async update(id, body) {
        const existing = await this.get(id);
        if (!existing) fail(t('Workflow not found.'), 404);
        const payload = await this.validatePayload(body, existing);
        await executeQuery(
            `UPDATE \`${TABLE}\` SET name = ?, description = ?, enabled = ?, definition = ? WHERE id = ?`,
            [payload.name, payload.description, payload.enabled ? 1 : 0, JSON.stringify(payload.definition), id]
        );
        this.cache.delete(payload.moduleName);
    }

    async remove(id) {
        const existing = await this.get(id);
        if (!existing) fail(t('Workflow not found.'), 404);
        const queued = await executeQuery(`SELECT run_id FROM \`${QUEUE_TABLE}\` WHERE workflow_id = ?`, [id]);
        await executeQuery(`DELETE FROM \`${QUEUE_TABLE}\` WHERE workflow_id = ?`, [id]);
        await workflowRunService.closeOrphaned(queued.map((row) => row.run_id), t('The workflow was deleted.'));
        await executeQuery(`DELETE FROM \`${TABLE}\` WHERE id = ?`, [id]);
        this.cache.delete(existing.module_name);
    }

    async deleteModuleWorkflows(moduleName) {
        await executeQuery(`DELETE FROM \`${QUEUE_TABLE}\` WHERE module_name = ?`, [moduleName]);
        await workflowRunService.deleteModuleRuns(moduleName);
        await executeQuery(`DELETE FROM \`${TABLE}\` WHERE module_name = ?`, [moduleName]);
        this.cache.delete(moduleName);
    }

    // --- Execution ---

    async getEnabled(tableName) {
        if (!this.cache.has(tableName)) {
            const rows = await executeQuery(
                `SELECT id, name, definition FROM \`${TABLE}\` WHERE module_name = ? AND enabled = 1 ORDER BY id`,
                [tableName]
            );
            this.cache.set(tableName, rows.map((row) => ({ id: row.id, name: row.name, definition: parseDefinition(row.definition) })));
        }
        return this.cache.get(tableName);
    }

    /*
     * Runs the module's workflows for a saved record.
     * context: { event: 'create' | 'update', tableName, recordId, before, after, user }
     * Resolves to the messages to show the user: [{ severity, display, title, message }]
     */
    async run(context) {
        const messages = [];
        let workflows;
        try {
            workflows = await this.getEnabled(context.tableName);
        } catch (err) {
            console.error(`Failed to load the workflows of ${context.tableName}:`, err);
            return messages;
        }

        for (const workflow of workflows) {
            let tracker = null;
            try {
                const startIds = engine.matchingStarts(workflow.definition, context).map((node) => node.id);
                if (!startIds.length) continue;
                tracker = await workflowRunService.start(workflow, context);
                await this.executeSteps(workflow, engine.plan(workflow.definition, context), context, messages, startIds, tracker);
                await tracker.finish();
            } catch (err) {
                console.error(`Workflow "${workflow.name}" (#${workflow.id}) failed on ${context.tableName} #${context.recordId}:`, err);
                if (tracker) {
                    tracker.fail(err);
                    await tracker.finish().catch((logError) => console.error('Failed to log the workflow run:', logError));
                }
                messages.push({
                    severity: 'warning',
                    display: 'toast',
                    title: '',
                    message: t('The record was saved, but the workflow "{name}" failed: {message}', { name: workflow.name, message: err.message })
                });
            }
        }
        return messages;
    }

    /*
     * Values for the placeholders of `texts`: the saved record, plus the records linked through the
     * relationship fields named by {{<field>.<column>}} placeholders.
     */
    async renderContext(context, ...texts) {
        const related = {};
        const record = context.after || {};
        const wanted = engine.relatedFieldsOf(...texts);
        if (wanted.length) {
            const links = await executeQuery(
                `SELECT field_name, related_table FROM registry_module_fields WHERE module_table_name = ? AND field_type = 'RELATIONSHIP'`,
                [context.tableName]
            );
            for (const link of links) {
                const field = link.field_name.toLowerCase();
                const linkedId = Number(record[link.field_name]);
                if (!wanted.includes(field) || !linkedId || !IDENTIFIER.test(link.related_table || '')) continue;
                const rows = await executeQuery(`SELECT * FROM \`${link.related_table}\` WHERE id = ?`, [linkedId]);
                if (rows[0]) related[field] = rows[0];
            }
        }
        return {
            record,
            recordId: context.recordId,
            user: context.user,
            now: new Date(),
            recordLink: recordLink(context.tableName, context.recordId),
            related
        };
    }

    // Runs planned steps, logging them in the run; timers and AI operations go to the queue
    async executeSteps(workflow, steps, context, messages, startIds, tracker = null) {
        for (const step of steps) {
            if (engine.QUEUED_TYPES.includes(step.type)) {
                const runAt = await this.enqueue(workflow, step, context, startIds, tracker);
                tracker?.step(step, 'waiting', step.type === 'timer'
                    ? t('Waiting until {runAt}', { runAt: runAt.toISOString() })
                    : t('AI job added to the queue'));
            } else {
                try {
                    const detail = await this.runStep(step, workflow, context, messages);
                    tracker?.step(step, 'done', detail);
                } catch (err) {
                    tracker?.step(step, 'failed', err.message);
                    throw err;
                }
            }
        }
    }

    // Resolves to when the queued step is due
    async enqueue(workflow, timer, context, startIds, tracker = null) {
        const user = context.user ? { id: context.user.id ?? null, email: context.user.email ?? null, is_admin: Boolean(context.user.is_admin) } : null;
        // AI jobs are due at once; timers when they end
        const runAt = new Date(Date.now() + (timer.type === 'timer' ? engine.delayOf(timer) : 0));
        await executeQuery(
            `INSERT INTO \`${QUEUE_TABLE}\` (workflow_id, module_name, record_id, node_id, run_id, start_ids, user_data, run_at, status, attempts)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
            [workflow.id, context.tableName, context.recordId, timer.id, tracker?.id || null, JSON.stringify(startIds || []), JSON.stringify(user), runAt]
        );
        return runAt;
    }

    // Runs one step; resolves to what it did, for the run log
    async runStep(step, workflow, context, messages) {
        const config = step.config || {};
        switch (step.type) {
            case 'start':
                return context.event === 'create' ? t('Started by the creation of the record') : t('Started by an update of the record');
            case 'change_fields': {
                const data = await this.changeFields(config, context);
                return describeValues(data) || t('Nothing to change');
            }
            case 'send_email': {
                const values = await this.renderContext(context, config.to, config.cc, config.subject, config.body);
                const to = this.sendEmail(config, workflow, context, values);
                return to ? t('Email "{engine}" to {to} handed to the mail server', { engine: engine.renderTemplate(config.subject, values), to }) : t('No recipient: not sent');
            }
            case 'show_message': {
                const values = await this.renderContext(context, config.title, config.message);
                const message = engine.renderTemplate(config.message, values);
                if (!message.trim()) return t('Empty message: nothing shown');
                messages.push({
                    severity: config.severity || 'info',
                    display: config.display || 'toast',
                    title: engine.renderTemplate(config.title, values),
                    message
                });
                return `${context.background ? t('Sent as a notification') : t('Shown to the user')}: ${message}`;
            }
            case 'stop':
                return t('End of the branch');
            default:
                return '';
        }
    }

    // Writes the assignments to the record (without running workflows again) and refreshes context.after
    async changeFields(config, context) {
        const values = await this.renderContext(context, ...(config.assignments || []).map((assignment) => assignment.value));
        const data = {};
        for (const { field, value } of config.assignments || []) {
            data[field] = engine.renderTemplate(value, values);
        }
        if (!Object.keys(data).length) return data;

        // Required lazily: moduleService requires this service
        // eslint-disable-next-line global-require
        const moduleService = require('./moduleService');
        await moduleService.updateModuleRecord(context.tableName, context.recordId, data, {
            user: context.user,
            skipWorkflows: true,
            ignoreReadOnly: true
        });
        context.after = await moduleService.getRecordRow(context.tableName, context.recordId);
        return data;
    }

    // Started in the background: a slow mail server never delays the save. Failures go to the email log.
    sendEmail(config, workflow, context, values) {
        const to = engine.renderTemplate(config.to, values).trim();
        const cc = engine.renderTemplate(config.cc, values).trim();
        const subject = engine.renderTemplate(config.subject, values);
        const text = engine.renderTemplate(config.body, values);
        const html = escapeHtml(text).replace(/\r?\n/g, '<br>');
        const meta = { source: 'workflow', workflowId: workflow.id, workflow: workflow.name, tableName: context.tableName, recordId: context.recordId };

        setImmediate(async () => {
            try {
                if (!to) {
                    await emailLogService.warning('notification', 'workflow', `Not sent: the workflow "${workflow.name}" has no recipient for ${context.tableName} #${context.recordId}.`, { details: meta });
                    return;
                }
                await outboundEmailService.sendMail({ to, cc: cc || undefined, subject, text, html }, config.accountId || null, meta);
            } catch (err) {
                // Sending failures are already in the email log
                if (!err.emailLogged) {
                    try {
                        await emailLogService.error('notification', 'workflow', `The workflow "${workflow.name}" couldn't send its email for ${context.tableName} #${context.recordId}: ${err.message}`, { details: meta, error: err });
                    } catch (logError) {
                        console.error('Workflow email failed:', err, logError);
                    }
                }
            }
        });
        return to;
    }

    // --- Queue of timers (see workflowScheduler.js) ---

    // Items of a workflow still waiting, running or failed, soonest first
    async listQueue(workflowId) {
        const rows = await executeQuery(
            `SELECT id, record_id, node_id, run_at, status, attempts, last_error, date_entered FROM \`${QUEUE_TABLE}\`
             WHERE workflow_id = ? ORDER BY run_at LIMIT 500`,
            [workflowId]
        );
        return rows.map((row) => ({
            id: row.id,
            recordId: row.record_id,
            nodeId: row.node_id,
            runAt: row.run_at,
            status: row.status,
            attempts: row.attempts,
            lastError: row.last_error || '',
            queuedAt: row.date_entered
        }));
    }

    async cancelQueueItem(itemId, user = null) {
        const [item] = await executeQuery(`SELECT run_id FROM \`${QUEUE_TABLE}\` WHERE id = ?`, [itemId]);
        const result = await executeQuery(`DELETE FROM \`${QUEUE_TABLE}\` WHERE id = ? AND status <> 'running'`, [itemId]);
        if (!result.affectedRows) fail(t('This item is running or no longer in the queue.'), 404);
        await workflowRunService.closeOrphaned([item?.run_id], t('Cancelled by {email}.', { email: user?.email || t('an administrator') }));
    }

    // The workflow runs of a record (Actions › Workflow Processes): { inProgress, finished }
    async listRecordRuns(moduleName, recordId) {
        if (!IDENTIFIER.test(moduleName || '')) fail(t('Invalid module.'));
        const workflows = await executeQuery(`SELECT id, definition FROM \`${TABLE}\` WHERE module_name = ?`, [moduleName]);
        const nodes = new Map(workflows.map((row) => [row.id, parseDefinition(row.definition).nodes || []]));
        const labelOfStep = (workflowId, nodeId) => workflowRunService.labelOf((nodes.get(workflowId) || []).find((node) => node.id === nodeId));
        return workflowRunService.listForRecord(moduleName, Number(recordId), labelOfStep);
    }

    // Makes a waiting (or failed) item due now
    async runQueueItemNow(itemId) {
        const result = await executeQuery(
            `UPDATE \`${QUEUE_TABLE}\` SET run_at = ?, status = 'pending', attempts = 0, last_error = NULL WHERE id = ? AND status IN ('pending', 'failed')`,
            [new Date(), itemId]
        );
        if (!result.affectedRows) fail(t('This item is running or no longer in the queue.'), 404);
    }

    // Items claimed by a server that stopped before finishing them go back to the queue
    async releaseStaleItems() {
        await executeQuery(
            `UPDATE \`${QUEUE_TABLE}\` SET status = 'pending', locked_at = NULL WHERE status = 'running' AND locked_at < ?`,
            [new Date(Date.now() - STALE_LOCK_MS)]
        );
    }

    // Ids of the items due now
    async dueItemIds() {
        const rows = await executeQuery(
            `SELECT id FROM \`${QUEUE_TABLE}\` WHERE status = 'pending' AND run_at <= ? ORDER BY run_at, id LIMIT ${QUEUE_BATCH}`,
            [new Date()]
        );
        return rows.map((row) => row.id);
    }

    // Claims a due item for this server; resolves to the item, or null when another server took it
    async claim(itemId) {
        const result = await executeQuery(
            `UPDATE \`${QUEUE_TABLE}\` SET status = 'running', locked_at = ?, attempts = attempts + 1 WHERE id = ? AND status = 'pending'`,
            [new Date(), itemId]
        );
        if (!result.affectedRows) return null;
        const rows = await executeQuery(`SELECT * FROM \`${QUEUE_TABLE}\` WHERE id = ?`, [itemId]);
        return rows[0] || null;
    }

    /*
     * Runs the steps after the timer of a claimed item. The item leaves the queue when done, or when
     * its workflow, timer or record no longer exists; failures are tried again a minute later, up to
     * MAX_ATTEMPTS times.
     */
    async processItem(item) {
        const done = () => executeQuery(`DELETE FROM \`${QUEUE_TABLE}\` WHERE id = ?`, [item.id]);
        let tracker = null;
        let node = null;
        try {
            tracker = await workflowRunService.resume(item.run_id);
            const workflow = await this.get(item.workflow_id);
            node = workflow?.definition?.nodes?.find((candidate) => candidate.id === item.node_id && engine.QUEUED_TYPES.includes(candidate.type)) || null;
            const stopWith = async (reason) => {
                await done();
                tracker?.note(reason, 'skipped');
                await tracker?.finish('cancelled');
            };
            if (!workflow) return await stopWith(t('The workflow was deleted.'));
            if (!workflow.enabled) return await stopWith(t('The workflow was disabled: stopped.'));
            if (!node) return await stopWith(t('The step was removed from the workflow: stopped.'));

            // eslint-disable-next-line global-require
            const moduleService = require('./moduleService');
            const record = await moduleService.getRecordRow(item.module_name, item.record_id);
            if (!record) return await stopWith(t('The record was deleted.'));

            const startIds = parseJson(item.start_ids, []);
            if (node.type === 'timer') {
                if (node.config?.recheck && !engine.startStillHolds(workflow.definition, startIds, record)) {
                    await done();
                    tracker?.step(node, 'skipped', t('Time is up, but the record no longer meets the start conditions: stopped.'));
                    await tracker?.finish('stopped');
                    return undefined;
                }
                tracker?.step(node, 'done', t('Time is up'));
            }

            const context = {
                event: 'timer',
                background: true,
                tableName: item.module_name,
                recordId: item.record_id,
                before: null,
                after: record,
                user: parseJson(item.user_data, null)
            };
            if (node.type === 'ai_prompt') {
                await tracker?.flush('running');
                await this.runAiStep(node, workflow, context, { lastAttempt: item.attempts >= MAX_ATTEMPTS, tracker });
            }
            const messages = [];
            const steps = engine.plan(workflow.definition, context, { fromNodeId: node.id });
            await this.executeSteps(workflow, steps, context, messages, startIds, tracker);
            await this.notify(workflow, context, messages);
            await done();
            await tracker?.finish();
            return undefined;
        } catch (err) {
            console.error(`Workflow queue item #${item.id} (workflow #${item.workflow_id}, ${item.module_name} #${item.record_id}) failed:`, err);
            const failed = item.attempts >= MAX_ATTEMPTS;
            await executeQuery(
                `UPDATE \`${QUEUE_TABLE}\` SET status = ?, locked_at = NULL, last_error = ?, run_at = ? WHERE id = ?`,
                [failed ? 'failed' : 'pending', String(err.message || err).slice(0, 2000), new Date(Date.now() + RETRY_DELAY_MS), item.id]
            );
            if (tracker) {
                if (failed) tracker.fail(new Error(t('{workflowRunService} failed after {attempts} attempts: {message}', { workflowRunService: workflowRunService.labelOf(node), attempts: item.attempts, message: err.message })));
                else tracker.step(node, 'retry', t('Attempt {attempts} of {maxAttempts} failed, trying again in a minute: {message}', { attempts: item.attempts, maxAttempts: MAX_ATTEMPTS, message: err.message }));
                await tracker.finish().catch((logError) => console.error('Failed to log the workflow run:', logError));
            }
            return undefined;
        }
    }

    /*
     * Asks the AI provider what to write in the AI step's output fields of a record.
     * Resolves to { prompt, answer, values, outcomes } (see workflowAi.resolveOutputs); throws when
     * the provider fails, unless `fallback`: then the defaults are used and `error` says why.
     */
    async askAi(config, context, { fallback = false } = {}) {
        const fields = await this.getFieldInfo(context.tableName);
        const targets = workflowAi.usableTargets(config.outputs, fields);
        if (!targets.length) fail(t('Choose the fields the AI answer goes to.'));

        const values = await this.renderContext(context, config.prompt, ...targets.map((target) => target.default));
        const renderDefault = (text) => engine.renderTemplate(text, values);
        const prompt = workflowAi.buildPrompt(engine.renderTemplate(config.prompt, values), targets);

        let answer = null;
        let error = '';
        try {
            const settings = await aiSettingsService.getSettings();
            const model = config.model || settings.model;
            if (!settings.ollamaUrl || !model) fail(t('The AI provider is not set up: choose the Ollama server and model in Admin › AI Search Settings.'));
            answer = await ollamaService.chatJson(settings.ollamaUrl, {
                model,
                system: workflowAi.SYSTEM_PROMPT,
                prompt,
                format: workflowAi.buildSchema(targets),
                numPredict: workflowAi.answerTokens(targets)
            });
        } catch (err) {
            if (!fallback) throw err;
            error = err.message;
        }
        return { prompt, answer, error, ...workflowAi.resolveOutputs(answer, targets, renderDefault) };
    }

    /*
     * Runs an AI step of a queued job and writes the answer to the record. A failing provider throws
     * (the job is tried again) until the last attempt, which writes the defaults instead.
     */
    async runAiStep(node, workflow, context, { lastAttempt = false, tracker = null } = {}) {
        const result = await this.askAi(node.config || {}, context, { fallback: lastAttempt });
        if (result.error) {
            console.warn(`Workflow "${workflow.name}": AI step failed for ${context.tableName} #${context.recordId}, defaults used: ${result.error}`);
        }
        const summary = result.outcomes.map((outcome) => {
            const value = result.values[outcome.field];
            if (outcome.source === 'ai') return `${outcome.field} = ${describeValues({ [outcome.field]: value }).split(' = ')[1]} (AI)`;
            if (outcome.source === 'default') return `${outcome.field} = ${describeValues({ [outcome.field]: value }).split(' = ')[1]} (default: ${outcome.reason})`;
            return t('{field} unchanged ({reason})', { field: outcome.field, reason: outcome.reason });
        }).join('; ');
        tracker?.step(node, 'done', result.error ? t('The AI failed ({error}); defaults written: {summary}', { error: result.error, summary }) : summary);
        if (!Object.keys(result.values).length) return;

        // eslint-disable-next-line global-require
        const moduleService = require('./moduleService');
        await moduleService.updateModuleRecord(context.tableName, context.recordId, result.values, {
            user: context.user,
            skipWorkflows: true,
            ignoreReadOnly: true
        });
        context.after = await moduleService.getRecordRow(context.tableName, context.recordId);
    }

    // Designer "Test": runs an AI step's settings on a record without writing anything
    async testAiStep(moduleName, recordId, config, user) {
        if (!IDENTIFIER.test(moduleName || '')) fail(t('Invalid module.'));
        if (!Number.isInteger(Number(recordId)) || Number(recordId) <= 0) fail(t('Enter the ID of a record to test with.'));
        // eslint-disable-next-line global-require
        const moduleService = require('./moduleService');
        const record = await moduleService.getRecordRow(moduleName, Number(recordId));
        if (!record) fail(t('There is no record #{recordId} in this module.', { recordId }), 404);
        const clean = engine.sanitizeDefinition({ nodes: [{ id: 'test', type: 'ai_prompt', config }], edges: [] }).nodes[0].config;
        const context = { event: 'test', tableName: moduleName, recordId: Number(recordId), before: null, after: record, user };
        try {
            const { prompt, answer, values, outcomes } = await this.askAi(clean, context);
            return { prompt, answer, values, outcomes };
        } catch (err) {
            if (err instanceof WorkflowError) throw err;
            fail(err.message || t('The AI request failed.'), 502);
        }
        return null;
    }

    // Messages of delayed steps become in-app notifications of the user who saved the record
    async notify(workflow, context, messages) {
        if (!messages.length) return;
        let notificationService = null;
        try {
            // eslint-disable-next-line global-require
            notificationService = require('./notificationService');
        } catch (err) {
            notificationService = null;
        }
        const userId = Number(context.user?.id);
        if (!notificationService?.create || !userId) {
            console.warn(`Workflow "${workflow.name}": ${messages.length} delayed message(s) for ${context.tableName} #${context.recordId} could not be delivered (no user to notify).`);
            return;
        }
        const path = `${SYSTEM_MODULE_PATHS[context.tableName] || `/modules/${context.tableName}`}/${context.recordId}`;
        for (const message of messages) {
            await notificationService.create(userId, {
                type: 'workflow',
                title: message.title || workflow.name,
                message: message.message,
                links: [{ label: t('Open record'), path }]
            });
        }
    }
}

const service = new WorkflowService();
service.WorkflowError = WorkflowError;

module.exports = service;

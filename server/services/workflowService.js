const { executeQuery } = require('../db');
const { SYSTEM_FIELDS } = require('./systemFields');
const valueListService = require('./valueListService');
const emailAccountService = require('./emailAccountService');
const outboundEmailService = require('./outboundEmailService');
const emailLogService = require('./emailLogService');
const engine = require('./workflowEngine');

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
const MAX_NAME_LENGTH = 255;
const IDENTIFIER = /^[a-z0-9_]+$/i;
// Fields a workflow can't set (managed by the database or never written in plain text)
const UNSETTABLE_TYPES = ['PASSWORD', 'FILE'];
const SYSTEM_MODULE_PATHS = { users: '/users', teams: '/admin/teams' };

const { WorkflowError, fail } = engine;

const clientUrl = () => (process.env.CLIENT_ORIGIN || 'http://localhost:3000').replace(/\/+$/, '');
const recordLink = (tableName, recordId) => `${clientUrl()}${SYSTEM_MODULE_PATHS[tableName] || `/modules/${tableName}`}/${recordId}`;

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
    }

    // --- Configuration (admin) ---

    async list(moduleName = null) {
        const rows = moduleName
            ? await executeQuery(`SELECT * FROM \`${TABLE}\` WHERE module_name = ? ORDER BY name`, [moduleName])
            : await executeQuery(`SELECT * FROM \`${TABLE}\` ORDER BY module_name, name`);
        const modules = await executeQuery('SELECT table_name, display_name FROM registry_modules');
        const names = new Map(modules.map((module) => [module.table_name, module.display_name]));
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
        if (!IDENTIFIER.test(moduleName || '')) fail('Invalid module.');
        const [module] = await executeQuery('SELECT table_name, display_name FROM registry_modules WHERE table_name = ?', [moduleName]);
        if (!module) fail('Module not found.', 404);

        const rows = await executeQuery(
            'SELECT field_name, field_type, related_table, list_id FROM registry_module_fields WHERE module_table_name = ? ORDER BY field_name',
            [moduleName]
        );
        const items = await valueListService.getItems(rows.filter((row) => row.field_type === 'LIST').map((row) => row.list_id));
        const fields = rows.map((row) => ({
            name: row.field_name,
            type: row.field_type,
            relatedTable: row.related_table || null,
            options: row.field_type === 'LIST' ? (items.get(row.list_id) || []) : null,
            settable: !UNSETTABLE_TYPES.includes(row.field_type) && !['date_entered', 'date_modified'].includes(row.field_name)
        }));

        let emailAccounts = [];
        try {
            emailAccounts = (await emailAccountService.list('outbound')).map((account) => ({ id: String(account.id), name: account.name, isDefault: Boolean(account.isDefault) }));
        } catch (err) {
            console.error('Workflow designer: failed to load the outbound email accounts:', err);
        }

        return {
            module: { tableName: module.table_name, displayName: module.display_name },
            fields,
            emailAccounts,
            operators: Object.entries(engine.OPERATORS).map(([value, { label, needsValue }]) => ({ value, label, needsValue }))
        };
    }

    async validatePayload(body = {}, existing = null) {
        const name = String(body.name ?? existing?.name ?? '').trim();
        if (!name) fail('Enter a name for the workflow.');
        if (name.length > MAX_NAME_LENGTH) fail(`The name can have at most ${MAX_NAME_LENGTH} characters.`);

        const moduleName = String(body.module_name ?? existing?.module_name ?? '');
        if (!IDENTIFIER.test(moduleName)) fail('Choose the module of the workflow.');
        if (existing && moduleName !== existing.module_name) fail("A workflow's module can't be changed.");
        const fieldRows = await executeQuery('SELECT field_name FROM registry_module_fields WHERE module_table_name = ?', [moduleName]);
        if (!fieldRows.length) fail('Module not found.', 404);

        const definition = engine.sanitizeDefinition(
            body.definition ?? existing?.definition ?? { nodes: [], edges: [] },
            [...fieldRows.map((row) => row.field_name.toLowerCase()), 'id']
        );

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
        if (!existing) fail('Workflow not found.', 404);
        const payload = await this.validatePayload(body, existing);
        await executeQuery(
            `UPDATE \`${TABLE}\` SET name = ?, description = ?, enabled = ?, definition = ? WHERE id = ?`,
            [payload.name, payload.description, payload.enabled ? 1 : 0, JSON.stringify(payload.definition), id]
        );
        this.cache.delete(payload.moduleName);
    }

    async remove(id) {
        const existing = await this.get(id);
        if (!existing) fail('Workflow not found.', 404);
        await executeQuery(`DELETE FROM \`${QUEUE_TABLE}\` WHERE workflow_id = ?`, [id]);
        await executeQuery(`DELETE FROM \`${TABLE}\` WHERE id = ?`, [id]);
        this.cache.delete(existing.module_name);
    }

    async deleteModuleWorkflows(moduleName) {
        await executeQuery(`DELETE FROM \`${QUEUE_TABLE}\` WHERE module_name = ?`, [moduleName]);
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
            try {
                const startIds = engine.matchingStarts(workflow.definition, context).map((node) => node.id);
                if (!startIds.length) continue;
                await this.executeSteps(workflow, engine.plan(workflow.definition, context), context, messages, startIds);
            } catch (err) {
                console.error(`Workflow "${workflow.name}" (#${workflow.id}) failed on ${context.tableName} #${context.recordId}:`, err);
                messages.push({
                    severity: 'warning',
                    display: 'toast',
                    title: '',
                    message: `The record was saved, but the workflow "${workflow.name}" failed: ${err.message}`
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

    // Runs planned steps; timers put what follows them in the queue
    async executeSteps(workflow, steps, context, messages, startIds) {
        for (const step of steps) {
            if (step.type === 'timer') await this.enqueue(workflow, step, context, startIds);
            else await this.runStep(step, workflow, context, messages);
        }
    }

    async enqueue(workflow, timer, context, startIds) {
        const user = context.user ? { id: context.user.id ?? null, email: context.user.email ?? null, is_admin: Boolean(context.user.is_admin) } : null;
        await executeQuery(
            `INSERT INTO \`${QUEUE_TABLE}\` (workflow_id, module_name, record_id, node_id, start_ids, user_data, run_at, status, attempts)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0)`,
            [workflow.id, context.tableName, context.recordId, timer.id, JSON.stringify(startIds || []), JSON.stringify(user), new Date(Date.now() + engine.delayOf(timer))]
        );
    }

    async runStep(step, workflow, context, messages) {
        const config = step.config || {};
        switch (step.type) {
            case 'change_fields':
                await this.changeFields(config, context);
                break;
            case 'send_email':
                this.sendEmail(config, workflow, context, await this.renderContext(context, config.to, config.cc, config.subject, config.body));
                break;
            case 'show_message': {
                const values = await this.renderContext(context, config.title, config.message);
                const message = engine.renderTemplate(config.message, values);
                if (message.trim()) {
                    messages.push({
                        severity: config.severity || 'info',
                        display: config.display || 'toast',
                        title: engine.renderTemplate(config.title, values),
                        message
                    });
                }
                break;
            }
            default:
                break;
        }
    }

    // Writes the assignments to the record (without running workflows again) and refreshes context.after
    async changeFields(config, context) {
        const values = await this.renderContext(context, ...(config.assignments || []).map((assignment) => assignment.value));
        const data = {};
        for (const { field, value } of config.assignments || []) {
            data[field] = engine.renderTemplate(value, values);
        }
        if (!Object.keys(data).length) return;

        // Required lazily: moduleService requires this service
        // eslint-disable-next-line global-require
        const moduleService = require('./moduleService');
        await moduleService.updateModuleRecord(context.tableName, context.recordId, data, {
            user: context.user,
            skipWorkflows: true,
            ignoreReadOnly: true
        });
        context.after = await moduleService.getRecordRow(context.tableName, context.recordId);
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

    async cancelQueueItem(itemId) {
        const result = await executeQuery(`DELETE FROM \`${QUEUE_TABLE}\` WHERE id = ? AND status <> 'running'`, [itemId]);
        if (!result.affectedRows) fail('This item is running or no longer in the queue.', 404);
    }

    // Makes a waiting (or failed) item due now
    async runQueueItemNow(itemId) {
        const result = await executeQuery(
            `UPDATE \`${QUEUE_TABLE}\` SET run_at = ?, status = 'pending', attempts = 0, last_error = NULL WHERE id = ? AND status IN ('pending', 'failed')`,
            [new Date(), itemId]
        );
        if (!result.affectedRows) fail('This item is running or no longer in the queue.', 404);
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
        try {
            const workflow = await this.get(item.workflow_id);
            const timer = workflow?.definition?.nodes?.find((node) => node.id === item.node_id && node.type === 'timer');
            if (!workflow || !workflow.enabled || !timer) return await done();

            // eslint-disable-next-line global-require
            const moduleService = require('./moduleService');
            const record = await moduleService.getRecordRow(item.module_name, item.record_id);
            if (!record) return await done();

            const startIds = parseJson(item.start_ids, []);
            if (timer.config?.recheck && !engine.startStillHolds(workflow.definition, startIds, record)) return await done();

            const context = {
                event: 'timer',
                tableName: item.module_name,
                recordId: item.record_id,
                before: null,
                after: record,
                user: parseJson(item.user_data, null)
            };
            const messages = [];
            const steps = engine.plan(workflow.definition, context, { fromNodeId: timer.id });
            await this.executeSteps(workflow, steps, context, messages, startIds);
            await this.notify(workflow, context, messages);
            return await done();
        } catch (err) {
            console.error(`Workflow queue item #${item.id} (workflow #${item.workflow_id}, ${item.module_name} #${item.record_id}) failed:`, err);
            const failed = item.attempts >= MAX_ATTEMPTS;
            await executeQuery(
                `UPDATE \`${QUEUE_TABLE}\` SET status = ?, locked_at = NULL, last_error = ?, run_at = ? WHERE id = ?`,
                [failed ? 'failed' : 'pending', String(err.message || err).slice(0, 2000), new Date(Date.now() + RETRY_DELAY_MS), item.id]
            );
            return undefined;
        }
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
                links: [{ label: 'Open record', path }]
            });
        }
    }
}

const service = new WorkflowService();
service.WorkflowError = WorkflowError;

module.exports = service;

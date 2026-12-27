const { executeQuery } = require('../db');
const { SYSTEM_FIELDS } = require('./systemFields');
const { t } = require('../i18n');

/*
 * History of workflow runs ("processes"), shown on each record (Actions › Workflow Processes).
 *
 * A run is one workflow started for one record by a save. It lasts until its last step: steps after
 * timers and AI operations run later from the shared queue, and their queue items carry the run id,
 * so the run follows them. Each run keeps a log of its steps:
 *     [{ at, nodeId, type, label, status, detail }]
 * status: 'done' | 'waiting' | 'retry' | 'skipped' | 'failed' | 'info'.
 *
 * Run status: running (steps executing now), waiting (paused at a timer or an AI job), completed,
 * stopped (a timer's start conditions no longer held), failed, cancelled.
 */

const RUNS_TABLE = 'workflow_runs';
const QUEUE_TABLE = 'workflow_queue';
const MAX_LOG_ENTRIES = 300;
const MAX_DETAIL = 1000;
const KEEP_DAYS = 90;
const MAX_LIST = 100;
const ACTIVE = ['running', 'waiting'];

const parseLog = (value) => {
    try {
        const log = typeof value === 'string' ? JSON.parse(value) : value;
        return Array.isArray(log) ? log : [];
    } catch (err) {
        return [];
    }
};

const STEP_LABELS = {
    get start() { return t('Start Event'); },
    get change_fields() { return t('Change Field Values'); },
    get send_email() { return t('Send Email'); },
    get show_message() { return t('Show Message'); },
    get ai_prompt() { return t('AI Operation'); },
    get timer() { return t('Timer'); },
    get stop() { return t('Stop Event'); }
};

const labelOf = (node) => (node ? node.label || STEP_LABELS[node.type] || node.type : t('Workflow'));

/*
 * Collects the log of a run in memory and writes it with its status (flush / finish), so a run costs a
 * couple of queries, not one per step.
 */
class RunTracker {
    constructor(id, log = []) {
        this.id = id;
        this.log = log;
        this.failed = null;
    }

    step(node, status, detail = '') {
        if (this.log.length >= MAX_LOG_ENTRIES) return;
        this.log.push({
            at: new Date().toISOString(),
            nodeId: node?.id || null,
            type: node?.type || 'info',
            label: labelOf(node),
            status,
            detail: String(detail || '').slice(0, MAX_DETAIL)
        });
    }

    note(detail, status = 'info') {
        this.step(null, status, detail);
    }

    fail(err) {
        this.failed = String(err?.message || err || t('Failed')).slice(0, 2000);
        this.note(this.failed, 'failed');
    }

    // Writes the log; status 'running' while steps execute
    async flush(status = 'running') {
        await executeQuery(`UPDATE \`${RUNS_TABLE}\` SET status = ?, steps = ? WHERE id = ?`, [status, JSON.stringify(this.log), this.id]);
    }

    /*
     * Writes the log and the status the run is left in: waiting while queue items of the run remain,
     * otherwise `endStatus` (or failed after a failure).
     */
    async finish(endStatus = 'completed') {
        const [{ waiting } = { waiting: 0 }] = await executeQuery(
            `SELECT COUNT(*) AS waiting FROM \`${QUEUE_TABLE}\` WHERE run_id = ? AND status IN ('pending', 'running')`,
            [this.id]
        );
        const status = Number(waiting) > 0 ? 'waiting' : (this.failed ? 'failed' : endStatus);
        await executeQuery(
            `UPDATE \`${RUNS_TABLE}\` SET status = ?, steps = ?, error = ?, finished_at = ? WHERE id = ?`,
            [status, JSON.stringify(this.log), this.failed, ACTIVE.includes(status) ? null : new Date(), this.id]
        );
        return status;
    }
}

class WorkflowRunService {
    async ensureTable() {
        await executeQuery(`
            CREATE TABLE IF NOT EXISTS \`${RUNS_TABLE}\` (
                id INT AUTO_INCREMENT PRIMARY KEY,
                workflow_id INT NOT NULL,
                workflow_name VARCHAR(255) NOT NULL,
                module_name VARCHAR(100) NOT NULL,
                record_id INT NOT NULL,
                status VARCHAR(20) NOT NULL DEFAULT 'running',
                trigger_event VARCHAR(20) NULL,
                user_id INT NULL,
                user_email VARCHAR(255) NULL,
                error TEXT NULL,
                steps MEDIUMTEXT NULL,
                started_at DATETIME NOT NULL,
                finished_at DATETIME NULL,
                date_modified ${SYSTEM_FIELDS.date_modified},
                KEY idx_workflow_runs_record (module_name, record_id),
                KEY idx_workflow_runs_status (status, finished_at)
            )
        `);
    }

    // A new run of `workflow` for the record of `context`; resolves to its tracker
    async start(workflow, context) {
        const result = await executeQuery(
            `INSERT INTO \`${RUNS_TABLE}\` (workflow_id, workflow_name, module_name, record_id, status, trigger_event, user_id, user_email, steps, started_at)
             VALUES (?, ?, ?, ?, 'running', ?, ?, ?, '[]', ?)`,
            [workflow.id, workflow.name, context.tableName, context.recordId, context.event || null,
                Number(context.user?.id) || null, context.user?.email || null, new Date()]
        );
        return new RunTracker(result.insertId);
    }

    // The tracker of an existing run (null when it is gone), marked running again
    async resume(runId) {
        if (!runId) return null;
        const rows = await executeQuery(`SELECT id, steps FROM \`${RUNS_TABLE}\` WHERE id = ?`, [runId]);
        if (!rows.length) return null;
        const tracker = new RunTracker(rows[0].id, parseLog(rows[0].steps));
        await tracker.flush('running');
        return tracker;
    }

    // Closes runs left waiting on queue items that were removed (`reason` is logged)
    async closeOrphaned(runIds, reason) {
        for (const runId of [...new Set(runIds.filter(Boolean))]) {
            const rows = await executeQuery(`SELECT id, steps, status FROM \`${RUNS_TABLE}\` WHERE id = ?`, [runId]);
            if (!rows.length || !ACTIVE.includes(rows[0].status)) continue;
            const tracker = new RunTracker(runId, parseLog(rows[0].steps));
            tracker.note(reason);
            await tracker.finish('cancelled');
        }
    }

    async deleteModuleRuns(moduleName) {
        await executeQuery(`DELETE FROM \`${RUNS_TABLE}\` WHERE module_name = ?`, [moduleName]);
    }

    /*
     * The runs of a record, newest first: { inProgress, finished }. Runs in progress list their queue
     * items (what they wait for). `labelOf(workflowId, nodeId)` names queued steps.
     */
    async listForRecord(moduleName, recordId, labelOfStep = () => '') {
        const runs = await executeQuery(
            `SELECT * FROM \`${RUNS_TABLE}\` WHERE module_name = ? AND record_id = ? ORDER BY started_at DESC, id DESC LIMIT ${MAX_LIST}`,
            [moduleName, recordId]
        );
        const activeIds = runs.filter((run) => ACTIVE.includes(run.status)).map((run) => run.id);
        const items = activeIds.length
            ? await executeQuery(
                `SELECT id, run_id, workflow_id, node_id, run_at, status, attempts, last_error FROM \`${QUEUE_TABLE}\` WHERE run_id IN (?) ORDER BY run_at`,
                [activeIds]
            )
            : [];

        const toRun = (run) => ({
            id: run.id,
            workflowId: run.workflow_id,
            workflowName: run.workflow_name,
            status: run.status,
            trigger: run.trigger_event,
            startedBy: run.user_email || null,
            startedAt: run.started_at,
            finishedAt: run.finished_at,
            error: run.error || '',
            steps: parseLog(run.steps),
            waitingOn: items.filter((item) => item.run_id === run.id).map((item) => ({
                id: item.id,
                nodeId: item.node_id,
                label: labelOfStep(item.workflow_id, item.node_id),
                runAt: item.run_at,
                status: item.status,
                attempts: item.attempts,
                lastError: item.last_error || ''
            }))
        });

        const all = runs.map(toRun);
        return {
            inProgress: all.filter((run) => ACTIVE.includes(run.status)),
            finished: all.filter((run) => !ACTIVE.includes(run.status))
        };
    }

    // Finished runs older than KEEP_DAYS go away
    async prune() {
        await executeQuery(
            `DELETE FROM \`${RUNS_TABLE}\` WHERE status NOT IN ('running', 'waiting') AND finished_at < ?`,
            [new Date(Date.now() - KEEP_DAYS * 24 * 3600 * 1000)]
        );
    }
}

const service = new WorkflowRunService();
service.RunTracker = RunTracker;
service.labelOf = labelOf;

module.exports = service;

const { t } = require('../i18n');

/*
 * Pure workflow logic, without database access, so it can be tested on its own.
 *
 * A workflow definition is a graph drawn in the Workflow Designer:
 *
 *     {
 *         nodes: [{ id, type, x, y, label, config }],
 *         edges: [{ id, from, to }]                  // arrows: from node id → to node id
 *     }
 *
 * Node types:
 *  - start:         { event: 'create' | 'update' | 'save', match: 'all' | 'any',
 *                     conditions: [{ field, operator, value }] }
 *                   Where a run begins: when a record is saved with the event and the conditions hold.
 *  - change_fields: { assignments: [{ field, value }] }    values may hold {{placeholders}}
 *  - send_email:    { to, cc, subject, body, accountId }    every text may hold {{placeholders}}
 *  - show_message:  { severity: 'info' | 'success' | 'warning' | 'error', display: 'toast' | 'dialog',
 *                     title, message }                      shown to the user who saved the record
 *  - timer:         { amount, unit: 'minutes' | 'hours' | 'days', recheck }
 *                   Pauses the branch: the steps after it run once the time has passed (see
 *                   workflowScheduler.js). With `recheck`, they only run if the record still meets the
 *                   start conditions then.
 *  - ai_prompt:     { prompt, outputs: [{ field, instructions, default }], model }
 *                   Sends the prompt (with placeholders) to the AI provider as a job of the shared
 *                   queue and writes the answer into the output fields (see workflowAi.js); the steps
 *                   after it run once the job is done.
 *  - stop:          ends the branch
 *
 * Placeholders: {{<field>}} (the record's value), {{<relationship field>.<field>}} (a value of the
 * linked record, e.g. {{assigned_user.email}}), {{id}}, {{now}}, {{today}}, {{current_user_id}},
 * {{current_user_email}}, {{record_link}}.
 */

const NODE_TYPES = ['start', 'change_fields', 'send_email', 'show_message', 'ai_prompt', 'timer', 'stop'];
// Steps that pause their branch: what follows them runs later, from the shared queue
const QUEUED_TYPES = ['timer', 'ai_prompt'];
const TIMER_UNITS = { minutes: 60 * 1000, hours: 3600 * 1000, days: 24 * 3600 * 1000 };
// A timer waits at most a year
const MAX_DELAY_MS = 366 * 24 * 3600 * 1000;
// Operators about what a save changed: they can't be checked again later, when nothing is being saved
const CHANGE_OPERATORS = ['changed', 'changed_to', 'changed_from'];
const EVENTS = ['create', 'update', 'save'];
const SEVERITIES = ['info', 'success', 'warning', 'error'];
const DISPLAYS = ['toast', 'dialog'];

// Operators of start conditions; `needsValue` says whether the condition compares with a value
const OPERATORS = {
    equals: { get label() { return t('equals'); }, needsValue: true },
    not_equals: { get label() { return t('does not equal'); }, needsValue: true },
    contains: { get label() { return t('contains'); }, needsValue: true },
    not_contains: { get label() { return t('does not contain'); }, needsValue: true },
    starts_with: { get label() { return t('starts with'); }, needsValue: true },
    greater_than: { get label() { return t('is greater than'); }, needsValue: true },
    less_than: { get label() { return t('is less than'); }, needsValue: true },
    is_empty: { get label() { return t('is empty'); }, needsValue: false },
    is_not_empty: { get label() { return t('is not empty'); }, needsValue: false },
    changed: { get label() { return t('changed'); }, needsValue: false },
    changed_to: { get label() { return t('changed to'); }, needsValue: true },
    changed_from: { get label() { return t('changed from'); }, needsValue: true }
};

// A run never executes more nodes than this (guards against huge graphs)
const MAX_STEPS = 200;
const MAX_NODES = 200;
const MAX_TEXT = 20000;
const IDENTIFIER = /^[a-z0-9_]+$/i;
const NODE_ID = /^[a-z0-9_-]{1,64}$/i;

class WorkflowError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const fail = (message, status) => { throw new WorkflowError(message, status); };

const isEmpty = (value) => value === null || value === undefined || String(value).trim() === '';

const pad = (num) => String(num).padStart(2, '0');

const formatDate = (date, withTime = true) => {
    const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    return withTime ? `${day} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` : day;
};

// A record value as text, for comparisons and placeholders
const toText = (value) => {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return isNaN(value.getTime()) ? '' : formatDate(value);
    if (Buffer.isBuffer(value)) return value.toString();
    return String(value);
};

// Booleans are stored as 1/0; "true"/"yes" typed in a condition match them
const normalizeForEquality = (text) => {
    const lower = text.trim().toLowerCase();
    if (['true', 'yes'].includes(lower)) return '1';
    if (['false', 'no'].includes(lower)) return '0';
    return lower;
};

const sameValue = (a, b) => normalizeForEquality(toText(a)) === normalizeForEquality(toText(b));

// Numbers compare as numbers, dates as dates, anything else as text
const compare = (a, b) => {
    const left = toText(a).trim();
    const right = toText(b).trim();
    const leftNum = Number(left);
    const rightNum = Number(right);
    if (left !== '' && right !== '' && !Number.isNaN(leftNum) && !Number.isNaN(rightNum)) return leftNum - rightNum;
    const leftDate = Date.parse(left);
    const rightDate = Date.parse(right);
    if (!Number.isNaN(leftDate) && !Number.isNaN(rightDate)) return leftDate - rightDate;
    return left.localeCompare(right);
};

const PLACEHOLDER = /\{\{\s*([a-z0-9_]+)(?:\.([a-z0-9_]+))?\s*\}\}/gi;

// Relationship fields named by {{<field>.<column>}} placeholders of the texts
const relatedFieldsOf = (...texts) => {
    const fields = new Set();
    texts.forEach((value) => {
        for (const match of String(value ?? '').matchAll(PLACEHOLDER)) {
            if (match[2]) fields.add(match[1].toLowerCase());
        }
    });
    return [...fields];
};

const readValue = (row, key) => {
    const name = Object.keys(row || {}).find((column) => column.toLowerCase() === key.toLowerCase());
    // Passwords never leave the database through a workflow
    return name && !/^password/i.test(name) ? row[name] : undefined;
};

/*
 * Replaces {{placeholders}} with values of the context:
 * { record, recordId, user, now, recordLink, related: { <relationship field>: linked row } }
 */
const renderTemplate = (template, context) => {
    const { record = {}, recordId, user, now = new Date(), recordLink = '', related = {} } = context;
    const special = {
        id: recordId ?? record.id,
        now: formatDate(now),
        today: formatDate(now, false),
        current_user_id: user?.id ?? '',
        current_user_email: user?.email ?? '',
        record_link: recordLink
    };
    return String(template ?? '').replace(PLACEHOLDER, (match, key, column) => {
        if (column) return toText(readValue(related[key.toLowerCase()], column));
        if (key in special) return toText(special[key]);
        return toText(readValue(record, key));
    });
};

const fieldValue = (row, field) => {
    if (!row) return undefined;
    const key = Object.keys(row).find((name) => name.toLowerCase() === String(field).toLowerCase());
    return key === undefined ? undefined : row[key];
};

/*
 * Whether one start condition holds for the saved record.
 * context: { event: 'create' | 'update', before, after, user, recordId }
 * Condition values may hold placeholders (e.g. {{current_user_id}}).
 */
const evaluateCondition = (condition, context) => {
    const { before, after } = context;
    const current = fieldValue(after, condition.field);
    const previous = fieldValue(before, condition.field);
    const expected = renderTemplate(condition.value ?? '', { ...context, record: after });
    const isCreate = context.event === 'create';
    const changed = isCreate ? !isEmpty(current) : !sameValue(previous, current);

    switch (condition.operator) {
        case 'equals': return sameValue(current, expected);
        case 'not_equals': return !sameValue(current, expected);
        case 'contains': return toText(current).toLowerCase().includes(expected.toLowerCase());
        case 'not_contains': return !toText(current).toLowerCase().includes(expected.toLowerCase());
        case 'starts_with': return toText(current).toLowerCase().startsWith(expected.toLowerCase());
        case 'greater_than': return !isEmpty(current) && compare(current, expected) > 0;
        case 'less_than': return !isEmpty(current) && compare(current, expected) < 0;
        case 'is_empty': return isEmpty(current);
        case 'is_not_empty': return !isEmpty(current);
        case 'changed': return changed;
        case 'changed_to': return changed && sameValue(current, expected);
        case 'changed_from': return !isCreate && changed && sameValue(previous, expected);
        default: return false;
    }
};

// Whether a start node fires for this save
const startMatches = (node, context) => {
    const { event = 'save', match = 'all', conditions = [] } = node.config || {};
    if (event !== 'save' && event !== context.event) return false;
    if (!conditions.length) return true;
    const results = conditions.map((condition) => evaluateCondition(condition, context));
    return match === 'any' ? results.some(Boolean) : results.every(Boolean);
};

const text = (value, max = MAX_TEXT) => String(value ?? '').slice(0, max);

// Cleans the config of a node for storage; unknown keys are dropped
const sanitizeConfig = (type, config = {}) => {
    switch (type) {
        case 'start':
            return {
                event: EVENTS.includes(config.event) ? config.event : 'save',
                match: config.match === 'any' ? 'any' : 'all',
                conditions: (Array.isArray(config.conditions) ? config.conditions : [])
                    .filter((condition) => IDENTIFIER.test(condition?.field || '') && OPERATORS[condition?.operator])
                    .map((condition) => ({
                        field: condition.field,
                        operator: condition.operator,
                        value: OPERATORS[condition.operator].needsValue ? text(condition.value, 1000) : ''
                    }))
            };
        case 'change_fields':
            return {
                assignments: (Array.isArray(config.assignments) ? config.assignments : [])
                    .filter((assignment) => IDENTIFIER.test(assignment?.field || ''))
                    .map((assignment) => ({ field: assignment.field, value: text(assignment.value, 5000) }))
            };
        case 'send_email':
            return {
                to: text(config.to, 2000),
                cc: text(config.cc, 2000),
                subject: text(config.subject, 1000),
                body: text(config.body),
                accountId: config.accountId ? String(config.accountId) : ''
            };
        case 'ai_prompt':
            return {
                prompt: text(config.prompt),
                model: text(config.model, 255).trim(),
                outputs: (Array.isArray(config.outputs) ? config.outputs : [])
                    .filter((output) => IDENTIFIER.test(output?.field || ''))
                    .slice(0, 30)
                    .map((output) => ({ field: output.field, instructions: text(output.instructions, 2000), default: text(output.default, 5000) }))
            };
        case 'timer': {
            const unit = TIMER_UNITS[config.unit] ? config.unit : 'hours';
            const amount = Math.min(Math.max(1, Math.round(Number(config.amount) || 1)), Math.floor(MAX_DELAY_MS / TIMER_UNITS[unit]));
            return { amount, unit, recheck: Boolean(config.recheck) };
        }
        case 'show_message':
            return {
                severity: SEVERITIES.includes(config.severity) ? config.severity : 'info',
                display: DISPLAYS.includes(config.display) ? config.display : 'toast',
                title: text(config.title, 255),
                message: text(config.message, 5000)
            };
        default:
            return {};
    }
};

/*
 * Validates and cleans a definition drawn in the designer. `fieldNames` (lower case) are the
 * module's fields; conditions and assignments must name one of them.
 */
const sanitizeDefinition = (definition, fieldNames = null) => {
    const rawNodes = Array.isArray(definition?.nodes) ? definition.nodes : [];
    const rawEdges = Array.isArray(definition?.edges) ? definition.edges : [];
    if (rawNodes.length > MAX_NODES) fail(t('A workflow can have at most {maxNodes} steps.', { maxNodes: MAX_NODES }));

    const ids = new Set();
    const nodes = rawNodes.map((node) => {
        if (!NODE_TYPES.includes(node?.type)) fail(t('Unknown workflow step type "{type}".', { type: node?.type }));
        const id = String(node.id ?? '');
        if (!NODE_ID.test(id) || ids.has(id)) fail(t('Every workflow step needs a unique id.'));
        ids.add(id);
        const config = sanitizeConfig(node.type, node.config);
        if (fieldNames) {
            const known = (field) => fieldNames.includes(String(field).toLowerCase());
            const unknown = [
                ...(config.conditions || []).map((condition) => condition.field),
                ...(config.assignments || []).map((assignment) => assignment.field),
                ...(config.outputs || []).map((output) => output.field)
            ].find((field) => !known(field));
            if (unknown) fail(t('The field "{unknown}" is not a field of this module.', { unknown }));
        }
        return {
            id,
            type: node.type,
            x: Math.round(Number(node.x) || 0),
            y: Math.round(Number(node.y) || 0),
            label: text(node.label, 100),
            config
        };
    });

    const nodeTypes = new Map(nodes.map((node) => [node.id, node.type]));
    const seen = new Set();
    const edges = [];
    for (const edge of rawEdges) {
        const from = String(edge?.from ?? '');
        const to = String(edge?.to ?? '');
        if (!nodeTypes.has(from) || !nodeTypes.has(to) || from === to) fail(t('An arrow links a step that does not exist.'));
        if (nodeTypes.get(from) === 'stop') fail(t('A stop event ends the workflow: no arrow can leave it.'));
        if (nodeTypes.get(to) === 'start') fail(t('A start event begins the workflow: no arrow can point to it.'));
        const key = `${from}>${to}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({ id: NODE_ID.test(String(edge.id ?? '')) ? String(edge.id) : `e_${from}_${to}`.slice(0, 64), from, to });
    }

    return { nodes, edges };
};

// Problems that keep a workflow from doing anything (warnings shown in the designer; saving is allowed)
const describeProblems = (definition) => {
    const problems = [];
    const starts = definition.nodes.filter((node) => node.type === 'start');
    if (!starts.length) problems.push(t('Add a start event: without one the workflow never runs.'));
    const linked = new Set(definition.edges.flatMap((edge) => [edge.from, edge.to]));
    definition.nodes
        .filter((node) => node.type !== 'start' && !linked.has(node.id))
        .forEach((node) => problems.push(t('"{label}" is not linked to anything and never runs.', { label: node.label || node.type })));
    const sources = new Set(definition.edges.map((edge) => edge.from));
    definition.nodes
        .filter((node) => node.type === 'timer' && linked.has(node.id) && !sources.has(node.id))
        .forEach((node) => problems.push(t('The timer "{label}" has no step after it: it waits for nothing.', { label: node.label || t('Timer') })));
    definition.nodes.filter((node) => node.type === 'ai_prompt').forEach((node) => {
        const name = node.label || t('AI Operation');
        if (!String(node.config?.prompt || '').trim()) problems.push(t('"{name}" has no prompt.', { name }));
        if (!(node.config?.outputs || []).length) problems.push(t('"{name}" has no field to fill with the answer.', { name }));
    });
    return problems;
};

// How long a timer step waits, in milliseconds
const delayOf = (node) => {
    const { amount = 1, unit = 'hours' } = node.config || {};
    return Math.min(Math.max(1, Number(amount) || 1) * (TIMER_UNITS[unit] || TIMER_UNITS.hours), MAX_DELAY_MS);
};

// The start events that fire for this save
const matchingStarts = (definition, context) => definition.nodes.filter((node) => node.type === 'start' && startMatches(node, context));

/*
 * Whether the record still meets the conditions of one of the start events, when a timer ends.
 * Nothing is being saved then, so conditions about changes are read as "the field holds the value":
 * "changed to X" as "equals X", "changed" and "changed from" as met.
 */
const startStillHolds = (definition, startIds, record) => {
    const starts = definition.nodes.filter((node) => node.type === 'start' && startIds.includes(node.id));
    const context = { event: 'update', before: record, after: record };
    return starts.some((node) => {
        const { match = 'all', conditions = [] } = node.config || {};
        const results = conditions.map((condition) => {
            if (condition.operator === 'changed_to') return evaluateCondition({ ...condition, operator: 'equals' }, context);
            if (CHANGE_OPERATORS.includes(condition.operator)) return true;
            return evaluateCondition(condition, context);
        });
        if (!results.length) return true;
        return match === 'any' ? results.some(Boolean) : results.every(Boolean);
    });
};

/*
 * The steps a run goes through, in order: breadth first following the arrows, from the start events
 * that match the save, or from the steps after `fromNodeId` (a timer that ended). A step reached by
 * several paths runs once; stop events end their branch, and so do timers and AI operations: what
 * follows them runs in a later run, from the queue (when the timer ends or the AI job is done).
 */
const plan = (definition, context, { fromNodeId = null } = {}) => {
    const outgoing = new Map();
    definition.edges.forEach((edge) => {
        if (!outgoing.has(edge.from)) outgoing.set(edge.from, []);
        outgoing.get(edge.from).push(edge.to);
    });
    const byId = new Map(definition.nodes.map((node) => [node.id, node]));
    const queue = fromNodeId
        ? (outgoing.get(fromNodeId) || []).filter((id) => byId.has(id))
        : matchingStarts(definition, context).map((node) => node.id);
    const visited = new Set(queue);
    const steps = [];

    while (queue.length && steps.length < MAX_STEPS) {
        const node = byId.get(queue.shift());
        steps.push(node);
        if (node.type === 'stop' || QUEUED_TYPES.includes(node.type)) continue;
        for (const next of outgoing.get(node.id) || []) {
            if (!visited.has(next)) {
                visited.add(next);
                queue.push(next);
            }
        }
    }
    return steps;
};

module.exports = {
    NODE_TYPES,
    EVENTS,
    OPERATORS,
    SEVERITIES,
    WorkflowError,
    fail,
    renderTemplate,
    relatedFieldsOf,
    evaluateCondition,
    startMatches,
    sanitizeDefinition,
    describeProblems,
    plan,
    QUEUED_TYPES,
    matchingStarts,
    startStillHolds,
    delayOf,
    TIMER_UNITS,
    toText
};

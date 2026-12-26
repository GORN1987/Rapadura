const engine = require('./workflowEngine');

const start = (config, id = 'start') => ({ id, type: 'start', x: 0, y: 0, label: '', config });
const step = (id, type, config = {}) => ({ id, type, x: 0, y: 0, label: '', config });

describe('workflowEngine', () => {
    describe('evaluateCondition', () => {
        const context = (after, before = null, event = before ? 'update' : 'create') => ({ event, before, after, user: { id: 7 } });

        it('compares values without regard to case and booleans as 1/0', () => {
            expect(engine.evaluateCondition({ field: 'status', operator: 'equals', value: 'open' }, context({ status: 'Open' }))).toBe(true);
            expect(engine.evaluateCondition({ field: 'active', operator: 'equals', value: 'true' }, context({ active: 1 }))).toBe(true);
            expect(engine.evaluateCondition({ field: 'status', operator: 'not_equals', value: 'open' }, context({ status: 'closed' }))).toBe(true);
        });

        it('compares numbers as numbers', () => {
            expect(engine.evaluateCondition({ field: 'amount', operator: 'greater_than', value: '100' }, context({ amount: '900.50' }))).toBe(true);
            expect(engine.evaluateCondition({ field: 'amount', operator: 'less_than', value: '100' }, context({ amount: 20 }))).toBe(true);
            expect(engine.evaluateCondition({ field: 'amount', operator: 'greater_than', value: '100' }, context({ amount: null }))).toBe(false);
        });

        it('detects changes between the record before and after the save', () => {
            const before = { status: 'new', owner: 3 };
            expect(engine.evaluateCondition({ field: 'status', operator: 'changed' }, context({ status: 'won', owner: 3 }, before))).toBe(true);
            expect(engine.evaluateCondition({ field: 'owner', operator: 'changed' }, context({ status: 'won', owner: 3 }, before))).toBe(false);
            expect(engine.evaluateCondition({ field: 'status', operator: 'changed_to', value: 'won' }, context({ status: 'won' }, before))).toBe(true);
            expect(engine.evaluateCondition({ field: 'status', operator: 'changed_from', value: 'new' }, context({ status: 'won' }, before))).toBe(true);
            expect(engine.evaluateCondition({ field: 'status', operator: 'changed_to', value: 'won' }, context({ status: 'won' }, { status: 'won' }))).toBe(false);
        });

        it('treats a value set on a new record as changed', () => {
            expect(engine.evaluateCondition({ field: 'status', operator: 'changed_to', value: 'won' }, context({ status: 'won' }))).toBe(true);
            expect(engine.evaluateCondition({ field: 'status', operator: 'changed' }, context({ status: '' }))).toBe(false);
        });

        it('fills placeholders of condition values', () => {
            expect(engine.evaluateCondition({ field: 'owner', operator: 'equals', value: '{{current_user_id}}' }, context({ owner: 7 }))).toBe(true);
        });
    });

    describe('startMatches', () => {
        it('checks the event and combines conditions with all / any', () => {
            const conditions = [
                { field: 'status', operator: 'equals', value: 'won' },
                { field: 'amount', operator: 'greater_than', value: '1000' }
            ];
            const context = { event: 'update', before: {}, after: { status: 'won', amount: 10 } };
            expect(engine.startMatches(start({ event: 'update', match: 'all', conditions }), context)).toBe(false);
            expect(engine.startMatches(start({ event: 'update', match: 'any', conditions }), context)).toBe(true);
            expect(engine.startMatches(start({ event: 'create', match: 'any', conditions }), context)).toBe(false);
            expect(engine.startMatches(start({ event: 'save', conditions: [] }), context)).toBe(true);
        });
    });

    describe('renderTemplate', () => {
        it('replaces record fields, linked records and special placeholders', () => {
            const text = engine.renderTemplate('Hi {{Name}} ({{id}}), owner {{owner.email}}, by {{current_user_email}}{{missing}}', {
                record: { id: 5, name: 'Acme' },
                user: { email: 'me@x.com' },
                related: { owner: { email: 'owner@x.com' } }
            });
            expect(text).toBe('Hi Acme (5), owner owner@x.com, by me@x.com');
        });

        it('never reveals passwords', () => {
            expect(engine.renderTemplate('{{password}}{{owner.password}}', { record: { password: 'secret' }, related: { owner: { password: 'x' } } })).toBe('');
        });

        it('lists the relationship fields used by placeholders', () => {
            expect(engine.relatedFieldsOf('{{owner.email}}', 'x {{Manager.name}} {{status}}')).toEqual(['owner', 'manager']);
        });
    });

    describe('plan', () => {
        const definition = {
            nodes: [
                start({ event: 'save', conditions: [{ field: 'status', operator: 'equals', value: 'won' }] }),
                step('set', 'change_fields'),
                step('mail', 'send_email'),
                step('msg', 'show_message'),
                step('end', 'stop'),
                step('after_stop', 'show_message'),
                step('orphan', 'show_message')
            ],
            edges: [
                { from: 'start', to: 'set' },
                { from: 'set', to: 'mail' },
                { from: 'set', to: 'msg' },
                { from: 'mail', to: 'end' },
                { from: 'msg', to: 'end' },
                // Loops back: must not run twice
                { from: 'msg', to: 'set' }
            ]
        };

        it('follows the arrows from the matching start events, each step once', () => {
            const steps = engine.plan(definition, { event: 'update', before: {}, after: { status: 'won' } });
            expect(steps.map((node) => node.id)).toEqual(['start', 'set', 'mail', 'msg', 'end']);
        });

        it('runs nothing when no start event matches', () => {
            expect(engine.plan(definition, { event: 'update', before: {}, after: { status: 'lost' } })).toEqual([]);
        });
    });

    describe('timers', () => {
        const definition = {
            nodes: [
                start({ event: 'save', conditions: [{ field: 'status', operator: 'changed_to', value: 'new' }, { field: 'owner', operator: 'is_empty' }] }),
                step('hello', 'show_message'),
                step('wait', 'timer', { amount: 3, unit: 'days', recheck: true }),
                step('remind', 'send_email'),
                step('end', 'stop')
            ],
            edges: [
                { from: 'start', to: 'hello' },
                { from: 'hello', to: 'wait' },
                { from: 'wait', to: 'remind' },
                { from: 'remind', to: 'end' }
            ]
        };

        it('stops a run at a timer, and resumes after it', () => {
            const context = { event: 'create', before: null, after: { status: 'new', owner: null } };
            expect(engine.plan(definition, context).map((node) => node.id)).toEqual(['start', 'hello', 'wait']);
            expect(engine.plan(definition, context, { fromNodeId: 'wait' }).map((node) => node.id)).toEqual(['remind', 'end']);
        });

        it('computes the delay', () => {
            expect(engine.delayOf(step('t', 'timer', { amount: 3, unit: 'days' }))).toBe(3 * 24 * 3600 * 1000);
            expect(engine.delayOf(step('t', 'timer', { amount: 90, unit: 'minutes' }))).toBe(90 * 60 * 1000);
        });

        it('checks the start conditions again against the current record', () => {
            expect(engine.startStillHolds(definition, ['start'], { status: 'new', owner: null })).toBe(true);
            expect(engine.startStillHolds(definition, ['start'], { status: 'new', owner: 4 })).toBe(false);
            expect(engine.startStillHolds(definition, ['start'], { status: 'won', owner: null })).toBe(false);
        });

        it('sanitizes timer settings and warns about timers with nothing after them', () => {
            const result = engine.sanitizeDefinition({ nodes: [{ id: 't', type: 'timer', config: { amount: -5, unit: 'weeks', recheck: 1 } }], edges: [] });
            expect(result.nodes[0].config).toEqual({ amount: 1, unit: 'hours', recheck: true });
            const capped = engine.sanitizeDefinition({ nodes: [{ id: 't', type: 'timer', config: { amount: 5000, unit: 'days' } }], edges: [] });
            expect(capped.nodes[0].config.amount).toBe(366);
            const problems = engine.describeProblems({ nodes: [start({}), step('t', 'timer')], edges: [{ from: 'start', to: 't' }] });
            expect(problems.join(' ')).toMatch(/waits for nothing/);
        });
    });

    describe('AI operations', () => {
        it('pause their branch like timers and keep their settings', () => {
            const definition = engine.sanitizeDefinition({
                nodes: [
                    { id: 's', type: 'start', config: {} },
                    { id: 'ai', type: 'ai_prompt', config: { prompt: 'Summarize {{description}}', model: ' llama3 ', outputs: [{ field: 'summary', instructions: 'Short', default: 'n/a', junk: 1 }] } },
                    { id: 'm', type: 'show_message', config: { message: 'Done' } }
                ],
                edges: [{ from: 's', to: 'ai' }, { from: 'ai', to: 'm' }]
            }, ['summary', 'description']);
            expect(definition.nodes[1].config).toEqual({ prompt: 'Summarize {{description}}', model: 'llama3', outputs: [{ field: 'summary', instructions: 'Short', default: 'n/a' }] });
            const context = { event: 'create', before: null, after: {} };
            expect(engine.plan(definition, context).map((node) => node.id)).toEqual(['s', 'ai']);
            expect(engine.plan(definition, context, { fromNodeId: 'ai' }).map((node) => node.id)).toEqual(['m']);
        });

        it('reject output fields the module does not have, and warn when incomplete', () => {
            expect(() => engine.sanitizeDefinition({ nodes: [{ id: 'ai', type: 'ai_prompt', config: { outputs: [{ field: 'nope' }] } }], edges: [] }, ['summary'])).toThrow('"nope"');
            const problems = engine.describeProblems({ nodes: [start({}), step('ai', 'ai_prompt', { prompt: '', outputs: [] })], edges: [{ from: 'start', to: 'ai' }] });
            expect(problems.join(' ')).toMatch(/no prompt.*no field/);
        });
    });

    describe('sanitizeDefinition', () => {
        it('keeps known settings and drops unknown ones', () => {
            const result = engine.sanitizeDefinition({
                nodes: [
                    { id: 's', type: 'start', x: 10.4, y: 20, config: { event: 'bogus', conditions: [{ field: 'status', operator: 'is_empty', value: 'x' }, { field: 'bad name', operator: 'equals' }] } },
                    { id: 'm', type: 'show_message', config: { severity: 'nope', message: 'Hi', extra: 1 } }
                ],
                edges: [{ id: 'e1', from: 's', to: 'm' }, { id: 'e2', from: 's', to: 'm' }]
            }, ['status']);
            expect(result.nodes[0]).toEqual({ id: 's', type: 'start', x: 10, y: 20, label: '', config: { event: 'save', match: 'all', conditions: [{ field: 'status', operator: 'is_empty', value: '' }] } });
            expect(result.nodes[1].config).toEqual({ severity: 'info', display: 'toast', title: '', message: 'Hi' });
            expect(result.edges).toEqual([{ id: 'e1', from: 's', to: 'm' }]);
        });

        it('rejects arrows leaving a stop event or pointing to a start event', () => {
            const nodes = [{ id: 's', type: 'start' }, { id: 'x', type: 'stop' }];
            expect(() => engine.sanitizeDefinition({ nodes, edges: [{ from: 'x', to: 's' }] })).toThrow(engine.WorkflowError);
        });

        it('rejects fields the module does not have', () => {
            const nodes = [{ id: 'c', type: 'change_fields', config: { assignments: [{ field: 'nope', value: '1' }] } }];
            expect(() => engine.sanitizeDefinition({ nodes, edges: [] }, ['status'])).toThrow('"nope"');
        });

        it('rejects unknown step types and duplicate ids', () => {
            expect(() => engine.sanitizeDefinition({ nodes: [{ id: 'a', type: 'script' }] })).toThrow(engine.WorkflowError);
            expect(() => engine.sanitizeDefinition({ nodes: [{ id: 'a', type: 'stop' }, { id: 'a', type: 'stop' }] })).toThrow(engine.WorkflowError);
        });
    });

    describe('describeProblems', () => {
        it('warns about a missing start event and steps that are not linked', () => {
            expect(engine.describeProblems({ nodes: [step('m', 'show_message')], edges: [] })).toHaveLength(2);
        });
    });
});

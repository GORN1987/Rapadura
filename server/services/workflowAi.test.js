const workflowAi = require('./workflowAi');

const status = { name: 'status', type: 'LIST', options: [{ key: 'new', label: 'New' }, { key: 'in_process', label: 'In Process' }] };
const fields = [
    { name: 'summary', type: 'TEXT' },
    { name: 'title', type: 'VARCHAR(255)' },
    { name: 'employees', type: 'INT' },
    { name: 'annual_revenue', type: 'DECIMAL(10,2)' },
    { name: 'do_not_call', type: 'BOOLEAN' },
    { name: 'follow_up', type: 'DATETIME' },
    { name: 'email', type: 'EMAIL' },
    { name: 'website', type: 'URL' },
    status,
    { name: 'assigned_user', type: 'RELATIONSHIP' }
];
const coerce = (value, name) => workflowAi.coerceValue(value, fields.find((field) => field.name === name));

describe('workflowAi', () => {
    describe('coerceValue', () => {
        it('converts numbers, including formatted ones', () => {
            expect(coerce('1,250', 'employees')).toEqual({ ok: true, value: 1250 });
            expect(coerce(12.6, 'employees')).toEqual({ ok: true, value: 13 });
            expect(coerce('$ 1.234,567', 'annual_revenue').ok).toBe(true);
            expect(coerce('1.234,56', 'annual_revenue')).toEqual({ ok: true, value: 1234.56 });
            expect(coerce('about ten', 'employees').ok).toBe(false);
            expect(coerce(1e12, 'annual_revenue').ok).toBe(false);
        });

        it('converts yes/no answers', () => {
            expect(coerce(true, 'do_not_call')).toEqual({ ok: true, value: 1 });
            expect(coerce('No', 'do_not_call')).toEqual({ ok: true, value: 0 });
            expect(coerce('maybe', 'do_not_call').ok).toBe(false);
        });

        it('converts dates and rejects impossible ones', () => {
            expect(coerce('2027-01-05', 'follow_up')).toEqual({ ok: true, value: '2027-01-05 00:00:00' });
            expect(coerce('2027-01-05T14:30', 'follow_up')).toEqual({ ok: true, value: '2027-01-05 14:30:00' });
            expect(coerce('2027-02-31', 'follow_up').ok).toBe(false);
            expect(coerce('next week', 'follow_up').ok).toBe(false);
        });

        it('picks list items by key or label', () => {
            expect(coerce('in_process', 'status')).toEqual({ ok: true, value: 'in_process' });
            expect(coerce('in process', 'status')).toEqual({ ok: true, value: 'in_process' });
            expect(coerce('Closed', 'status').ok).toBe(false);
        });

        it('extracts email addresses and checks web addresses', () => {
            expect(coerce('Ada <ada@x.com>, bob@y.org', 'email')).toEqual({ ok: true, value: 'ada@x.com, bob@y.org' });
            expect(coerce('none', 'email').ok).toBe(false);
            expect(coerce('www.acme.com', 'website')).toEqual({ ok: true, value: 'https://www.acme.com' });
            expect(coerce('acme', 'website').ok).toBe(false);
        });

        it('keeps short texts on one line within 255 characters', () => {
            expect(coerce('  Head of\nSales ', 'title')).toEqual({ ok: true, value: 'Head of Sales' });
            expect(coerce('x'.repeat(300), 'title').value).toHaveLength(255);
            expect(coerce('Line 1\nLine 2', 'summary')).toEqual({ ok: true, value: 'Line 1\nLine 2' });
            expect(coerce(null, 'summary').ok).toBe(false);
        });
    });

    describe('targets, schema and prompt', () => {
        const targets = workflowAi.usableTargets([
            { field: 'status', instructions: 'Pick the stage.' },
            { field: 'employees' },
            { field: 'assigned_user' },
            { field: 'nope' }
        ], fields);

        it('keeps only fields the AI can fill', () => {
            expect(targets.map((target) => target.fieldInfo.name)).toEqual(['status', 'employees']);
        });

        it('builds a schema by type, with list keys as choices', () => {
            expect(workflowAi.buildSchema(targets)).toEqual({
                type: 'object',
                properties: {
                    status: { type: ['string', 'null'], enum: ['new', 'in_process', null] },
                    employees: { type: ['integer', 'null'] }
                },
                required: ['status', 'employees']
            });
        });

        it('describes each field and its instructions in the prompt', () => {
            const prompt = workflowAi.buildPrompt('Classify the lead Acme.', targets);
            expect(prompt).toContain('Classify the lead Acme.');
            expect(prompt).toContain('- "status": exactly one of these keys: "new" (New), "in_process" (In Process). Pick the stage.');
            expect(prompt).toContain('- "employees": a whole number.');
        });
    });

    describe('resolveOutputs', () => {
        const targets = workflowAi.usableTargets([
            { field: 'status', default: 'new' },
            { field: 'employees', default: '' },
            { field: 'title', default: 'Checked on {{today}}' }
        ], fields);

        it('uses valid answers, defaults for bad ones, and leaves the rest unchanged', () => {
            const result = workflowAi.resolveOutputs({ Status: 'Closed', employees: 'lots', title: 'CEO' }, targets);
            expect(result.values).toEqual({ status: 'new', title: 'CEO' });
            expect(result.outcomes.map((outcome) => outcome.source)).toEqual(['default', 'unchanged', 'ai']);
        });

        it('uses every default when there is no answer, filling their placeholders', () => {
            const result = workflowAi.resolveOutputs(null, targets, (text) => text.replace('{{today}}', '2026-12-16'));
            expect(result.values).toEqual({ status: 'new', title: 'Checked on 2026-12-16' });
        });
    });
});

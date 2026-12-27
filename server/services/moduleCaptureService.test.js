jest.mock('../db', () => ({ executeQuery: jest.fn() }));

const { executeQuery } = require('../db');
const teamService = require('./teamService');
const captureService = require('./moduleCaptureService');

const fields = [
    { name: 'name', type: 'VARCHAR(255)', label: 'Name' },
    { name: 'total', type: 'DECIMAL(10,2)', label: 'Total' },
    { name: 'status', type: 'LIST', label: 'Status', options: [{ key: 'new', label: 'New' }] },
    { name: 'account', type: 'RELATIONSHIP', relatedTable: 'accounts', relatedLabel: 'Accounts', label: 'Account' },
    { name: 'scan', type: 'FILE', label: 'Scan' }
];
const admin = { is_admin: true };

beforeEach(() => jest.clearAllMocks());

describe('settings', () => {
    it('are off unless they are valid and turned on', () => {
        const off = { enabled: false, fileField: '', excluded: [], hints: {} };
        expect(captureService.parseConfig(null)).toEqual(off);
        expect(captureService.parseConfig('{broken')).toEqual(off);
        expect(captureService.parseConfig({ enabled: 'yes', excluded: 'x', hints: [] })).toEqual(off);
    });

    it('drop what refers to fields the module does not have', () => {
        const config = captureService.parseConfig(JSON.stringify({
            enabled: true, fileField: 'SCAN', excluded: ['total', 'gone'], hints: { name: ' Top  left ', gone: 'x', status: '' }
        }));
        expect(captureService.pruneConfig(config, fields)).toEqual({
            enabled: true, fileField: 'scan', excluded: ['total'], hints: { name: 'Top left' }
        });
        expect(captureService.pruneConfig({ ...config, fileField: 'name' }, fields).fileField).toBe('');
    });
});

describe('canCapture', () => {
    it('leaves out read-only, system, password and file fields, and admin rights', () => {
        const can = (table, field) => captureService.canCapture(table, field);
        expect(can('leads', fields[0])).toBe(true);
        expect(can('leads', fields[3])).toBe(true);
        expect(can('leads', { ...fields[0], isReadOnly: true })).toBe(false);
        expect(can('leads', { name: 'date_entered', type: 'DATETIME' })).toBe(false);
        expect(can('leads', { name: 'secret', type: 'PASSWORD' })).toBe(false);
        expect(can('leads', fields[4])).toBe(false);
        expect(can('users', { name: 'is_admin', type: 'BOOLEAN' })).toBe(false);
    });
});

describe('prompt and answer', () => {
    it('describes the fields with their caption and hint', () => {
        const targets = captureService.buildTargets(fields.slice(0, 4), { NAME: 'Top left' });
        const prompt = captureService.buildPrompt({ note: 'Text of the PDF.', text: 'Invoice 7' }, targets);
        expect(prompt).toContain('Invoice 7');
        expect(prompt).toMatch(/"name": .*Caption: "Name"\. Top left/);
        expect(prompt).toMatch(/"account": .*Accounts record/);
        expect(captureService.buildFormat(targets).properties.other.items.properties.field.enum).toEqual(['name', 'total', 'status', 'account', null]);
    });

    it('keeps the given values and the details that are in no field', () => {
        const { raw, other } = captureService.readAnswer({
            fields: { NAME: 'Acme', total: 0, status: null, account: ' ', unknown: 'x' },
            other: [
                { label: 'Company', value: 'ACME', field: null },
                { label: 'Phone', value: '555', field: 'status' },
                { label: 'Ref', value: '7', field: 'name' },
                { label: 'Phone again', value: '555', field: null },
                null
            ]
        }, fields);
        expect(raw).toEqual({ name: 'Acme', total: 0 });
        expect(other).toEqual([{ label: 'Phone', value: '555', field: 'status' }, { label: 'Ref', value: '7', field: null }]);
    });

    it('survives an answer of another shape', () => {
        expect(captureService.readAnswer(null, fields)).toEqual({ raw: {}, other: [] });
        expect(captureService.readAnswer({ fields: [], other: {} }, fields)).toEqual({ raw: {}, other: [] });
    });
});

describe('suggest', () => {
    // Registered fields of the related module, then the answers of the record searches
    const mockRecords = (...searches) => {
        jest.spyOn(teamService, 'buildAccessFilter').mockResolvedValue(null);
        executeQuery.mockResolvedValueOnce([{ field_name: 'name', field_type: 'VARCHAR(255)' }]);
        searches.forEach((rows) => executeQuery.mockResolvedValueOnce(rows));
    };

    it('converts the text to the type of the field, or says why it does not fit', async () => {
        expect(await captureService.suggest(fields[1], '1.234,50', admin)).toMatchObject({ value: 1234.5, issue: '' });
        expect(await captureService.suggest(fields[2], 'Closed', admin)).toMatchObject({ value: null, text: 'Closed', issue: expect.stringContaining('Closed') });
    });

    it('links the only record of that name', async () => {
        mockRecords([{ id: 4, record_label: 'Acme' }]);
        expect(await captureService.suggest(fields[3], 'Acme', admin)).toMatchObject({ value: 4, issue: '', candidates: [] });
    });

    it('leaves similar names to the user', async () => {
        mockRecords([], [{ id: 4, record_label: 'Acme Ltd' }]);
        const suggestion = await captureService.suggest(fields[3], 'Acme', admin);
        expect(suggestion).toMatchObject({ value: null, candidates: [{ id: 4, label: 'Acme Ltd' }] });
        expect(suggestion.issue).not.toBe('');
    });

    it('does not look into modules the user may not read', async () => {
        const suggestion = await captureService.suggest(fields[3], 'Acme', { permissions: ['leads:create'] });
        expect(suggestion).toMatchObject({ value: null, candidates: [] });
        expect(executeQuery).not.toHaveBeenCalled();
    });
});

describe('capture', () => {
    it('is refused while the module has it off', async () => {
        executeQuery.mockResolvedValueOnce([{ capture_config: null }]).mockResolvedValueOnce([]);
        await expect(captureService.capture('leads', Buffer.from('%PDF-'), admin)).rejects.toMatchObject({ status: 409 });
    });

    it('only reads PDFs and pictures', async () => {
        await expect(captureService.readFile(Buffer.from('<html>'), {})).rejects.toMatchObject({ status: 400 });
        await expect(captureService.readFile({}, {})).rejects.toMatchObject({ status: 400 });
    });
});

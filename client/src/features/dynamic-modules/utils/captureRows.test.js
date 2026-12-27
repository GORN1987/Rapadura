import { buildRow, toFormValue } from './captureRows';

const text = { name: 'name', type: 'VARCHAR(255)' };
const list = { name: 'status', type: 'LIST', defaultValue: 'new' };
const flag = { name: 'paid', type: 'BOOLEAN' };
const date = { name: 'due', type: 'DATETIME' };
const suggest = (value) => ({ value, text: String(value) });

test('selects values for blank fields, not those that replace what the record has', () => {
    expect(buildRow(text, suggest('Acme'), '', false).include).toBe(true);
    expect(buildRow(text, suggest('Acme'), 'Other', false).include).toBe(false);
    expect(buildRow(text, suggest('Acme'), 'Other', true).include).toBe(false);
    expect(buildRow(text, suggest(null), '', false).include).toBe(false);
});

test('defaults of a new record can be replaced, those of a saved one are its values', () => {
    expect(buildRow(list, suggest('paid'), 'new', false).include).toBe(true);
    expect(buildRow(list, suggest('paid'), 'new', true).include).toBe(false);
    expect(buildRow(flag, suggest(1), false, false).include).toBe(true);
    expect(buildRow(flag, suggest(1), 0, true).include).toBe(false);
});

test('dates keep the day and time of the document in the time zone of the user', () => {
    const row = buildRow(date, suggest('2026-03-14 00:00:00'), '', false);
    expect(row.value).toBe('2026-03-14T00:00');
    const iso = toFormValue(date, row.value);
    expect(iso).toMatch(/Z$/);
    expect(new Date(iso).getDate()).toBe(14);
    expect(buildRow(date, suggest('2026-03-14 00:00:00'), iso, true).include).toBe(false);
});

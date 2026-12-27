import { isBooleanField, isDateField, isEmptyValue } from './fieldTypes';

/*
 * Rows of the review drawer: { col, value, text, issue, candidates, include }.
 * The server gives dates as the document shows them ("2026-03-14 00:00:00", no time zone); rows hold
 * them as a datetime-local input does, and the form gets the ISO date it uses for every date.
 */

const pad = (num) => String(num).padStart(2, '0');

export const toRowValue = (col, value) => (
    isDateField(col) && !isEmptyValue(value) ? String(value).replace(' ', 'T').slice(0, 16) : (value ?? '')
);

export const toFormValue = (col, value) => {
    if (!isDateField(col) || isEmptyValue(value)) return value;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toISOString();
};

// A value of the form, comparable with the value of a row
const comparable = (col, value) => {
    if (isEmptyValue(value)) return '';
    if (isBooleanField(col)) return value === true || value === 'true' || Number(value) === 1 ? '1' : '0';
    if (isDateField(col)) {
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return String(value);
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }
    const text = String(value).trim();
    return text !== '' && !Number.isNaN(Number(text)) ? String(Number(text)) : text;
};

export const isSameValue = (col, a, b) => comparable(col, a) === comparable(col, b);

// Whether the user has put something in the field: a new record starts with blanks and defaults
export const hasOwnValue = (col, current, isExisting) => {
    if (isEmptyValue(current)) return false;
    if (isExisting) return true;
    return isBooleanField(col) ? comparable(col, current) === '1' : !isSameValue(col, current, col.defaultValue);
};

// Values that would replace one the record already has start unselected
export const buildRow = (col, suggestion, current, isExisting) => {
    const value = toRowValue(col, suggestion.value);
    return {
        col,
        value,
        text: suggestion.text || '',
        issue: suggestion.issue || '',
        candidates: suggestion.candidates || [],
        include: !isEmptyValue(value) && !isSameValue(col, value, current) && !hasOwnValue(col, current, isExisting)
    };
};

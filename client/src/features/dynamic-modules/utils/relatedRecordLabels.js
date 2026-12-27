import { searchModuleRecords } from '../api/moduleRecordsApi';
import { t } from '../../../i18n';

// Columns that name a record, best first; email is only a last resort
const NAME_COLUMNS = ['name', 'display_name', 'full_name', 'subject', 'title', 'first_name', 'last_name', 'user_name', 'username'];
const LABEL_KEYWORDS = ['name', 'subject', 'title', 'label', 'display'];
const PERSON_NAME_COLUMNS = ['first_name', 'last_name'];

// Lower is better; Infinity when the column doesn't name the record
const labelRank = (columnName) => {
    const name = String(columnName).toLowerCase();
    const exact = NAME_COLUMNS.indexOf(name);
    if (exact !== -1) return exact;
    if (LABEL_KEYWORDS.some((kw) => name.includes(kw))) return NAME_COLUMNS.length;
    if (name.includes('email')) return NAME_COLUMNS.length + 1;
    return Infinity;
};

const pickBest = (names) => names.reduce((best, name) => (labelRank(name) < labelRank(best ?? '') ? name : best), null);

// Shared across the app session so each related record is only resolved once
const labelCache = new Map();
const pendingRequests = new Map();

const cacheKey = (tableName, id) => `${tableName}:${id}`;

// Picks a human-friendly label from a related record (its name, subject, "first last" name...)
export const getRecordLabel = (record) => {
    if (!record) return '';
    const keys = Object.keys(record).filter((key) => record[key] !== null && record[key] !== undefined && String(record[key]).trim() !== '');
    const labelKey = pickBest(keys);
    if (!labelKey) return t('Record #{id}', { id: record.id });

    // People: "First Last" rather than just one half of the name
    if (PERSON_NAME_COLUMNS.includes(labelKey.toLowerCase())) {
        const fullName = PERSON_NAME_COLUMNS
            .map((part) => keys.find((key) => key.toLowerCase() === part))
            .filter(Boolean)
            .map((key) => record[key])
            .join(' ');
        if (fullName) return fullName;
    }
    return String(record[labelKey]);
};

// Columns that link to the record in list views: the name column (both first and last name for people),
// falling back to the first non-id column
export const getLabelColumns = (columns = []) => {
    const best = pickBest(columns.map((col) => col.name));
    if (best && PERSON_NAME_COLUMNS.includes(String(best).toLowerCase())) {
        return columns.filter((col) => PERSON_NAME_COLUMNS.includes(String(col.name).toLowerCase()));
    }
    const fallback = best
        ? columns.find((col) => col.name === best)
        : columns.find((col) => String(col.name).toLowerCase() !== 'id') || columns[0];
    return fallback ? [fallback] : [];
};


export const cacheRecordLabel =(tableName, record) => {
    if (!tableName || record?.id === undefined || record?.id === null) return;
    labelCache.set(cacheKey(tableName, record.id), getRecordLabel(record));
};

export const getCachedRecordLabel = (tableName, id) => labelCache.get(cacheKey(tableName, id));

export const fetchRecordLabel = (tableName, id) => {
    const key = cacheKey(tableName, id);
    if (labelCache.has(key)) return Promise.resolve(labelCache.get(key));
    if (pendingRequests.has(key)) return pendingRequests.get(key);

    const request = searchModuleRecords(tableName, [{ field: 'id', operator: '=', value: id }])
        .then((rows) => {
            const record = rows.find((row) => String(row.id) === String(id));
            if (!record) return null;
            cacheRecordLabel(tableName, record);
            return labelCache.get(key);
        })
        .finally(() => pendingRequests.delete(key));

    pendingRequests.set(key, request);
    return request;
};

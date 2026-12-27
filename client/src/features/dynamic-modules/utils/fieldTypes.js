import { getLocale, moduleLabel } from '../../../i18n';

// Normalizes DB types like "VARCHAR(255)" or "DECIMAL(10,2)" to "varchar" / "decimal"
export const getBaseType = (col) =>
    String(col?.type || col?.dataType || '').toLowerCase().split('(')[0].trim();

export const isRelationshipField = (col) =>
    Boolean(col?.isRelationship) || getBaseType(col) === 'relationship';

export const isBooleanField = (col) => ['boolean', 'tinyint'].includes(getBaseType(col));

export const isNumericField = (col) => ['int', 'decimal', 'number', 'float'].includes(getBaseType(col));

export const isTextAreaField = (col) => getBaseType(col) === 'text';

// PASSWORD fields are write-only: the server never sends their value, and saving one blank keeps the stored one
export const isPasswordField = (col) => getBaseType(col) === 'password';

// System-managed "teams" field of team-scoped modules: its value is a list of { id, name }
export const isTeamsField = (col) => getBaseType(col) === 'teams';

// FILE fields: the value is the path of a file uploaded to the server (/upload/<random>_<file name>)
export const isFileField = (col) => getBaseType(col) === 'file';

// The original file name of a FILE field value (without the random prefix)
export const getFileName = (value) => {
    const fileName = String(value ?? '').split('/').pop();
    return fileName.replace(/^[0-9a-f]{32}_/, '') || fileName;
};

// LIST fields: the value is the key of an item of an admin-managed value list, given as
// `col.options` ([{ value: key, label }]) with the module schema
export const isListField = (col) => getBaseType(col) === 'list';

// The label of a LIST value; keys no longer in the list show as they are
export const getListOptionLabel = (col, value) => (
    (col?.options || []).find((opt) => String(opt.value) === String(value))?.label ?? String(value)
);

// EMAIL fields hold one or more addresses as "primary@x.com, other@y.com": the first one is the primary
export const isEmailField = (col) => getBaseType(col) === 'email';

const EMAIL_PATTERN = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export const isValidEmail = (address) => EMAIL_PATTERN.test(String(address ?? '').trim());

// "a@x.com, b@y.com" → ['a@x.com', 'b@y.com'] (duplicates dropped, order kept)
export const parseEmailList = (value) => {
    const seen = new Set();
    return (Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/))
        .map((address) => String(address ?? '').trim())
        .filter((address) => {
            const key = address.toLowerCase();
            if (!address || seen.has(key)) return false;
            seen.add(key);
            return true;
        });
};

export const formatEmailList = (addresses) => parseEmailList(addresses).join(', ');

// Fields computed by the server (e.g. teams) rather than stored as module columns
export const isVirtualField = (col) => Boolean(col?.isVirtual);

export const formatTeamNames = (teams) => (
    Array.isArray(teams) ? teams.map((team) => team?.name ?? `#${team?.id ?? team}`).join(', ') : ''
);

export const isEmptyValue = (value) =>
    value === undefined || value === null || String(value).trim() === '';

// Whether a field may be edited by the current user (respects the field's read-only configuration)
export const canEditField = (col, hasEditPermission) =>
    Boolean(hasEditPermission) && !col?.isReadOnly && !col?.hidden && String(col?.name).toLowerCase() !== 'id';

export const getFieldLabel =(col) => col.label || col.name.toUpperCase();

// Caption of a module, in the user's language
export const formatTableName = (tableName = '') => (tableName ? moduleLabel(tableName) : '');

// System modules have their own pages (/users, /admin/teams); every other module lives at /modules/:table
const SYSTEM_MODULE_PATHS = { users: '/users', teams: '/admin/teams' };

export const getRecordPath = (tableName, id) => (
    `${SYSTEM_MODULE_PATHS[tableName] || `/modules/${tableName}`}/${id}`
);

// Out-of-the-box fields of every module: filled by the server, never editable or removable
export const SYSTEM_FIELD_NAMES = ['date_entered', 'date_modified'];

export const isSystemField = (colOrName) =>
    SYSTEM_FIELD_NAMES.includes(String(colOrName?.name ?? colOrName ?? '').toLowerCase());

export const isDateField = (col) => ['datetime', 'date', 'timestamp'].includes(getBaseType(col));

// Dates in the viewer's locale and timezone (e.g. "24/10/2026, 12:41"); other values unchanged
export const formatDateTime = (value) => {
    if (value === null || value === undefined || value === '') return '';
    const date = value instanceof Date ? value : new Date(value);
    if (isNaN(date.getTime())) return String(value);
    return date.toLocaleString(getLocale(), { dateStyle: 'short', timeStyle: 'short' });
};

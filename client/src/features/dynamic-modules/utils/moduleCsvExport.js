import { buildCsv, csvFilename, downloadCsv } from '../../../utils/csvExport';
import { searchModuleRecords } from '../api/moduleRecordsApi';
import { getBaseType, getListOptionLabel, isBooleanField, isDateField, isListField, isRelationshipField, isTeamsField } from './fieldTypes';
import { getRecordLabel } from './relatedRecordLabels';
import { t } from '../../../i18n';

// Password values never leave the app
export const getExportableColumns = (columns) => columns.filter((col) => getBaseType(col) !== 'password');

const pad = (n) => String(n).padStart(2, '0');

// Local time as "2026-10-24 12:41": sorts correctly and spreadsheets recognise it as a date
const formatCsvDate = (value) => {
    const date = value instanceof Date ? value : new Date(value);
    if (isNaN(date.getTime())) return String(value);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

// Map of "table:id" -> label for every linked record in `rows` (one lookup per related module)
const resolveRelationshipLabels = async (columns, rows) => {
    const idsByTable = new Map();
    columns.filter((col) => isRelationshipField(col) && col.relatedTable).forEach((col) => {
        const ids = idsByTable.get(col.relatedTable) || new Set();
        rows.forEach((row) => {
            if (row[col.name] !== null && row[col.name] !== undefined && row[col.name] !== '') ids.add(row[col.name]);
        });
        idsByTable.set(col.relatedTable, ids);
    });

    const labels = new Map();
    await Promise.all([...idsByTable.entries()].map(async ([table, ids]) => {
        if (!ids.size) return;
        try {
            const records = await searchModuleRecords(table, [{ field: 'id', operator: 'IN', value: [...ids] }]);
            records.forEach((record) => labels.set(`${table}:${record.id}`, getRecordLabel(record)));
        } catch (err) {
            // No access to the related module: the export falls back to the record ids
            console.warn(`Could not resolve ${table} names for the export:`, err);
        }
    }));
    return labels;
};

/**
 * Downloads `rows` of a module as CSV with the given `columns` (in order), using readable values:
 * linked record names, Yes / No, team names and local dates.
 */
export const exportModuleCsv = async ({ tableName, columns, rows }) => {
    const exportColumns = getExportableColumns(columns);
    const labels = await resolveRelationshipLabels(exportColumns, rows);

    const getValue = (row, column) => {
        const col = column.source;
        const value = row[col.name];
        if (isTeamsField(col)) return (Array.isArray(value) ? value : []).map((team) => team?.name ?? team).join('; ');
        if (value === null || value === undefined || value === '') return '';
        if (isRelationshipField(col)) return labels.get(`${col.relatedTable}:${value}`) || `#${value}`;
        if (isBooleanField(col)) return value === true || value === 1 || value === '1' || value === 'true' ? t('Yes') : t('No');
        if (isDateField(col)) return formatCsvDate(value);
        if (isListField(col)) return getListOptionLabel(col, value);
        return value;
    };

    const csvColumns = exportColumns.map((col) => ({ key: col.name, label: col.label || col.name, source: col }));
    downloadCsv(csvFilename(tableName), buildCsv(csvColumns, rows, getValue));
};

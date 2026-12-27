import { formatDateTimeLong, getLocale, t } from '../../../i18n';

// Shared vocabulary of the report builder: mirrors server/services/reportService.js

export const BASE_SOURCE = 'base';

export const REPORT_TYPES = [
    { value: 'list', get label() { return t('List'); }, get description() { return t('One row per record with the columns you choose.'); } },
    { value: 'aggregate', get label() { return t('Aggregation'); }, get description() { return t('Group records and compute totals such as count, sum or average.'); } }
];

export const CHART_TYPES = [
    { value: 'none', get label() { return t('No chart'); } },
    { value: 'bar', get label() { return t('Bar chart'); } },
    { value: 'line', get label() { return t('Line chart'); } },
    { value: 'pie', get label() { return t('Pie chart'); } }
];

export const AGGREGATION_LABELS = {
    get GROUP() { return t('Group by'); },
    get GROUP_DAY() { return t('Group by day'); },
    get GROUP_MONTH() { return t('Group by month'); },
    get GROUP_YEAR() { return t('Group by year'); },
    get COUNT() { return t('Count'); },
    get COUNT_DISTINCT() { return t('Count distinct'); },
    get SUM() { return t('Sum'); },
    get AVG() { return t('Average'); },
    get MIN() { return t('Minimum'); },
    get MAX() { return t('Maximum'); }
};

export const OPERATOR_LABELS = {
    get equals() { return t('equals'); },
    get not_equals() { return t('does not equal'); },
    get contains() { return t('contains'); },
    get not_contains() { return t('does not contain'); },
    get starts_with() { return t('starts with'); },
    get ends_with() { return t('ends with'); },
    get greater_than() { return t('greater than'); },
    get greater_or_equal() { return t('greater than or equal to'); },
    get less_than() { return t('less than'); },
    get less_or_equal() { return t('less than or equal to'); },
    get is_empty() { return t('is empty'); },
    get is_not_empty() { return t('is not empty'); },
    get is_true() { return t('is true'); },
    get is_false() { return t('is false'); }
};

// Date fields read better with before / after wording
const DATE_OPERATOR_LABELS = {
    get equals() { return t('is on'); },
    get not_equals() { return t('is not on'); },
    get greater_than() { return t('is after'); },
    get greater_or_equal() { return t('is on or after'); },
    get less_than() { return t('is before'); },
    get less_or_equal() { return t('is on or before'); }
};

export const VALUELESS_OPERATORS = ['is_empty', 'is_not_empty', 'is_true', 'is_false'];

export const isGrouping = (aggregate) => String(aggregate || '').startsWith('GROUP');

export const operatorLabel = (operator, kind) =>
    (kind === 'date' && DATE_OPERATOR_LABELS[operator]) || OPERATOR_LABELS[operator] || operator;

export const MAX_FILTER_DEPTH = 5;

export const emptyFilterGroup = (logic = 'AND') => ({ type: 'group', logic, children: [] });

// Older reports store a flat list of conditions, which all had to match
export const toFilterGroup = (filters) => {
    if (Array.isArray(filters)) {
        return { type: 'group', logic: 'AND', children: filters.map((f) => ({ type: 'condition', ...f })) };
    }
    return filters?.type === 'group' ? filters : emptyFilterGroup();
};

export const collectConditions = (node) => {
    if (!node) return [];
    if (node.type !== 'group') return [node];
    return node.children.flatMap(collectConditions);
};

// Drops groups left without conditions
export const pruneFilterGroup = (group) => ({
    ...group,
    children: group.children
        .map((child) => (child.type === 'group' ? pruneFilterGroup(child) : child))
        .filter((child) => child.type !== 'group' || child.children.length > 0)
});

export const emptyDefinition = () => ({
    name: '',
    type: 'list',
    module: '',
    columns: [],
    filters: emptyFilterGroup(),
    chart: 'none'
});

/**
 * Field sources of a report: the module itself, then each relationship one hop away.
 */
export const buildSources = (schema) => {
    if (!schema?.module) return [];
    return [
        {
            key: BASE_SOURCE,
            label: schema.module.displayName,
            description: t('Fields of this module'),
            fields: schema.module.fields
        },
        ...schema.links.map((link) => ({
            key: link.key,
            label: link.label,
            description: link.cardinality === 'many' ? t('{description} · may return several rows', { description: link.description }) : link.description,
            fields: link.fields
        }))
    ];
};

export const findField = (sources, sourceKey, fieldName) => {
    const source = sources.find((s) => s.key === sourceKey);
    const field = source?.fields.find((f) => f.name === fieldName);
    return { source, field };
};

export const fieldLabel = (sources, sourceKey, fieldName) => {
    const { source, field } = findField(sources, sourceKey, fieldName);
    const name = field?.label || fieldName;
    if (!source) return name;
    return sourceKey === BASE_SOURCE ? name : `${source.label} › ${name}`;
};

// Keeps the columns valid when the report type changes
export const adaptColumnsToType = (columns, type) => {
    if (type === 'aggregate') {
        return columns.map((col) => ({ ...col, aggregate: col.aggregate || 'GROUP' }));
    }
    const seen = new Set();
    return columns
        .map(({ aggregate, ...col }) => col)
        .filter((col) => {
            const key = `${col.source}.${col.field}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
};

// Label of a list item; other values, and keys no longer in the list, as they are
export const optionLabel = (options, value) => (
    options?.find((option) => String(option.value) === String(value))?.label ?? value
);

export const formatCellValue = (value, column) => {
    if (value === null || value === undefined || value === '') return '—';
    const isMeasure = column?.role === 'measure';
    if (!isMeasure && column?.kind === 'boolean') return Number(value) ? t('Yes') : t('No');
    if (!isMeasure && column?.kind === 'date' && column?.aggregate !== 'GROUP_DAY'
        && column?.aggregate !== 'GROUP_MONTH' && column?.aggregate !== 'GROUP_YEAR') {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? String(value) : formatDateTimeLong(date);
    }
    if (isMeasure && column?.aggregate === 'AVG') {
        const num = Number(value);
        return Number.isNaN(num) ? String(value) : num.toLocaleString(getLocale(), { maximumFractionDigits: 2 });
    }
    if (column?.options) return String(optionLabel(column.options, value));
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
};

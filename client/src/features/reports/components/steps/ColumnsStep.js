import React, { useState } from 'react';
import {
    Box, Button, FormControl, InputLabel, Select, MenuItem, Typography, Table, TableHead, TableRow,
    TableCell, TableBody, IconButton, Alert, Chip, ListSubheader
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import SourceFieldSelect from '../SourceFieldSelect';
import {
    AGGREGATION_LABELS, BASE_SOURCE, CHART_TYPES, fieldLabel, findField, isGrouping
} from '../../utils/reportDefinition';
import { t } from '../../../../i18n';

// Groupings first, then measures, under their own headers
const renderAggregationOptions = (aggregations = []) => {
    const groups = aggregations.filter(isGrouping);
    const measures = aggregations.filter((op) => !isGrouping(op));
    return [
        <ListSubheader key="h-group">{t('Group')}</ListSubheader>,
        ...groups.map((op) => <MenuItem key={op} value={op}>{AGGREGATION_LABELS[op] || op}</MenuItem>),
        <ListSubheader key="h-measure">{t('Calculate')}</ListSubheader>,
        ...measures.map((op) => <MenuItem key={op} value={op}>{AGGREGATION_LABELS[op] || op}</MenuItem>)
    ];
};

function AggregationSelect({ field, value, onChange, label = t('Operation') }) {
    return (
        <FormControl size="small" sx={{ minWidth: 170 }} disabled={!field}>
            <InputLabel>{label}</InputLabel>
            <Select
                value={field?.aggregations.includes(value) ? value : ''}
                label={label}
                onChange={(e) => onChange(e.target.value)}
            >
                {renderAggregationOptions(field?.aggregations)}
            </Select>
        </FormControl>
    );
}

export default function ColumnsStep({ definition, sources, onColumnsChange, onChartChange }) {
    const isAggregate = definition.type === 'aggregate';
    const [draft, setDraft] = useState({ source: BASE_SOURCE, field: '', aggregate: '' });
    const { columns } = definition;

    const draftField = findField(sources, draft.source, draft.field).field;
    const sameColumn = (col) => col.source === draft.source && col.field === draft.field
        && (!isAggregate || col.aggregate === draft.aggregate);
    const canAdd = Boolean(draftField) && (!isAggregate || draft.aggregate) && !columns.some(sameColumn);

    // List reports show each field once
    const disabledFields = isAggregate
        ? []
        : columns.filter((col) => col.source === draft.source).map((col) => col.field);

    const handleDraftFieldChange = ({ source, field }) => {
        const nextField = findField(sources, source, field).field;
        // Numbers default to Sum, everything else to Group by
        const defaultOp = nextField?.aggregations.includes('SUM') ? 'SUM' : nextField?.aggregations[0] || '';
        setDraft({ source, field, aggregate: isAggregate ? defaultOp : '' });
    };

    const handleAdd = () => {
        if (!canAdd) return;
        const column = { source: draft.source, field: draft.field, ...(isAggregate ? { aggregate: draft.aggregate } : {}) };
        onColumnsChange([...columns, column]);
        setDraft({ source: draft.source, field: '', aggregate: '' });
    };

    const handleAddAllModuleFields = () => {
        const base = sources.find((s) => s.key === BASE_SOURCE);
        const existing = new Set(columns.filter((c) => c.source === BASE_SOURCE).map((c) => c.field));
        const added = (base?.fields || [])
            .filter((f) => !existing.has(f.name))
            .map((f) => ({ source: BASE_SOURCE, field: f.name }));
        onColumnsChange([...columns, ...added]);
    };

    const updateColumn = (index, patch) =>
        onColumnsChange(columns.map((col, i) => (i === index ? { ...col, ...patch } : col)));

    const moveColumn = (index, delta) => {
        const target = index + delta;
        if (target < 0 || target >= columns.length) return;
        const next = [...columns];
        [next[index], next[target]] = [next[target], next[index]];
        onColumnsChange(next);
    };

    const removeColumn = (index) => onColumnsChange(columns.filter((_, i) => i !== index));

    const hasMeasure = columns.some((col) => !isGrouping(col.aggregate));

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <Typography variant="body2" color="text.secondary">
                {isAggregate
                    ? t('Pick the fields to group by and the values to calculate. Fields can come from this module or from modules related to it.')
                    : t('Pick the columns to show. Fields can come from this module or from modules related to it.')}
            </Typography>

            <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
                <SourceFieldSelect
                    sources={sources}
                    source={draft.source}
                    field={draft.field}
                    onChange={handleDraftFieldChange}
                    disabledFields={disabledFields}
                />
                {isAggregate && (
                    <AggregationSelect
                        field={draftField}
                        value={draft.aggregate}
                        onChange={(aggregate) => setDraft((prev) => ({ ...prev, aggregate }))}
                    />
                )}
                <Button variant="outlined" startIcon={<AddIcon />} onClick={handleAdd} disabled={!canAdd}>
                    {t('Add column')}
                </Button>
                {!isAggregate && (
                    <Button onClick={handleAddAllModuleFields}>{t('Add all module fields')}</Button>
                )}
            </Box>

            {columns.length === 0 ? (
                <Box sx={{ p: 3, textAlign: 'center', bgcolor: 'action.hover', borderRadius: 1 }}>
                    <Typography color="text.secondary">{t('No columns yet.')}</Typography>
                </Box>
            ) : (
                <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                    <TableHead>
                        <TableRow>
                            <TableCell width={48}>#</TableCell>
                            <TableCell>{t('Field')}</TableCell>
                            {isAggregate && <TableCell>{t('Operation')}</TableCell>}
                            <TableCell align="right">{t('Actions')}</TableCell>
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {columns.map((col, index) => {
                            const { field } = findField(sources, col.source, col.field);
                            return (
                                <TableRow key={`${col.source}.${col.field}.${col.aggregate || ''}`}>
                                    <TableCell>{index + 1}</TableCell>
                                    <TableCell>
                                        {fieldLabel(sources, col.source, col.field)}
                                        {!field && <Chip label={t('Unavailable')} color="error" size="small" sx={{ ml: 1 }} />}
                                    </TableCell>
                                    {isAggregate && (
                                        <TableCell>
                                            <AggregationSelect
                                                field={field}
                                                value={col.aggregate}
                                                onChange={(aggregate) => updateColumn(index, { aggregate })}
                                            />
                                        </TableCell>
                                    )}
                                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                                        <IconButton size="small" onClick={() => moveColumn(index, -1)} disabled={index === 0} title={t('Move up')}>
                                            <ArrowUpwardIcon fontSize="small" />
                                        </IconButton>
                                        <IconButton size="small" onClick={() => moveColumn(index, 1)} disabled={index === columns.length - 1} title={t('Move down')}>
                                            <ArrowDownwardIcon fontSize="small" />
                                        </IconButton>
                                        <IconButton size="small" color="error" onClick={() => removeColumn(index)} title={t('Remove')}>
                                            <DeleteIcon fontSize="small" />
                                        </IconButton>
                                    </TableCell>
                                </TableRow>
                            );
                        })}
                    </TableBody>
                </Table>
                </Box>
            )}

            {isAggregate && columns.length > 0 && !hasMeasure && (
                <Alert severity="warning">
                    {t('Add at least one column with a calculation (Count, Sum, Average, ...).')}
                </Alert>
            )}

            {isAggregate && (
                <FormControl size="small" sx={{ maxWidth: 240 }}>
                    <InputLabel>{t('Chart')}</InputLabel>
                    <Select value={definition.chart} label={t('Chart')} onChange={(e) => onChartChange(e.target.value)}>
                        {CHART_TYPES.map((chart) => (
                            <MenuItem key={chart.value} value={chart.value}>{chart.label}</MenuItem>
                        ))}
                    </Select>
                </FormControl>
            )}
        </Box>
    );
}

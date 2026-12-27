import React, { useState } from 'react';
import {
    Box, Button, FormControl, InputLabel, Select, MenuItem, TextField, Typography, IconButton,
    ToggleButton, ToggleButtonGroup, Chip, Tooltip
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import DeleteIcon from '@mui/icons-material/Delete';
import PlaylistAddIcon from '@mui/icons-material/PlaylistAdd';
import SourceFieldSelect from '../SourceFieldSelect';
import {
    BASE_SOURCE, MAX_FILTER_DEPTH, VALUELESS_OPERATORS, emptyFilterGroup, fieldLabel, findField, operatorLabel, optionLabel
} from '../../utils/reportDefinition';
import { t } from '../../../../i18n';

const INPUT_TYPES = { number: 'number', id: 'number', reference: 'number', date: 'date' };

const LOGIC_HELP = {
    get AND() { return t('all of the following'); },
    get OR() { return t('any of the following'); }
};

// List fields are compared with an item picked from their list; "contains" and the like take any text
const picksOption = (field, operator) => Boolean(field?.options) && ['equals', 'not_equals'].includes(operator);

export const describeFilter = (sources, filter) => {
    const { field } = findField(sources, filter.source, filter.field);
    const subject = fieldLabel(sources, filter.source, filter.field);
    const verb = operatorLabel(filter.operator, field?.kind);
    return VALUELESS_OPERATORS.includes(filter.operator) ? `${subject} ${verb}` : `${subject} ${verb} "${picksOption(field, filter.operator) ? optionLabel(field.options, filter.value) : filter.value}"`;
};

// Immutable update of the node at `path` (list of child indexes from the root group)
const updateAt = (node, path, fn) => {
    if (!path.length) return fn(node);
    const [index, ...rest] = path;
    return {
        ...node,
        children: node.children.map((child, i) => (i === index ? updateAt(child, rest, fn) : child))
    };
};

const removeAt = (root, path) => updateAt(root, path.slice(0, -1), (group) => ({
    ...group,
    children: group.children.filter((_, i) => i !== path[path.length - 1])
}));

function FilterDraft({ sources, onAdd, onCancel }) {
    const [draft, setDraft] = useState({ source: BASE_SOURCE, field: '', operator: '', value: '' });

    const draftField = findField(sources, draft.source, draft.field).field;
    const needsValue = draft.operator && !VALUELESS_OPERATORS.includes(draft.operator);
    const isPicking = picksOption(draftField, draft.operator);
    const canAdd = Boolean(draftField && draft.operator) && (!needsValue || String(draft.value).trim() !== '');

    const handleFieldChange = ({ source, field }) => {
        const nextField = findField(sources, source, field).field;
        setDraft({ source, field, operator: nextField?.operators[0] || '', value: '' });
    };

    const handleAdd = () => {
        if (!canAdd) return;
        onAdd({
            type: 'condition',
            source: draft.source,
            field: draft.field,
            operator: draft.operator,
            value: needsValue ? String(draft.value).trim() : ''
        });
        setDraft((prev) => ({ ...prev, value: '' }));
    };

    return (
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center', p: 1.5, bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 1 }}>
            <SourceFieldSelect sources={sources} source={draft.source} field={draft.field} onChange={handleFieldChange} />
            <FormControl size="small" sx={{ minWidth: 190 }} disabled={!draftField}>
                <InputLabel>{t('Condition')}</InputLabel>
                <Select
                    value={draftField?.operators.includes(draft.operator) ? draft.operator : ''}
                    label={t('Condition')}
                    onChange={(e) => setDraft((prev) => ({ ...prev, operator: e.target.value,
                        // An item's key and typed text don't mix
                        value: picksOption(draftField, e.target.value) === isPicking ? prev.value : ''
                    }))}
                >
                    {(draftField?.operators || []).map((op) => (
                        <MenuItem key={op} value={op}>{operatorLabel(op, draftField?.kind)}</MenuItem>
                    ))}
                </Select>
            </FormControl>
            {needsValue && (
                <TextField
                    size="small"
                    select={isPicking}
                    label={t('Value')}
                    type={INPUT_TYPES[draftField?.kind] || 'text'}
                    value={draft.value}
                    onChange={(e) => setDraft((prev) => ({ ...prev, value: e.target.value }))}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleAdd(); }}
                    slotProps={{ inputLabel: { shrink: true } }}
                    sx={{ minWidth: 180 }}
                >
                    {isPicking ? draftField.options.map(({ value, label }) => <MenuItem key={value} value={value}>{label}</MenuItem>) : null}
                </TextField>
            )}
            <Button variant="contained" size="small" onClick={handleAdd} disabled={!canAdd}>{t('Add')}</Button>
            <IconButton size="small" onClick={onCancel} title={t('Close')}><CloseIcon fontSize="small" /></IconButton>
        </Box>
    );
}

// The group's operator, shown between its items; clicking switches it for the whole group
function LogicConnector({ logic, onToggle }) {
    return (
        <Box sx={{ display: 'flex', alignItems: 'center', pl: 2 }}>
            <Tooltip title={logic === 'AND' ? t('Click to switch every operator of this group to OR') : t('Click to switch every operator of this group to AND')}>
                <Chip
                    label={t(logic)}
                    size="small"
                    color={logic === 'AND' ? 'primary' : 'warning'}
                    onClick={onToggle}
                    sx={{ fontWeight: 700, minWidth: 48 }}
                />
            </Tooltip>
        </Box>
    );
}

function FilterGroup({ group, path, sources, onChange, onRemove }) {
    const [adding, setAdding] = useState(false);
    const depth = path.length;
    const isRoot = depth === 0;

    const setLogic = (logic) => { if (logic) onChange(path, (node) => ({ ...node, logic })); };
    const toggleLogic = () => setLogic(group.logic === 'AND' ? 'OR' : 'AND');
    const addChild = (child) => onChange(path, (node) => ({ ...node, children: [...node.children, child] }));

    return (
        <Box
            sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: 1,
                p: 1.5,
                borderRadius: 1,
                border: 1,
                borderColor: 'divider',
                borderLeft: 4,
                borderLeftColor: group.logic === 'AND' ? 'primary.main' : 'warning.main',
                bgcolor: depth % 2 === 0 ? 'action.hover' : 'background.paper'
            }}
        >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Typography variant="body2">{t('Match')}</Typography>
                <ToggleButtonGroup size="small" exclusive value={group.logic} onChange={(e, logic) => setLogic(logic)}>
                    <ToggleButton value="AND">{t('AND')}</ToggleButton>
                    <ToggleButton value="OR">{t('OR')}</ToggleButton>
                </ToggleButtonGroup>
                <Typography variant="body2" color="text.secondary">{LOGIC_HELP[group.logic]}</Typography>
                <Box sx={{ flex: 1 }} />
                <Button size="small" startIcon={<AddIcon />} onClick={() => setAdding(true)} disabled={adding}>
                    {t('Filter')}
                </Button>
                <Button
                    size="small"
                    startIcon={<PlaylistAddIcon />}
                    onClick={() => addChild(emptyFilterGroup(group.logic === 'AND' ? 'OR' : 'AND'))}
                    disabled={depth >= MAX_FILTER_DEPTH - 1}
                >
                    {t('Group')}
                </Button>
                {!isRoot && (
                    <IconButton size="small" color="error" onClick={() => onRemove(path)} title={t('Remove group')}>
                        <DeleteIcon fontSize="small" />
                    </IconButton>
                )}
            </Box>

            {group.children.length === 0 && !adding && (
                <Typography variant="body2" color="text.secondary" sx={{ py: 1, pl: 1 }}>
                    {isRoot ? t('No filters: every accessible record is included.') : t('Empty group: add a filter or remove it.')}
                </Typography>
            )}

            {group.children.map((child, index) => {
                const childPath = [...path, index];
                return (
                    // eslint-disable-next-line react/no-array-index-key
                    <React.Fragment key={index}>
                        {index > 0 && <LogicConnector logic={group.logic} onToggle={toggleLogic} />}
                        {child.type === 'group' ? (
                            <FilterGroup group={child} path={childPath} sources={sources} onChange={onChange} onRemove={onRemove} />
                        ) : (
                            <Box
                                sx={{
                                    display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.75,
                                    bgcolor: 'background.paper', border: 1, borderRadius: 1,
                                    borderColor: findField(sources, child.source, child.field).field ? 'divider' : 'error.main'
                                }}
                            >
                                <Typography variant="body2" sx={{ flex: 1 }}>{describeFilter(sources, child)}</Typography>
                                {!findField(sources, child.source, child.field).field && (
                                    <Chip label={t('Unavailable')} color="error" size="small" />
                                )}
                                <IconButton size="small" onClick={() => onRemove(childPath)} title={t('Remove filter')}>
                                    <CloseIcon fontSize="small" />
                                </IconButton>
                            </Box>
                        )}
                    </React.Fragment>
                );
            })}

            {adding && (
                <>
                    {group.children.length > 0 && <LogicConnector logic={group.logic} onToggle={toggleLogic} />}
                    <FilterDraft sources={sources} onAdd={addChild} onCancel={() => setAdding(false)} />
                </>
            )}
        </Box>
    );
}

export default function FiltersStep({ definition, sources, onFiltersChange }) {
    const root = definition.filters;

    const handleChange = (path, fn) => onFiltersChange(updateAt(root, path, fn));
    const handleRemove = (path) => onFiltersChange(removeAt(root, path));

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Typography variant="body2" color="text.secondary">
                {t('Optional. Use groups to combine AND and OR, e.g. Status is "Open" AND (Amount > 100 OR Priority is "High"). A filter on a related module keeps the records that have at least one related record matching it.')}
            </Typography>
            <FilterGroup group={root} path={[]} sources={sources} onChange={handleChange} onRemove={handleRemove} />
        </Box>
    );
}

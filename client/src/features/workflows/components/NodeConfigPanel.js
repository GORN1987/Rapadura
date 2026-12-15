import React, { useRef, useState } from 'react';
import {
    Alert, Box, Button, Divider, FormControlLabel, IconButton, Switch, InputAdornment, ListSubheader, Menu, MenuItem, TextField, ToggleButton,
    ToggleButtonGroup, Tooltip, Typography
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DataObjectIcon from '@mui/icons-material/DataObject';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import { NODE_TYPES, humanize } from '../utils/nodeTypes';

/*
 * Settings of the step (or arrow) selected on the Workflow Designer stage.
 * meta: { fields: [{ name, type, relatedTable, options, settable }], emailAccounts, operators }
 */

const SPECIAL_PLACEHOLDERS = [
    { token: 'id', label: 'Record ID' },
    { token: 'record_link', label: 'Link to the record' },
    { token: 'now', label: 'Current date and time' },
    { token: 'today', label: 'Current date' },
    { token: 'current_user_id', label: 'ID of the user who saved' },
    { token: 'current_user_email', label: 'Email of the user who saved' }
];

// Placeholders offered by the "insert field" menus
const placeholderGroups = (fields) => {
    const own = fields.filter((field) => field.type !== 'PASSWORD').map((field) => ({ token: field.name, label: humanize(field.name) }));
    const linked = fields
        .filter((field) => field.type === 'RELATIONSHIP' && field.relatedTable)
        .flatMap((field) => (field.relatedTable === 'users'
            ? [
                { token: `${field.name}.email`, label: `${humanize(field.name)} › Email` },
                { token: `${field.name}.display_name`, label: `${humanize(field.name)} › Display Name` }
            ]
            : [{ token: `${field.name}.name`, label: `${humanize(field.name)} › Name` }]));
    return [
        { title: 'Record fields', items: own },
        ...(linked.length ? [{ title: 'Linked records', items: linked }] : []),
        { title: 'Other', items: SPECIAL_PLACEHOLDERS }
    ];
};

// A text field with a menu that inserts {{placeholders}} at the caret
function PlaceholderTextField({ fields, value, onChange, ...props }) {
    const inputRef = useRef(null);
    const [anchor, setAnchor] = useState(null);

    const insert = (token) => {
        const text = String(value ?? '');
        const input = inputRef.current;
        const start = input?.selectionStart ?? text.length;
        const end = input?.selectionEnd ?? text.length;
        const placeholder = `{{${token}}}`;
        onChange(text.slice(0, start) + placeholder + text.slice(end));
        setAnchor(null);
        setTimeout(() => {
            input?.focus();
            input?.setSelectionRange(start + placeholder.length, start + placeholder.length);
        }, 0);
    };

    return (
        <>
            <TextField
                fullWidth
                size="small"
                value={value ?? ''}
                onChange={(e) => onChange(e.target.value)}
                inputRef={inputRef}
                slotProps={{
                    input: {
                        endAdornment: (
                            <InputAdornment position="end" sx={{ alignSelf: props.multiline ? 'flex-start' : 'center', mt: props.multiline ? 1 : 0 }}>
                                <Tooltip title="Insert a field">
                                    <IconButton size="small" edge="end" onClick={(e) => setAnchor(e.currentTarget)}>
                                        <DataObjectIcon fontSize="small" />
                                    </IconButton>
                                </Tooltip>
                            </InputAdornment>
                        )
                    }
                }}
                {...props}
            />
            <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)} slotProps={{ paper: { sx: { maxHeight: 360 } } }}>
                {placeholderGroups(fields).flatMap((group) => [
                    <ListSubheader key={`h-${group.title}`} sx={{ lineHeight: '32px' }}>{group.title}</ListSubheader>,
                    ...group.items.map((item) => (
                        <MenuItem key={item.token} dense onClick={() => insert(item.token)}>
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, width: '100%' }}>
                                <span>{item.label}</span>
                                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>{`{{${item.token}}}`}</Typography>
                            </Box>
                        </MenuItem>
                    ))
                ])}
            </Menu>
        </>
    );
}

const VALUE_HELP = {
    DATETIME: 'e.g. 2026-12-31 14:00, or {{now}} / {{today}}',
    RELATIONSHIP: 'ID of the linked record, e.g. {{current_user_id}}',
    INT: 'A whole number',
    'DECIMAL(10,2)': 'A number'
};

// The value of a condition or an assignment, as the field type expects it
function FieldValueInput({ field, fields, value, onChange, label = 'Value', allowEmpty = false }) {
    if (field?.type === 'LIST') {
        return (
            <TextField select fullWidth size="small" label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
                {allowEmpty && <MenuItem value=""><em>(empty)</em></MenuItem>}
                {(field.options || []).map((option) => (
                    <MenuItem key={option.key} value={option.key}>{option.label}</MenuItem>
                ))}
            </TextField>
        );
    }
    if (field?.type === 'BOOLEAN') {
        return (
            <TextField select fullWidth size="small" label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
                <MenuItem value="1">Yes</MenuItem>
                <MenuItem value="0">No</MenuItem>
            </TextField>
        );
    }
    return (
        <PlaceholderTextField
            fields={fields}
            label={label}
            value={value}
            onChange={onChange}
            helperText={VALUE_HELP[field?.type]}
        />
    );
}

function FieldSelect({ fields, value, onChange, label = 'Field' }) {
    const known = fields.some((field) => field.name === value);
    return (
        <TextField
            select
            fullWidth
            size="small"
            label={label}
            value={value || ''}
            onChange={(e) => onChange(e.target.value)}
            error={Boolean(value) && !known}
            helperText={value && !known ? 'This field no longer exists.' : undefined}
        >
            {!known && value && <MenuItem value={value}>{value}</MenuItem>}
            {fields.map((field) => (
                <MenuItem key={field.name} value={field.name}>{humanize(field.name)}</MenuItem>
            ))}
        </TextField>
    );
}

const RowCard = ({ children, onRemove, removeTitle }) => (
    <Box sx={{ position: 'relative', p: 1.5, pr: 5, border: '1px solid', borderColor: 'divider', borderRadius: 2, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
        {children}
        <Tooltip title={removeTitle}>
            <IconButton size="small" onClick={onRemove} sx={{ position: 'absolute', top: 6, right: 6 }}>
                <DeleteOutlineIcon fontSize="small" />
            </IconButton>
        </Tooltip>
    </Box>
);

function StartConfig({ config, meta, onChange }) {
    const conditions = config.conditions || [];
    const operators = meta.operators || [];
    const fields = meta.fields.filter((field) => field.type !== 'PASSWORD');
    const setCondition = (index, patch) => onChange({ conditions: conditions.map((item, i) => (i === index ? { ...item, ...patch } : item)) });

    return (
        <>
            <TextField select fullWidth size="small" label="Run when a record is" value={config.event || 'save'} onChange={(e) => onChange({ event: e.target.value })}>
                <MenuItem value="create">Created</MenuItem>
                <MenuItem value="update">Updated</MenuItem>
                <MenuItem value="save">Created or updated</MenuItem>
            </TextField>

            <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                    <Typography variant="subtitle2">Conditions</Typography>
                    {conditions.length > 1 && (
                        <ToggleButtonGroup size="small" exclusive value={config.match || 'all'} onChange={(e, match) => match && onChange({ match })}>
                            <ToggleButton value="all" sx={{ textTransform: 'none', py: 0.25 }}>All</ToggleButton>
                            <ToggleButton value="any" sx={{ textTransform: 'none', py: 0.25 }}>Any</ToggleButton>
                        </ToggleButtonGroup>
                    )}
                </Box>
                {conditions.length === 0 && (
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                        No conditions: the workflow runs on every save of the chosen kind.
                    </Typography>
                )}
                {conditions.length > 1 && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                        Runs when {config.match === 'any' ? 'any' : 'all'} of these hold.
                    </Typography>
                )}
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                    {conditions.map((condition, index) => {
                        const field = fields.find((item) => item.name === condition.field);
                        const operator = operators.find((item) => item.value === condition.operator);
                        return (
                            // eslint-disable-next-line react/no-array-index-key
                            <RowCard key={index} removeTitle="Remove condition" onRemove={() => onChange({ conditions: conditions.filter((_, i) => i !== index) })}>
                                <FieldSelect fields={fields} value={condition.field} onChange={(value) => setCondition(index, { field: value, value: '' })} />
                                <TextField select fullWidth size="small" label="Operator" value={condition.operator || 'equals'} onChange={(e) => setCondition(index, { operator: e.target.value })}>
                                    {operators.map((item) => <MenuItem key={item.value} value={item.value}>{item.label}</MenuItem>)}
                                </TextField>
                                {(operator?.needsValue ?? true) && (
                                    <FieldValueInput field={field} fields={fields} value={condition.value} onChange={(value) => setCondition(index, { value })} />
                                )}
                            </RowCard>
                        );
                    })}
                </Box>
                <Button
                    size="small"
                    startIcon={<AddIcon />}
                    sx={{ mt: 1, textTransform: 'none' }}
                    onClick={() => onChange({ conditions: [...conditions, { field: '', operator: 'equals', value: '' }] })}
                >
                    Add condition
                </Button>
            </Box>
        </>
    );
}

function ChangeFieldsConfig({ config, meta, onChange }) {
    const assignments = config.assignments || [];
    const settable = meta.fields.filter((field) => field.settable);
    const setAssignment = (index, patch) => onChange({ assignments: assignments.map((item, i) => (i === index ? { ...item, ...patch } : item)) });

    return (
        <Box>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Set these fields</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                {assignments.map((assignment, index) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <RowCard key={index} removeTitle="Remove field" onRemove={() => onChange({ assignments: assignments.filter((_, i) => i !== index) })}>
                        <FieldSelect fields={settable} value={assignment.field} onChange={(value) => setAssignment(index, { field: value, value: '' })} />
                        <FieldValueInput
                            field={settable.find((item) => item.name === assignment.field)}
                            fields={meta.fields}
                            label="New value"
                            allowEmpty
                            value={assignment.value}
                            onChange={(value) => setAssignment(index, { value })}
                        />
                    </RowCard>
                ))}
            </Box>
            <Button size="small" startIcon={<AddIcon />} sx={{ mt: 1, textTransform: 'none' }} onClick={() => onChange({ assignments: [...assignments, { field: '', value: '' }] })}>
                Add field
            </Button>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                An empty value clears the field. Changes made here don't start workflows again.
            </Typography>
        </Box>
    );
}

function SendEmailConfig({ config, meta, onChange }) {
    const emailFields = meta.fields.filter((field) => field.type === 'EMAIL');
    return (
        <>
            <TextField select fullWidth size="small" label="Send from" value={config.accountId || ''} onChange={(e) => onChange({ accountId: e.target.value })}
                helperText={meta.emailAccounts.length ? 'Outbound accounts are managed in Admin › Email Settings.' : 'No outbound account yet: add one in Admin › Email Settings.'}
            >
                <MenuItem value="">Default outbound account</MenuItem>
                {meta.emailAccounts.map((account) => (
                    <MenuItem key={account.id} value={account.id}>{account.name}{account.isDefault ? ' (default)' : ''}</MenuItem>
                ))}
            </TextField>
            <PlaceholderTextField
                fields={meta.fields}
                label="To"
                required
                value={config.to}
                onChange={(to) => onChange({ to })}
                helperText={emailFields.length
                    ? `Addresses separated by commas. E.g. {{${emailFields[0].name}}}`
                    : 'Addresses separated by commas, or fields such as {{assigned_user.email}}'}
            />
            <PlaceholderTextField fields={meta.fields} label="Cc" value={config.cc} onChange={(cc) => onChange({ cc })} />
            <PlaceholderTextField fields={meta.fields} label="Subject" value={config.subject} onChange={(subject) => onChange({ subject })} />
            <PlaceholderTextField fields={meta.fields} label="Message" multiline minRows={6} value={config.body} onChange={(body) => onChange({ body })} />
            <Typography variant="caption" color="text.secondary">
                Emails are sent in the background; failures are listed in Admin › Email Logs.
            </Typography>
        </>
    );
}

function ShowMessageConfig({ config, meta, onChange }) {
    return (
        <>
            <TextField select fullWidth size="small" label="Kind" value={config.severity || 'info'} onChange={(e) => onChange({ severity: e.target.value })}>
                <MenuItem value="info">Information</MenuItem>
                <MenuItem value="success">Success</MenuItem>
                <MenuItem value="warning">Warning</MenuItem>
                <MenuItem value="error">Error</MenuItem>
            </TextField>
            <TextField select fullWidth size="small" label="Show as" value={config.display || 'toast'} onChange={(e) => onChange({ display: e.target.value })}>
                <MenuItem value="toast">Notification (bottom corner)</MenuItem>
                <MenuItem value="dialog">Dialog the user closes</MenuItem>
            </TextField>
            {config.display === 'dialog' && (
                <PlaceholderTextField fields={meta.fields} label="Title" value={config.title} onChange={(title) => onChange({ title })} />
            )}
            <PlaceholderTextField fields={meta.fields} label="Message" required multiline minRows={3} value={config.message} onChange={(message) => onChange({ message })} />
            <Typography variant="caption" color="text.secondary">
                Shown to the user who saved the record, once the save completes.
            </Typography>
        </>
    );
}

const UNIT_LIMITS = { minutes: 366 * 24 * 60, hours: 366 * 24, days: 366 };

function TimerConfig({ config, onChange }) {
    const unit = config.unit || 'hours';
    return (
        <>
            <Box sx={{ display: 'flex', gap: 1 }}>
                <TextField
                    size="small"
                    type="number"
                    label="Wait"
                    value={config.amount ?? 1}
                    onChange={(e) => onChange({ amount: e.target.value === '' ? '' : Math.max(1, Math.min(UNIT_LIMITS[unit], Math.round(Number(e.target.value) || 1))) })}
                    slotProps={{ htmlInput: { min: 1, max: UNIT_LIMITS[unit] } }}
                    sx={{ width: 110 }}
                />
                <TextField
                    select
                    fullWidth
                    size="small"
                    label="Unit"
                    value={unit}
                    onChange={(e) => onChange({ unit: e.target.value, amount: Math.min(Number(config.amount) || 1, UNIT_LIMITS[e.target.value]) })}
                >
                    <MenuItem value="minutes">Minutes</MenuItem>
                    <MenuItem value="hours">Hours</MenuItem>
                    <MenuItem value="days">Days</MenuItem>
                </TextField>
            </Box>
            <FormControlLabel
                control={<Switch checked={Boolean(config.recheck)} onChange={(e) => onChange({ recheck: e.target.checked })} />}
                label="Only continue if the record still meets the start conditions"
            />
            <Typography variant="caption" color="text.secondary">
                {config.recheck
                    ? 'When the time is up, the start conditions are checked against the record as it is then ("changed to X" is read as "equals X"). If they no longer hold, the steps after the timer are skipped.'
                    : 'When the time is up, the steps after the timer run whatever the record holds then.'}
            </Typography>
            <Alert severity="info" sx={{ py: 0 }}>
                The steps after a timer run in the background from a shared queue that the server checks every few
                seconds. Their messages are sent as notifications to the user who saved the record. The workflow's
                waiting items are listed under "Waiting" at the top of the designer.
            </Alert>
        </>
    );
}

const CONFIG_FORMS = {
    timer: TimerConfig,
    start: StartConfig,
    change_fields: ChangeFieldsConfig,
    send_email: SendEmailConfig,
    show_message: ShowMessageConfig
};

export default function NodeConfigPanel({ selected, nodes, edges, meta, onChangeNode, onDeleteNode, onDeleteEdge }) {
    if (!selected) {
        return (
            <Box sx={{ p: 2 }}>
                <Typography variant="subtitle1" fontWeight={700} gutterBottom>Properties</Typography>
                <Typography variant="body2" color="text.secondary">
                    Select a step on the stage to configure it, or an arrow to remove it.
                </Typography>
                <Divider sx={{ my: 2 }} />
                <Typography variant="subtitle2" gutterBottom>How to build a workflow</Typography>
                <Typography variant="body2" color="text.secondary" component="ol" sx={{ pl: 2.5, m: 0, '& li': { mb: 0.75 } }}>
                    <li>Drag a Start Event onto the stage and set when it runs.</li>
                    <li>Drag actions onto the stage.</li>
                    <li>Drag from the dot on the right of a step to the next step to link them with an arrow.</li>
                    <li>End branches with a Stop Event, then save.</li>
                </Typography>
            </Box>
        );
    }

    if (selected.kind === 'edge') {
        const edge = edges.find((item) => item.id === selected.id);
        const from = nodes.find((node) => node.id === edge?.from);
        const to = nodes.find((node) => node.id === edge?.to);
        const name = (node) => node?.label || NODE_TYPES[node?.type]?.label || '?';
        return (
            <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <Typography variant="subtitle1" fontWeight={700}>Arrow</Typography>
                <Typography variant="body2">
                    From <strong>{name(from)}</strong> to <strong>{name(to)}</strong>: once the first step is done, the second one runs.
                </Typography>
                <Button color="error" variant="outlined" startIcon={<DeleteOutlineIcon />} onClick={() => onDeleteEdge(selected.id)} sx={{ textTransform: 'none' }}>
                    Delete arrow
                </Button>
            </Box>
        );
    }

    const node = nodes.find((item) => item.id === selected.id);
    if (!node) return null;
    const type = NODE_TYPES[node.type];
    const Form = CONFIG_FORMS[node.type];
    const Icon = type.icon;
    const linkedIn = edges.some((edge) => edge.to === node.id);
    const linkedOut = edges.some((edge) => edge.from === node.id);

    return (
        <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Box sx={{ color: type.color, display: 'flex' }}><Icon /></Box>
                <Typography variant="subtitle1" fontWeight={700} sx={{ flex: 1 }}>{type.label}</Typography>
                <Tooltip title="Delete step">
                    <IconButton size="small" color="error" onClick={() => onDeleteNode(node.id)}>
                        <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                </Tooltip>
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mt: -1 }}>{type.description}</Typography>

            {type.inputs && !linkedIn && (
                <Alert severity="warning" sx={{ py: 0 }}>No arrow points to this step, so it never runs.</Alert>
            )}
            {node.type === 'start' && !linkedOut && (
                <Alert severity="info" sx={{ py: 0 }}>Link this start event to the first action with an arrow.</Alert>
            )}

            <TextField
                fullWidth
                size="small"
                label="Name on the stage"
                placeholder={type.label}
                value={node.label || ''}
                onChange={(e) => onChangeNode(node.id, { label: e.target.value })}
            />
            {Form && <Form config={node.config || {}} meta={meta} onChange={(patch) => onChangeNode(node.id, { config: { ...node.config, ...patch } })} />}
        </Box>
    );
}

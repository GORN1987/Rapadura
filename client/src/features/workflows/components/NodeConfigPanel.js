import React, { useRef, useState } from 'react';
import {
    Alert, Box, Button, Chip, CircularProgress, Divider, FormControlLabel, IconButton, Switch, InputAdornment, ListSubheader, Menu, MenuItem, TextField, ToggleButton,
    ToggleButtonGroup, Tooltip, Typography
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DataObjectIcon from '@mui/icons-material/DataObject';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import ScienceIcon from '@mui/icons-material/Science';
import { NODE_TYPES } from '../utils/nodeTypes';
import { testAiStep } from '../api/workflowsApi';
import { fieldLabel, rich, t } from '../../../i18n';

/*
 * Settings of the step (or arrow) selected on the Workflow Designer stage.
 * meta: { fields: [{ name, type, relatedTable, options, settable }], emailAccounts, operators }
 */

const SPECIAL_PLACEHOLDERS = [
    { token: 'id', get label() { return t('Record ID'); } },
    { token: 'record_link', get label() { return t('Link to the record'); } },
    { token: 'now', get label() { return t('Current date and time'); } },
    { token: 'today', get label() { return t('Current date'); } },
    { token: 'current_user_id', get label() { return t('ID of the user who saved'); } },
    { token: 'current_user_email', get label() { return t('Email of the user who saved'); } }
];

// Placeholders offered by the "insert field" menus
const placeholderGroups = (fields) => {
    const own = fields.filter((field) => field.type !== 'PASSWORD').map((field) => ({ token: field.name, label: (field.label || field.name) }));
    const linked = fields
        .filter((field) => field.type === 'RELATIONSHIP' && field.relatedTable)
        .flatMap((field) => (field.relatedTable === 'users'
            ? [
                { token: `${field.name}.email`, label: t('{name} › Email', { name: (field.label || field.name) }) },
                { token: `${field.name}.display_name`, label: t('{name} › Display Name', { name: (field.label || field.name) }) }
            ]
            : [{ token: `${field.name}.name`, label: t('{name} › Name', { name: (field.label || field.name) }) }]));
    return [
        { title: t('Record fields'), items: own },
        ...(linked.length ? [{ title: t('Linked records'), items: linked }] : []),
        { title: t('Other'), items: SPECIAL_PLACEHOLDERS }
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
                                <Tooltip title={t('Insert a field')}>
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
    get DATETIME() { return t('e.g. 2026-12-31 14:00, or {{now}} / {{today}}'); },
    get RELATIONSHIP() { return t('ID of the linked record, e.g. {{current_user_id}}'); },
    get INT() { return t('A whole number'); },
    get 'DECIMAL(10,2)'() { return t('A number'); }
};

// The value of a condition or an assignment, as the field type expects it
function FieldValueInput({ field, fields, value, onChange, label = t('Value'), allowEmpty = false }) {
    if (field?.type === 'LIST') {
        return (
            <TextField select fullWidth size="small" label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
                {allowEmpty && <MenuItem value=""><em>{t('(empty)')}</em></MenuItem>}
                {(field.options || []).map((option) => (
                    <MenuItem key={option.key} value={option.key}>{option.label}</MenuItem>
                ))}
            </TextField>
        );
    }
    if (field?.type === 'BOOLEAN') {
        return (
            <TextField select fullWidth size="small" label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
                <MenuItem value="1">{t('Yes')}</MenuItem>
                <MenuItem value="0">{t('No')}</MenuItem>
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

function FieldSelect({ fields, value, onChange, label = t('Field') }) {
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
            helperText={value && !known ? t('This field no longer exists.') : undefined}
        >
            {!known && value && <MenuItem value={value}>{value}</MenuItem>}
            {fields.map((field) => (
                <MenuItem key={field.name} value={field.name}>{(field.label || field.name)}</MenuItem>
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
            <TextField select fullWidth size="small" label={t('Run when a record is')} value={config.event || 'save'} onChange={(e) => onChange({ event: e.target.value })}>
                <MenuItem value="create">{t('Created')}</MenuItem>
                <MenuItem value="update">{t('Updated')}</MenuItem>
                <MenuItem value="save">{t('Created or updated')}</MenuItem>
            </TextField>

            <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                    <Typography variant="subtitle2">{t('Conditions')}</Typography>
                    {conditions.length > 1 && (
                        <ToggleButtonGroup size="small" exclusive value={config.match || 'all'} onChange={(e, match) => match && onChange({ match })}>
                            <ToggleButton value="all" sx={{ textTransform: 'none', py: 0.25 }}>{t('All')}</ToggleButton>
                            <ToggleButton value="any" sx={{ textTransform: 'none', py: 0.25 }}>{t('Any')}</ToggleButton>
                        </ToggleButtonGroup>
                    )}
                </Box>
                {conditions.length === 0 && (
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                        {t('No conditions: the workflow runs on every save of the chosen kind.')}
                    </Typography>
                )}
                {conditions.length > 1 && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                        {config.match === 'any' ? t('Runs when any of these hold.') : t('Runs when all of these hold.')}
                    </Typography>
                )}
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                    {conditions.map((condition, index) => {
                        const field = fields.find((item) => item.name === condition.field);
                        const operator = operators.find((item) => item.value === condition.operator);
                        return (
                            // eslint-disable-next-line react/no-array-index-key
                            <RowCard key={index} removeTitle={t('Remove condition')} onRemove={() => onChange({ conditions: conditions.filter((_, i) => i !== index) })}>
                                <FieldSelect fields={fields} value={condition.field} onChange={(value) => setCondition(index, { field: value, value: '' })} />
                                <TextField select fullWidth size="small" label={t('Operator')} value={condition.operator || 'equals'} onChange={(e) => setCondition(index, { operator: e.target.value })}>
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
                    {t('Add condition')}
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
            <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('Set these fields')}</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                {assignments.map((assignment, index) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <RowCard key={index} removeTitle={t('Remove field')} onRemove={() => onChange({ assignments: assignments.filter((_, i) => i !== index) })}>
                        <FieldSelect fields={settable} value={assignment.field} onChange={(value) => setAssignment(index, { field: value, value: '' })} />
                        <FieldValueInput
                            field={settable.find((item) => item.name === assignment.field)}
                            fields={meta.fields}
                            label={t('New value')}
                            allowEmpty
                            value={assignment.value}
                            onChange={(value) => setAssignment(index, { value })}
                        />
                    </RowCard>
                ))}
            </Box>
            <Button size="small" startIcon={<AddIcon />} sx={{ mt: 1, textTransform: 'none' }} onClick={() => onChange({ assignments: [...assignments, { field: '', value: '' }] })}>
                {t('Add field')}
            </Button>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                {t('An empty value clears the field. Changes made here don\'t start workflows again.')}
            </Typography>
        </Box>
    );
}

function SendEmailConfig({ config, meta, onChange }) {
    const emailFields = meta.fields.filter((field) => field.type === 'EMAIL');
    return (
        <>
            <TextField select fullWidth size="small" label={t('Send from')} value={config.accountId || ''} onChange={(e) => onChange({ accountId: e.target.value })}
                helperText={meta.emailAccounts.length ? t('Outbound accounts are managed in Admin › Email Settings.') : t('No outbound account yet: add one in Admin › Email Settings.')}
            >
                <MenuItem value="">{t('Default outbound account')}</MenuItem>
                {meta.emailAccounts.map((account) => (
                    <MenuItem key={account.id} value={account.id}>{account.name}{account.isDefault ? t(' (default)') : ''}</MenuItem>
                ))}
            </TextField>
            <PlaceholderTextField
                fields={meta.fields}
                label={t('To')}
                required
                value={config.to}
                onChange={(to) => onChange({ to })}
                helperText={emailFields.length
                    ? t('Addresses separated by commas. E.g. {{{name}}}', { name: emailFields[0].name })
                    : t('Addresses separated by commas, or fields such as {{assigned_user.email}}')}
            />
            <PlaceholderTextField fields={meta.fields} label={t('Cc')} value={config.cc} onChange={(cc) => onChange({ cc })} />
            <PlaceholderTextField fields={meta.fields} label={t('Subject')} value={config.subject} onChange={(subject) => onChange({ subject })} />
            <PlaceholderTextField fields={meta.fields} label={t('Message')} multiline minRows={6} value={config.body} onChange={(body) => onChange({ body })} />
            <Typography variant="caption" color="text.secondary">
                {t('Emails are sent in the background; failures are listed in Admin › Email Logs.')}
            </Typography>
        </>
    );
}

function ShowMessageConfig({ config, meta, onChange }) {
    return (
        <>
            <TextField select fullWidth size="small" label={t('Kind')} value={config.severity || 'info'} onChange={(e) => onChange({ severity: e.target.value })}>
                <MenuItem value="info">{t('Information')}</MenuItem>
                <MenuItem value="success">{t('Success')}</MenuItem>
                <MenuItem value="warning">{t('Warning')}</MenuItem>
                <MenuItem value="error">{t('Error')}</MenuItem>
            </TextField>
            <TextField select fullWidth size="small" label={t('Show as')} value={config.display || 'toast'} onChange={(e) => onChange({ display: e.target.value })}>
                <MenuItem value="toast">{t('Notification (bottom corner)')}</MenuItem>
                <MenuItem value="dialog">{t('Dialog the user closes')}</MenuItem>
            </TextField>
            {config.display === 'dialog' && (
                <PlaceholderTextField fields={meta.fields} label={t('Title')} value={config.title} onChange={(title) => onChange({ title })} />
            )}
            <PlaceholderTextField fields={meta.fields} label={t('Message')} required multiline minRows={3} value={config.message} onChange={(message) => onChange({ message })} />
            <Typography variant="caption" color="text.secondary">
                {t('Shown to the user who saved the record, once the save completes.')}
            </Typography>
        </>
    );
}

const SOURCE_CHIPS = {
    ai: { get label() { return t('AI'); }, color: 'success' },
    default: { get label() { return t('Default'); }, color: 'warning' },
    unchanged: { get label() { return t('Unchanged'); }, color: 'default' }
};

// Runs the AI step's settings on a record and shows what would be written (nothing is saved)
function AiTestBox({ config, meta }) {
    const [recordId, setRecordId] = useState('');
    const [running, setRunning] = useState(false);
    const [result, setResult] = useState(null);
    const [error, setError] = useState('');
    const [showPrompt, setShowPrompt] = useState(false);

    const run = async () => {
        setRunning(true);
        setError('');
        setResult(null);
        try {
            setResult(await testAiStep(meta.module.tableName, recordId, config));
        } catch (err) {
            setError(err.response?.data?.message || err.message || t('The test failed.'));
        } finally {
            setRunning(false);
        }
    };

    const display = (value) => (value === undefined ? '—' : String(value));

    return (
        <Box sx={{ border: '1px dashed', borderColor: 'divider', borderRadius: 2, p: 1.5, display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Typography variant="subtitle2">{t('Test on a record')}</Typography>
            <Box sx={{ display: 'flex', gap: 1 }}>
                <TextField size="small" label={t('Record ID')} value={recordId} onChange={(e) => setRecordId(e.target.value.replace(/\D/g, ''))} sx={{ width: 120 }} />
                <Button
                    variant="outlined"
                    startIcon={running ? <CircularProgress size={16} /> : <ScienceIcon />}
                    disabled={running || !recordId}
                    onClick={run}
                    sx={{ textTransform: 'none', flex: 1 }}
                >
                    {running ? t('Asking the AI…') : t('Test')}
                </Button>
            </Box>
            <Typography variant="caption" color="text.secondary">{t('Nothing is saved. A first request can take a while if the model has to load.')}</Typography>
            {error && <Alert severity="error" sx={{ py: 0 }}>{error}</Alert>}
            {result && (
                <>
                    {(result.outcomes || []).map((outcome) => (
                        <Box key={outcome.field} sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
                            <Chip size="small" {...SOURCE_CHIPS[outcome.source]} sx={{ flexShrink: 0 }} />
                            <Box sx={{ minWidth: 0 }}>
                                <Typography variant="body2" fontWeight={600}>{fieldLabel(meta.module.tableName, outcome.field)}</Typography>
                                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{display(result.values?.[outcome.field])}</Typography>
                                {outcome.reason && <Typography variant="caption" color="text.secondary">{t('AI answer not used: {reason}', { reason: outcome.reason })}</Typography>}
                            </Box>
                        </Box>
                    ))}
                    <Button size="small" onClick={() => setShowPrompt((prev) => !prev)} sx={{ alignSelf: 'flex-start', textTransform: 'none' }}>
                        {showPrompt ? t('Hide the prompt sent') : t('Show the prompt sent')}
                    </Button>
                    {showPrompt && (
                        <Box component="pre" sx={{ m: 0, p: 1, bgcolor: 'action.hover', borderRadius: 1, fontSize: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 240, overflow: 'auto' }}>
                            {result.prompt}
                        </Box>
                    )}
                </>
            )}
        </Box>
    );
}

function AiPromptConfig({ config, meta, onChange }) {
    const outputs = config.outputs || [];
    const ai = meta.ai || { configured: false, model: '', models: [] };
    const fillable = meta.fields.filter((field) => (meta.aiOutputTypes || []).includes(field.type) && field.settable);
    const setOutput = (index, patch) => onChange({ outputs: outputs.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
    const models = ai.models.includes(config.model) || !config.model ? ai.models : [config.model, ...ai.models];

    return (
        <>
            {!ai.configured && (
                <Alert severity="warning" sx={{ py: 0 }}>
                    {t('The AI provider is not set up yet: choose the Ollama server and model in Admin › AI Search Settings.')}
                </Alert>
            )}
            <TextField select fullWidth size="small" label={t('Model')} value={config.model || ''} onChange={(e) => onChange({ model: e.target.value })}>
                <MenuItem value="">{ai.model ? t('Default model ({model})', { model: ai.model }) : t('Default model')}</MenuItem>
                {models.map((model) => <MenuItem key={model} value={model}>{model}</MenuItem>)}
            </TextField>
            <PlaceholderTextField
                fields={meta.fields}
                label={t('Prompt')}
                required
                multiline
                minRows={6}
                value={config.prompt}
                onChange={(prompt) => onChange({ prompt })}
                helperText={t('What the AI should do, with the record\'s content as placeholders, e.g. Classify this lead: {{description}}. Related records: {{assigned_user.display_name}}.')}
            />

            <Box>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>{t('Write the answer to')}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                    {t('The AI is told each field\'s type (number, date, list items…) and its answer is converted to it. When it can\'t give a valid value, the default is used; without a default the field is left as it is.')}
                </Typography>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                    {outputs.map((output, index) => {
                        const field = fillable.find((item) => item.name === output.field);
                        return (
                            // eslint-disable-next-line react/no-array-index-key
                            <RowCard key={index} removeTitle={t('Remove field')} onRemove={() => onChange({ outputs: outputs.filter((_, i) => i !== index) })}>
                                <FieldSelect fields={fillable} value={output.field} onChange={(value) => setOutput(index, { field: value, default: '' })} />
                                <TextField
                                    fullWidth
                                    size="small"
                                    label={t('What to put here (optional)')}
                                    placeholder={t('e.g. A one-sentence summary')}
                                    value={output.instructions || ''}
                                    onChange={(e) => setOutput(index, { instructions: e.target.value })}
                                />
                                <FieldValueInput
                                    field={field}
                                    fields={meta.fields}
                                    label={t('Default if the AI can\'t answer')}
                                    allowEmpty
                                    value={output.default}
                                    onChange={(value) => setOutput(index, { default: value })}
                                />
                            </RowCard>
                        );
                    })}
                </Box>
                <Button size="small" startIcon={<AddIcon />} sx={{ mt: 1, textTransform: 'none' }} onClick={() => onChange({ outputs: [...outputs, { field: '', instructions: '', default: '' }] })}>
                    {t('Add field')}
                </Button>
            </Box>

            <AiTestBox config={config} meta={meta} />

            <Alert severity="info" sx={{ py: 0 }}>
                {t('The AI request runs as a job of the shared queue, so saving the record doesn\'t wait for it. The steps after this one run once the answer is written. If the AI can\'t be reached, the job is tried 3 times, then the defaults are written.')}
            </Alert>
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
                    label={t('Wait')}
                    value={config.amount ?? 1}
                    onChange={(e) => onChange({ amount: e.target.value === '' ? '' : Math.max(1, Math.min(UNIT_LIMITS[unit], Math.round(Number(e.target.value) || 1))) })}
                    slotProps={{ htmlInput: { min: 1, max: UNIT_LIMITS[unit] } }}
                    sx={{ width: 110 }}
                />
                <TextField
                    select
                    fullWidth
                    size="small"
                    label={t('Unit')}
                    value={unit}
                    onChange={(e) => onChange({ unit: e.target.value, amount: Math.min(Number(config.amount) || 1, UNIT_LIMITS[e.target.value]) })}
                >
                    <MenuItem value="minutes">{t('Minutes')}</MenuItem>
                    <MenuItem value="hours">{t('Hours')}</MenuItem>
                    <MenuItem value="days">{t('Days')}</MenuItem>
                </TextField>
            </Box>
            <FormControlLabel
                control={<Switch checked={Boolean(config.recheck)} onChange={(e) => onChange({ recheck: e.target.checked })} />}
                label={t('Only continue if the record still meets the start conditions')}
            />
            <Typography variant="caption" color="text.secondary">
                {config.recheck
                    ? t('When the time is up, the start conditions are checked against the record as it is then ("changed to X" is read as "equals X"). If they no longer hold, the steps after the timer are skipped.')
                    : t('When the time is up, the steps after the timer run whatever the record holds then.')}
            </Typography>
            <Alert severity="info" sx={{ py: 0 }}>
                {t('The steps after a timer run in the background from a shared queue that the server checks every few seconds. Their messages are sent as notifications to the user who saved the record. The workflow\'s waiting items are listed under "Waiting" at the top of the designer.')}
            </Alert>
        </>
    );
}

const CONFIG_FORMS = {
    ai_prompt: AiPromptConfig,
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
                <Typography variant="subtitle1" fontWeight={700} gutterBottom>{t('Properties')}</Typography>
                <Typography variant="body2" color="text.secondary">
                    {t('Select a step on the stage to configure it, or an arrow to remove it.')}
                </Typography>
                <Divider sx={{ my: 2 }} />
                <Typography variant="subtitle2" gutterBottom>{t('How to build a workflow')}</Typography>
                <Typography variant="body2" color="text.secondary" component="ol" sx={{ pl: 2.5, m: 0, '& li': { mb: 0.75 } }}>
                    <li>{t('Drag a Start Event onto the stage and set when it runs.')}</li>
                    <li>{t('Drag actions onto the stage.')}</li>
                    <li>{t('Drag from the dot on the right of a step to the next step to link them with an arrow.')}</li>
                    <li>{t('End branches with a Stop Event, then save.')}</li>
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
                <Typography variant="subtitle1" fontWeight={700}>{t('Arrow')}</Typography>
                <Typography variant="body2">
                    {rich('From {from} to {to}: once the first step is done, the second one runs.', { from: <strong>{name(from)}</strong>, to: <strong>{name(to)}</strong> })}
                </Typography>
                <Button color="error" variant="outlined" startIcon={<DeleteOutlineIcon />} onClick={() => onDeleteEdge(selected.id)} sx={{ textTransform: 'none' }}>
                    {t('Delete arrow')}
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
                <Tooltip title={t('Delete step')}>
                    <IconButton size="small" color="error" onClick={() => onDeleteNode(node.id)}>
                        <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                </Tooltip>
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mt: -1 }}>{type.description}</Typography>

            {type.inputs && !linkedIn && (
                <Alert severity="warning" sx={{ py: 0 }}>{t('No arrow points to this step, so it never runs.')}</Alert>
            )}
            {node.type === 'start' && !linkedOut && (
                <Alert severity="info" sx={{ py: 0 }}>{t('Link this start event to the first action with an arrow.')}</Alert>
            )}

            <TextField
                fullWidth
                size="small"
                label={t('Name on the stage')}
                placeholder={type.label}
                value={node.label || ''}
                onChange={(e) => onChangeNode(node.id, { label: e.target.value })}
            />
            {Form && <Form config={node.config || {}} meta={meta} onChange={(patch) => onChangeNode(node.id, { config: { ...node.config, ...patch } })} />}
        </Box>
    );
}

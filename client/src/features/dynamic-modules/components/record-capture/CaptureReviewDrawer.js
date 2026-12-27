import React, { useEffect, useMemo, useState } from 'react';
import {
    Alert, Box, Button, Checkbox, Chip, CircularProgress, Drawer, FormControlLabel, IconButton, Link, MenuItem, Paper, Stack,
    TextField, Typography
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import FieldInput from '../record-form/FieldInput';
import FieldDisplayValue from '../record-form/FieldDisplayValue';
import { uploadFieldFile } from '../../api/moduleRecordsApi';
import { resolveCaptureText } from '../../api/moduleCaptureApi';
import { isPdfFile } from '../../utils/captureFile';
import { buildRow, hasOwnValue, isSameValue, toFormValue } from '../../utils/captureRows';
import { getFieldLabel, isBooleanField, isDateField, isEmptyValue } from '../../utils/fieldTypes';
import { validateField } from '../../utils/fieldValidation';
import { t } from '../../../../i18n';

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

const SectionTitle = ({ children }) => (
    <Typography variant="subtitle2" sx={{ mt: 3, mb: 1 }}>{children}</Typography>
);

// The document being read, to compare with the suggestions
const FilePreview = ({ file }) => {
    const [url, setUrl] = useState('');
    useEffect(() => {
        const objectUrl = URL.createObjectURL(file);
        setUrl(objectUrl);
        return () => URL.revokeObjectURL(objectUrl);
    }, [file]);

    if (!url) return null;
    return (
        <Link href={url} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ display: 'block', wordBreak: 'break-all' }}>
            {!isPdfFile(file) && (
                <Box component="img" src={url} alt="" sx={{ display: 'block', maxWidth: '100%', maxHeight: 180, borderRadius: 1, border: 1, borderColor: 'divider', mb: 0.5 }} />
            )}
            {t('Open {name}', { name: file.name })}
        </Link>
    );
};

// One field: the value to insert (editable), what the record has now and what the document says
const SuggestionRow = ({ tableName, row, current, isExisting, error, onChange }) => {
    const { col, value } = row;
    const label = getFieldLabel(col);
    const replaces = hasOwnValue(col, current, isExisting) && !isSameValue(col, value, current);
    // A value typed or picked by the user is meant to be used
    const setValue = (next) => onChange({ value: next ?? '', include: !isEmptyValue(next) });

    return (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 1.5, borderRadius: '8px', borderColor: error ? 'error.main' : row.include ? 'primary.main' : 'divider' }}>
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
                <Checkbox
                    checked={row.include}
                    disabled={isEmptyValue(value)}
                    onChange={(e) => onChange({ include: e.target.checked })}
                    slotProps={{ input: { 'aria-label': t('Use the value for {label}', { label }) } }}
                    sx={{ p: 0.5 }}
                />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                    {isDateField(col) ? (
                        <TextField
                            fullWidth
                            size="small"
                            type="datetime-local"
                            label={label}
                            value={value}
                            onChange={(e) => setValue(e.target.value)}
                            error={Boolean(error)}
                            helperText={error}
                            slotProps={{ inputLabel: { shrink: true } }}
                        />
                    ) : (
                        <FieldInput tableName={tableName} col={col} value={value} error={error} onChange={setValue} onBlur={() => {}} />
                    )}

                    {row.issue && isEmptyValue(value) && (
                        <Typography variant="caption" component="div" sx={{ mt: 0.5, color: 'warning.main', overflowWrap: 'anywhere' }}>
                            {t('The document says "{text}".', { text: row.text })} {row.issue}
                        </Typography>
                    )}
                    {row.candidates.length > 0 && (
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                            {row.candidates.map((candidate) => (
                                <Chip
                                    key={candidate.id}
                                    size="small"
                                    label={candidate.label || t('Record #{id}', { id: candidate.id })}
                                    color={String(candidate.id) === String(value) ? 'primary' : 'default'}
                                    onClick={() => setValue(candidate.id)}
                                />
                            ))}
                        </Box>
                    )}
                    {replaces && !isEmptyValue(value) && (
                        <Box sx={{ mt: 0.5, color: 'text.secondary', overflowWrap: 'anywhere' }}>
                            <Typography variant="caption" component="div">{t('Replaces the current value:')}</Typography>
                            <Typography variant="body2" component="div"><FieldDisplayValue col={col} value={current} /></Typography>
                        </Box>
                    )}
                </Box>
            </Box>
        </Paper>
    );
};

// A detail of the document that matches no field for sure: the user says which field it goes to
const OtherRow = ({ item, targets, busy, onAssign }) => {
    const suggested = targets.find((col) => item.field && same(col.name, item.field));
    return (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 1.5, borderRadius: '8px' }}>
            {item.label && <Typography variant="caption" color="text.secondary">{item.label}</Typography>}
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere', mb: 1 }}>{item.value}</Typography>
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
                {suggested && !item.assigned && (
                    <Button size="small" variant="outlined" disabled={busy} onClick={() => onAssign(suggested)}>
                        {t('Use for {label}', { label: getFieldLabel(suggested) })}
                    </Button>
                )}
                <TextField
                    select
                    size="small"
                    label={t('Put it in')}
                    value={item.assigned || ''}
                    disabled={busy}
                    onChange={(e) => onAssign(targets.find((col) => col.name === e.target.value))}
                    sx={{ minWidth: 180, flex: 1 }}
                >
                    {targets.map((col) => <MenuItem key={col.name} value={col.name}>{getFieldLabel(col)}</MenuItem>)}
                </TextField>
            </Stack>
        </Paper>
    );
};

/**
 * Shows what the AI found in a document: a value for each field it could match, and the other details
 * of the document, which can be put in a field. Nothing changes in the form until the user inserts
 * the selected values. `result` and `error` are null while the document is being read.
 */
export default function CaptureReviewDrawer({
    tableName, fields, formData, isExisting, fileField, file, result, error, onRetry, onApply, onClose
}) {
    const [rows, setRows] = useState([]);
    const [other, setOther] = useState([]);
    const [errors, setErrors] = useState({});
    const [keepFile, setKeepFile] = useState(false);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState('');

    const editable = useMemo(() => fields.filter((col) => !col.isReadOnly && !col.hidden), [fields]);
    const findField = (name) => editable.find((col) => same(col.name, name));
    const fileCol = fileField ? findField(fileField) : null;

    // The form can't change behind the drawer, so its values are only read when the result arrives
    useEffect(() => {
        setErrors({});
        setProblem('');
        setRows((result?.suggestions || []).flatMap((suggestion) => {
            const col = findField(suggestion.field);
            return col ? [buildRow(col, suggestion, formData[col.name], isExisting)] : [];
        }));
        setOther(result?.other || []);
        setKeepFile(Boolean(fileCol) && isEmptyValue(formData[fileCol.name]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [result]);

    // Fields the module's settings let documents fill
    const targets = useMemo(() => {
        const names = [...(result?.suggestions || []).map((suggestion) => suggestion.field), ...(result?.missing || [])];
        return editable.filter((col) => names.some((name) => same(name, col.name)));
    }, [result, editable]);
    const missing = targets.filter((col) => !rows.some((row) => row.col.name === col.name));

    const updateRow = (name, changes) => {
        setRows((prev) => prev.map((row) => (row.col.name === name ? { ...row, ...changes } : row)));
        setErrors((prev) => ({ ...prev, [name]: '' }));
    };

    const assign = async (index, col) => {
        if (!col) return;
        setBusy(true);
        setProblem('');
        try {
            const suggestion = await resolveCaptureText(tableName, col.name, other[index].value);
            const built = buildRow(col, suggestion, formData[col.name], isExisting);
            // Chosen by the user, so it is used even over a current value
            const row = { ...built, include: !isEmptyValue(built.value) };
            setRows((prev) => (prev.some((item) => item.col.name === col.name)
                ? prev.map((item) => (item.col.name === col.name ? row : item))
                : [...prev, row]));
            setErrors((prev) => ({ ...prev, [col.name]: '' }));
            // A field holds one detail: the one it had before is free again
            setOther((prev) => prev.map((item, i) => {
                if (i === index) return { ...item, assigned: col.name };
                return item.assigned === col.name ? { ...item, assigned: '' } : item;
            }));
        } catch (err) {
            console.error('Failed to use the detail:', err);
            setProblem(err.response?.data?.message || t('The value could not be used.'));
        } finally {
            setBusy(false);
        }
    };

    const selected = rows.filter((row) => row.include && !isEmptyValue(row.value));
    const attaches = Boolean(fileCol) && keepFile;
    const count = selected.length + (attaches ? 1 : 0);

    const handleApply = async () => {
        const found = Object.fromEntries(selected
            .map(({ col, value }) => [col.name, validateField(col, value, { isExisting })])
            .filter(([, message]) => message));
        setErrors(found);
        if (Object.keys(found).length) return;

        setBusy(true);
        setProblem('');
        try {
            const entries = selected.map(({ col, value }) => ({
                col,
                value: isBooleanField(col) ? Number(Boolean(Number(value))) : toFormValue(col, value)
            }));
            if (attaches) entries.push({ col: fileCol, value: await uploadFieldFile(tableName, file) });
            onApply(entries);
        } catch (err) {
            console.error('Failed to attach the document:', err);
            setProblem(err.response?.data?.message || t('Failed to upload the file.'));
            setBusy(false);
        }
    };

    const reading = !result && !error;

    return (
        <Drawer
            anchor="right"
            open
            // A click outside must not throw away the reviewed values
            onClose={(e, reason) => { if (reason !== 'backdropClick' && !busy) onClose(); }}
            slotProps={{ paper: { sx: { width: { xs: '100%', sm: 520 }, display: 'flex', flexDirection: 'column' } } }}
        >
            <Box sx={{ p: 2, display: 'flex', alignItems: 'center', gap: 1, borderBottom: 1, borderColor: 'divider' }}>
                <Typography variant="h6" component="h2" sx={{ flex: 1 }}>{t('Values from the document')}</Typography>
                <IconButton onClick={onClose} disabled={busy} aria-label={t('Close')}><CloseIcon /></IconButton>
            </Box>

            <Box sx={{ p: 2, flex: 1, overflowY: 'auto' }}>
                <FilePreview file={file} />

                {reading && (
                    <Stack spacing={2} role="status" sx={{ alignItems: 'center', py: 6, textAlign: 'center' }}>
                        <CircularProgress />
                        <Typography>{t('Reading the document…')}</Typography>
                        <Typography variant="body2" color="text.secondary">{t('It can take a few minutes, depending on the AI server.')}</Typography>
                    </Stack>
                )}

                {error && (
                    <Alert severity="error" sx={{ mt: 2 }} action={<Button color="inherit" size="small" onClick={onRetry}>{t('Try again')}</Button>}>
                        {error}
                    </Alert>
                )}

                {result && (
                    <>
                        {rows.length === 0 ? (
                            <Alert severity="info" sx={{ mt: 2 }}>{t('No field of this module could be matched with the document.')}</Alert>
                        ) : (
                            <>
                                <SectionTitle>{t('Fields found')}</SectionTitle>
                                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                                    {t('Check the values and correct them if needed. Only the selected ones are inserted.')}
                                </Typography>
                                {rows.map((row) => (
                                    <SuggestionRow
                                        key={row.col.name}
                                        tableName={tableName}
                                        row={row}
                                        current={formData[row.col.name]}
                                        isExisting={isExisting}
                                        error={errors[row.col.name]}
                                        onChange={(changes) => updateRow(row.col.name, changes)}
                                    />
                                ))}
                            </>
                        )}

                        {other.length > 0 && targets.length > 0 && (
                            <>
                                <SectionTitle>{t('Other details in the document')}</SectionTitle>
                                {other.map((item, index) => (
                                    <OtherRow
                                        key={`${item.label}-${item.value}`}
                                        item={item}
                                        targets={targets}
                                        busy={busy}
                                        onAssign={(col) => assign(index, col)}
                                    />
                                ))}
                            </>
                        )}

                        {missing.length > 0 && (
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                                {t('Nothing found for: {fields}', { fields: missing.map(getFieldLabel).join(', ') })}
                            </Typography>
                        )}

                        {fileCol && (
                            <FormControlLabel
                                sx={{ mt: 2 }}
                                control={<Checkbox checked={keepFile} onChange={(e) => setKeepFile(e.target.checked)} />}
                                label={isEmptyValue(formData[fileCol.name])
                                    ? t('Keep the document in {label}', { label: getFieldLabel(fileCol) })
                                    : t('Replace the file in {label} with this document', { label: getFieldLabel(fileCol) })}
                            />
                        )}
                    </>
                )}
                {problem && <Alert severity="error" sx={{ mt: 2 }}>{problem}</Alert>}
            </Box>

            <Box sx={{ p: 2, display: 'flex', justifyContent: 'flex-end', gap: 1, borderTop: 1, borderColor: 'divider' }}>
                <Button onClick={onClose} color="inherit" disabled={busy}>{t('Cancel')}</Button>
                {result && (
                    <Button variant="contained" onClick={handleApply} disabled={busy || count === 0}>
                        {t('Insert selected ({count})', { count })}
                    </Button>
                )}
            </Box>
        </Drawer>
    );
}

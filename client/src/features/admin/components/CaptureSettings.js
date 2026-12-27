import React from 'react';
import {
    Box, Checkbox, Collapse, Divider, FormControlLabel, MenuItem, Switch, Table, TableBody, TableCell, TableContainer,
    TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { getFieldTypeLabel } from './FieldSettingsDialog';
import { t } from '../../../i18n';

export const EMPTY_CAPTURE = { enabled: false, fileField: '', excluded: [], hints: {} };

const MAX_HINT_LENGTH = 300;
// Same rules as the server's moduleCaptureService
const UNSUPPORTED_TYPES = ['PASSWORD', 'FILE', 'TEAMS'];

const canCapture = (tableName, field) => (
    Boolean(field.name) && !field.isReadOnly && !UNSUPPORTED_TYPES.includes(field.type)
    && !(tableName === 'users' && field.name === 'is_admin')
);

/**
 * Module Builder settings of "fill from a picture or PDF": whether the module offers it, which
 * fields it may fill, where each one is found in the document, and the field that keeps the file.
 */
export default function CaptureSettings({ value, onChange, fields, tableName, disabled }) {
    const capturable = fields.filter((field) => canCapture(tableName, field));
    const fileFields = fields.filter((field) => field.type === 'FILE' && field.name && !field.isReadOnly);
    const update = (changes) => onChange({ ...value, ...changes });

    const toggleField = (name) => update({
        excluded: value.excluded.includes(name) ? value.excluded.filter((item) => item !== name) : [...value.excluded, name]
    });

    return (
        <Box>
            <Divider sx={{ mb: 2 }} />
            <Typography variant="subtitle1" fontWeight="600">{t('Fill from a picture or PDF')}</Typography>
            <FormControlLabel
                control={<Switch checked={value.enabled} onChange={(e) => update({ enabled: e.target.checked })} disabled={disabled} />}
                label={t('Let users fill records of this module from a document')}
            />
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 2 }}>
                {t('Users upload a PDF or picture, or take a picture, and the AI suggests a value for each field. They review the suggestions before anything is saved.')}
            </Typography>

            <Collapse in={value.enabled} unmountOnExit>
                <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '8px', mb: 2 }}>
                    <Table size="small">
                        <TableHead>
                            <TableRow>
                                <TableCell sx={{ fontWeight: 700, bgcolor: 'surface.subtle' }}>{t('Field to fill')}</TableCell>
                                <TableCell sx={{ fontWeight: 700, bgcolor: 'surface.subtle', width: '60%' }}>{t('Where to find it in the document (optional)')}</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {capturable.map((field) => {
                                const included = !value.excluded.includes(field.name);
                                const label = field.label || field.name;
                                return (
                                    <TableRow key={field.id}>
                                        <TableCell>
                                            <FormControlLabel
                                                control={<Checkbox size="small" checked={included} onChange={() => toggleField(field.name)} disabled={disabled} />}
                                                label={(
                                                    <>
                                                        <Typography variant="body2">{label}</Typography>
                                                        <Typography variant="caption" color="text.secondary">{getFieldTypeLabel(field.type)}</Typography>
                                                    </>
                                                )}
                                            />
                                        </TableCell>
                                        <TableCell>
                                            <TextField
                                                fullWidth
                                                size="small"
                                                placeholder={t('e.g., the total with taxes, at the bottom right')}
                                                value={value.hints[field.name] || ''}
                                                onChange={(e) => update({ hints: { ...value.hints, [field.name]: e.target.value } })}
                                                disabled={disabled || !included}
                                                slotProps={{ htmlInput: { maxLength: MAX_HINT_LENGTH, 'aria-label': t('Where to find {label}', { label }) } }}
                                            />
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                        </TableBody>
                    </Table>
                </TableContainer>

                <TextField
                    select
                    size="small"
                    label={t('Keep the document in')}
                    value={fileFields.some((field) => field.name === value.fileField) ? value.fileField : ''}
                    onChange={(e) => update({ fileField: e.target.value })}
                    disabled={disabled || !fileFields.length}
                    helperText={fileFields.length
                        ? t('The File field where the picture or PDF is attached to the record.')
                        : t('Add a File field to the module to keep the picture or PDF with the record.')}
                    slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
                    sx={{ width: '100%', maxWidth: 420 }}
                >
                    <MenuItem value=""><em>{t('Don\'t keep it')}</em></MenuItem>
                    {fileFields.map((field) => <MenuItem key={field.id} value={field.name}>{field.label || field.name}</MenuItem>)}
                </TextField>
            </Collapse>
        </Box>
    );
}

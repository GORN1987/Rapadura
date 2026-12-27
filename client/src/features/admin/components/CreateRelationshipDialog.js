import React, { useState, useEffect } from 'react';
import {
    Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControl,
    FormControlLabel, FormLabel, InputLabel, MenuItem, Radio, RadioGroup, Select, TextField, Typography
} from '@mui/material';
import { createRelationship } from '../api/relationshipsApi';
import { t } from '../../../i18n';

const RELATIONSHIP_TYPES = [
    { value: 'one_to_many', get label() { return t('One to Many'); }, get hint() { return t('One record is linked to many records of the other module.'); } },
    { value: 'one_to_one', get label() { return t('One to One'); }, get hint() { return t('Each record is linked to at most one record of the other module.'); } },
    { value: 'many_to_many', get label() { return t('Many to Many'); }, get hint() { return t('Records on both sides can be linked to many records (stored in a join table).'); } }
];

// Direction for link-field relationships: which module is the "one" (referenced) side
const getDirectionOptions = (type, current, other) => (
    type === 'one_to_one'
        ? [
            { value: 'current', label: t('Each {current} has one {other}', { current, other }), hint: t('Link field is stored on {other}', { other }) },
            { value: 'other', label: t('Each {current} belongs to one {other}', { current, other }), hint: t('Link field is stored on {current}', { current }) }
        ]
        : [
            { value: 'current', label: t('One {current} has many {other}', { current, other }), hint: t('Link field is stored on {other}', { other }) },
            { value: 'other', label: t('One {other} has many {current}', { other, current }), hint: t('Link field is stored on {current}', { current }) }
        ]
);

const toIdentifier = (value) => value.toLowerCase().replace(/[^a-z0-9_]/g, '_');

export default function CreateRelationshipDialog({ open, currentModule, modulesList, onClose, onCreated }) {
    const [type, setType] = useState('one_to_many');
    const [otherTable, setOtherTable] = useState('');
    const [direction, setDirection] = useState('current');
    const [fieldName, setFieldName] = useState('');
    const [fieldEdited, setFieldEdited] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const currentTable = currentModule.table_name;
    const isLinkFieldType = type !== 'many_to_many';
    const primaryTable = direction === 'current' || !isLinkFieldType ? currentTable : otherTable;
    const relatedTable = direction === 'current' || !isLinkFieldType ? otherTable : currentTable;

    const displayNameOf = (table) => modulesList.find((mod) => mod.table_name === table)?.display_name || table;
    const otherDisplayName = otherTable ? displayNameOf(otherTable) : t('the other module');

    // Reset every time the dialog opens
    useEffect(() => {
        if (!open) return;
        setType('one_to_many');
        setOtherTable('');
        setDirection('current');
        setFieldName('');
        setFieldEdited(false);
        setError('');
    }, [open]);

    // Suggest "<one side>_id" until the user types their own name
    useEffect(() => {
        if (!fieldEdited && primaryTable && otherTable) setFieldName(`${primaryTable}_id`);
    }, [primaryTable, otherTable, fieldEdited]);

    const canSubmit = Boolean(otherTable) && (!isLinkFieldType || /^[a-z0-9_]+$/i.test(fieldName)) && !saving;

    const handleSubmit = async () => {
        setSaving(true);
        setError('');
        try {
            await createRelationship({
                type,
                primaryTable,
                relatedTable,
                fieldName: isLinkFieldType ? fieldName : undefined
            });
            onCreated();
        } catch (err) {
            setError(err.response?.data?.message || t('Failed to create relationship.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('New Relationship for {display_name}', { display_name: currentModule.display_name })}</DialogTitle>
            <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {error && <Alert severity="error">{error}</Alert>}

                <FormControl>
                    <FormLabel sx={{ fontWeight: 600, mb: 0.5 }}>{t('Relationship type')}</FormLabel>
                    <RadioGroup value={type} onChange={(e) => setType(e.target.value)}>
                        {RELATIONSHIP_TYPES.map((option) => (
                            <FormControlLabel
                                key={option.value}
                                value={option.value}
                                control={<Radio size="small" />}
                                label={
                                    <Box>
                                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{option.label}</Typography>
                                        <Typography variant="caption" color="text.secondary">{option.hint}</Typography>
                                    </Box>
                                }
                                sx={{ alignItems: 'flex-start', mb: 1, '& .MuiRadio-root': { pt: 0.25 } }}
                            />
                        ))}
                    </RadioGroup>
                </FormControl>

                <FormControl fullWidth size="small">
                    <InputLabel>{t('Related module')}</InputLabel>
                    <Select value={otherTable} label={t('Related module')} onChange={(e) => setOtherTable(e.target.value)}>
                        {modulesList.map((mod) => (
                            <MenuItem key={mod.table_name} value={mod.table_name}>
                                {mod.display_name}{mod.table_name === currentTable ? t(' (this module)') : ''}
                            </MenuItem>
                        ))}
                    </Select>
                </FormControl>

                {isLinkFieldType && (
                    <>
                        <FormControl>
                            <FormLabel sx={{ fontWeight: 600, mb: 0.5 }}>{t('Direction')}</FormLabel>
                            <RadioGroup value={direction} onChange={(e) => setDirection(e.target.value)}>
                                {getDirectionOptions(type, currentModule.display_name, otherDisplayName).map((option) => (
                                    <FormControlLabel
                                        key={option.value}
                                        value={option.value}
                                        control={<Radio size="small" />}
                                        label={
                                            <Box>
                                                <Typography variant="body2" sx={{ fontWeight: 600 }}>{option.label}</Typography>
                                                <Typography variant="caption" color="text.secondary">{option.hint}</Typography>
                                            </Box>
                                        }
                                        sx={{ alignItems: 'flex-start', mb: 1, '& .MuiRadio-root': { pt: 0.25 } }}
                                    />
                                ))}
                            </RadioGroup>
                        </FormControl>

                        <TextField
                            size="small"
                            label={t('Link field name')}
                            value={fieldName}
                            onChange={(e) => { setFieldName(toIdentifier(e.target.value)); setFieldEdited(true); }}
                            disabled={!otherTable}
                            helperText={otherTable
                                ? t('New field added to {relatedTable}, pointing at {primaryTable}.', { relatedTable: displayNameOf(relatedTable), primaryTable: displayNameOf(primaryTable) })
                                : t('Choose the related module first.')}
                            slotProps={{ htmlInput: { style: { fontFamily: 'monospace' } } }}
                        />
                    </>
                )}

                {!isLinkFieldType && otherTable && (
                    <Typography variant="body2" color="text.secondary">
                        {t('A join table will be created to store links between {display_name} and {otherDisplayName}. A subpanel will be available on both modules.', { display_name: currentModule.display_name, otherDisplayName })}
                    </Typography>
                )}
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 2 }}>
                <Button onClick={onClose} color="inherit" disabled={saving} sx={{ textTransform: 'none' }}>{t('Cancel')}</Button>
                <Button
                    variant="contained"
                    onClick={handleSubmit}
                    disabled={!canSubmit}
                    sx={{ bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' }, textTransform: 'none', fontWeight: 600 }}
                >
                    {saving ? t('Creating…') : t('Create Relationship')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

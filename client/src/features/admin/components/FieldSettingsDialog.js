import React, { useEffect, useState } from 'react';
import {
    Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
    Divider, FormControlLabel, FormHelperText, MenuItem, TextField, Typography
} from '@mui/material';
import { Add as AddIcon, Delete as DeleteIcon, Edit as EditIcon } from '@mui/icons-material';
import ValueListEditorDialog from './ValueListEditorDialog';
import { fetchValueLists } from '../api/valueListsApi';
import { rich, t } from '../../../i18n';

export const FIELD_TYPES = [
    { value: 'VARCHAR(255)', get label() { return t('Text (String)'); } },
    { value: 'TEXT', get label() { return t('Long Text'); } },
    { value: 'INT', get label() { return t('Integer Number'); } },
    { value: 'DECIMAL(10,2)', get label() { return t('Decimal Number'); } },
    { value: 'BOOLEAN', get label() { return t('Boolean (True/False)'); } },
    { value: 'DATETIME', get label() { return t('Date & Time'); } },
    { value: 'EMAIL', get label() { return t('Email Address (Multi)'); } },
    { value: 'URL', get label() { return t('Web URL Address'); } },
    { value: 'PASSWORD', get label() { return t('Secure Password Hash'); } },
    { value: 'FILE', get label() { return t('File (Upload)'); } },
    { value: 'LIST', get label() { return t('List (Pick from a value list)'); } },
    { value: 'RELATIONSHIP', get label() { return t('Relationship (One to Many)'); } }
];

export const getFieldTypeLabel = (type) => FIELD_TYPES.find((opt) => opt.value === type)?.label || type;

// Column names managed by the system (record id, out-of-the-box dates, teams)
const RESERVED_NAMES = ['id', 'teams', 'date_entered', 'date_modified', 'created_at', 'updated_at'];

const toColumnName = (value) => value.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '');

/**
 * Every setting of one module field, edited on a copy: "Apply" hands the changed field back,
 * "Cancel" discards it. `field.isNew` marks fields that are not saved yet (their column name can change);
 * `canDelete` shows the delete button (fields already in the list).
 */
export default function FieldSettingsDialog({ open, field, otherFieldNames = [], modules = [], canDelete = false, onApply, onDelete, onClose }) {
    const [draft, setDraft] = useState(field);
    const [nameTouched, setNameTouched] = useState(false);
    const [error, setError] = useState('');
    const [valueLists, setValueLists] = useState(null);
    // List open in the list editor: { id } (id null = new list)
    const [editingList, setEditingList] = useState(null);

    useEffect(() => {
        if (open) {
            setDraft(field);
            setNameTouched(Boolean(field?.name));
            setError('');
        }
    }, [open, field]);

    const needsLists = open && draft?.type === 'LIST';
    const loadValueLists = () => fetchValueLists()
        .then(setValueLists)
        .catch((err) => {
            console.error('Failed loading value lists:', err);
            setValueLists([]);
        });

    // The lists are loaded the first time the List type is shown
    useEffect(() => {
        if (needsLists && valueLists === null) loadValueLists();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [needsLists, valueLists]);

    if (!draft) return null;

    const isLocked = Boolean(draft.isSystemLocked);
    const canRename = draft.isNew && !isLocked;
    const isRelationship = draft.type === 'RELATIONSHIP';
    const isPassword = draft.type === 'PASSWORD';
    const isList = draft.type === 'LIST';

    const update = (changes) => setDraft((prev) => ({ ...prev, ...changes }));

    const handleLabelChange = (label) => {
        // New fields derive their column name from the label until it is typed by hand
        update(canRename && !nameTouched ? { label, name: toColumnName(label) } : { label });
    };

    const handleTypeChange = (type) => {
        // Password values are never audited
        update(type === 'PASSWORD' ? { type, isAudited: false } : { type });
    };

    const handleFlag = (flag, checked) => {
        if (flag === 'isRequired' && checked) return update({ isRequired: true, isReadOnly: false });
        if (flag === 'isReadOnly' && checked) return update({ isReadOnly: true, isRequired: false });
        return update({ [flag]: checked });
    };

    const handleApply = () => {
        const name = draft.name.trim();
        if (!draft.label.trim()) return setError(t('Enter a display label.'));
        if (!name) return setError(t('Enter a column name.'));
        if (canRename && RESERVED_NAMES.includes(name)) return setError(t('"{name}" is reserved by the system. Choose another column name.', { name }));
        if (otherFieldNames.includes(name)) return setError(t('Another field already uses the column name "{name}".', { name }));
        if (isRelationship && !draft.relatedTable) return setError(t('Choose the module this relationship points to.'));
        if (isList && !draft.listId) return setError(t('Choose the value list this field picks from, or create one.'));
        onApply({ ...draft, label: draft.label.trim(), name });
        return undefined;
    };

    return (
        <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>
                {draft.isNew && !draft.label ? t('New Field') : t('Field settings: {label}', { label: draft.label || draft.name })}
            </DialogTitle>
            <DialogContent dividers>
                {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                {isLocked && (
                    <Alert severity="info" sx={{ mb: 2 }}>
                        {rich('Every module needs its {field} field, so only its read-only and audit options can change.', { field: <b>{t('Name')}</b> })}
                    </Alert>
                )}

                <Box sx={{ display: 'grid', gap: 2 }}>
                    <TextField
                        label={t('Display Label')}
                        required
                        autoFocus={!isLocked}
                        fullWidth
                        placeholder={t('e.g., Account Number')}
                        value={draft.label}
                        onChange={(e) => handleLabelChange(e.target.value)}
                        disabled={isLocked}
                    />
                    <TextField
                        label={t('Database Column Name')}
                        required
                        fullWidth
                        value={draft.name}
                        onChange={(e) => {
                            setNameTouched(true);
                            update({ name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') });
                        }}
                        disabled={!canRename}
                        helperText={canRename
                            ? t('Lowercase letters, numbers and underscores. It cannot be changed after the module is saved.')
                            : t('Saved fields keep their column name.')}
                        InputProps={{ sx: { fontFamily: 'monospace' } }}
                    />
                    <TextField
                        select
                        label={t('Type')}
                        fullWidth
                        value={draft.type}
                        onChange={(e) => handleTypeChange(e.target.value)}
                        disabled={isLocked}
                    >
                        {FIELD_TYPES.map((opt) => (
                            <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
                        ))}
                    </TextField>
                    {isRelationship && (
                        <TextField
                            select
                            required
                            label={t('Related Module')}
                            fullWidth
                            value={draft.relatedTable || ''}
                            onChange={(e) => update({ relatedTable: e.target.value })}
                            helperText={t('Each record of this module can link to one record of the chosen module.')}
                        >
                            {modules.map((mod) => (
                                <MenuItem key={mod.table_name} value={mod.table_name}>{mod.display_name}</MenuItem>
                            ))}
                        </TextField>
                    )}
                    {isList && (
                        <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-start' }}>
                            <TextField
                                select
                                required
                                label={t('Value List')}
                                fullWidth
                                value={valueLists?.some((list) => list.id === draft.listId) ? draft.listId : ''}
                                onChange={(e) => update({ listId: e.target.value })}
                                helperText={valueLists === null
                                    ? t('Loading lists…')
                                    : t('Records store the ID of the picked item and show its value.')}
                            >
                                {(valueLists || []).map((list) => (
                                    <MenuItem key={list.id} value={list.id}>
                                        {list.name}
                                        <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                                            ({list.itemCount} {list.itemCount === 1 ? 'item' : 'items'})
                                        </Typography>
                                    </MenuItem>
                                ))}
                                {valueLists?.length === 0 && <MenuItem disabled value="">{t('No lists yet: create one')}</MenuItem>}
                            </TextField>
                            <Button
                                variant="outlined"
                                startIcon={<EditIcon />}
                                disabled={!draft.listId}
                                onClick={() => setEditingList({ id: draft.listId })}
                                sx={{ textTransform: 'none', whiteSpace: 'nowrap', mt: 1 }}
                            >
                                {t('Edit list')}
                            </Button>
                            <Button
                                variant="outlined"
                                startIcon={<AddIcon />}
                                onClick={() => setEditingList({ id: null })}
                                sx={{ textTransform: 'none', whiteSpace: 'nowrap', mt: 1 }}
                            >
                                {t('New list')}
                            </Button>
                        </Box>
                    )}
                </Box>

                <Divider sx={{ my: 2.5 }} />
                <Typography variant="subtitle2" fontWeight={600} sx={{ mb: 0.5 }}>{t('Options')}</Typography>

                <FormControlLabel
                    control={<Checkbox checked={!!draft.isRequired} onChange={(e) => handleFlag('isRequired', e.target.checked)} disabled={isLocked} />}
                    label={t('Required')}
                />
                <FormHelperText sx={{ mt: -0.75, mb: 1, ml: 4 }}>{t('Records can\'t be saved without a value.')}</FormHelperText>

                <FormControlLabel
                    control={<Checkbox checked={!!draft.isReadOnly} onChange={(e) => handleFlag('isReadOnly', e.target.checked)} />}
                    label={t('Read-Only')}
                />
                <FormHelperText sx={{ mt: -0.75, mb: 1, ml: 4 }}>{t('Shown on records but can\'t be edited. Can\'t be combined with Required.')}</FormHelperText>

                <FormControlLabel
                    control={<Checkbox checked={!!draft.isAudited} onChange={(e) => handleFlag('isAudited', e.target.checked)} disabled={isPassword} />}
                    label={t('Audit')}
                />
                <FormHelperText sx={{ mt: -0.75, ml: 4 }}>
                    {isPassword ? t('Password fields cannot be audited.') : t('Every change is logged in the record\'s audit log.')}
                </FormHelperText>
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.5 }}>
                {canDelete && !isLocked && (
                    <Button color="error" startIcon={<DeleteIcon />} onClick={() => onDelete(draft)} sx={{ mr: 'auto', textTransform: 'none' }}>
                        {t('Delete field')}
                    </Button>
                )}
                <Button onClick={onClose} sx={{ textTransform: 'none' }}>{t('Cancel')}</Button>
                <Button variant="contained" onClick={handleApply} sx={{ textTransform: 'none', fontWeight: 600 }}>
                    {t('Apply')}
                </Button>
            </DialogActions>

            <ValueListEditorDialog
                open={Boolean(editingList)}
                listId={editingList?.id ?? null}
                onSaved={(list) => {
                    setEditingList(null);
                    update({ listId: list.id });
                    loadValueLists();
                }}
                onClose={() => setEditingList(null)}
            />
        </Dialog>
    );
}

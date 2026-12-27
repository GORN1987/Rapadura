import React, { useEffect, useState } from 'react';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton,
    Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import {
    Add as AddIcon, ArrowDownward as DownIcon, ArrowUpward as UpIcon, Delete as DeleteIcon, PlaylistAdd as PasteIcon
} from '@mui/icons-material';
import { fetchValueList, saveValueList } from '../api/valueListsApi';
import { t } from '../../../i18n';

let rowSeq = 0;
const newRow = (key = '', label = '') => ({ rowId: `item-${++rowSeq}`, key, label });

// One item per line: "id = value", "id, value", "id<Tab>value", or just "value" (used as its id too)
const parsePastedItems = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const match = line.match(/^([^=,\t]+?)\s*[=,\t]\s*(.*)$/);
    return match ? newRow(match[1].trim(), match[2].trim()) : newRow(line, line);
});

const describeUsage = (usedBy = []) => usedBy.map((use) => `${use.moduleName || use.module} › ${use.fieldName || use.field}`).join(', ');

/**
 * Creates (`listId` empty) or edits a value list: its name and its ordered ID → value items.
 * `onSaved` receives { id, name } of the saved list.
 */
export default function ValueListEditorDialog({ open, listId = null, onSaved, onClose }) {
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [items, setItems] = useState([]);
    const [usedBy, setUsedBy] = useState([]);
    const [pasteText, setPasteText] = useState(null);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!open) return undefined;
        setError('');
        setPasteText(null);
        if (!listId) {
            setName('');
            setDescription('');
            setItems([newRow()]);
            setUsedBy([]);
            return undefined;
        }

        let active = true;
        setLoading(true);
        fetchValueList(listId)
            .then((list) => {
                if (!active) return;
                if (!list) return setError(t('This list no longer exists.'));
                setName(list.name);
                setDescription(list.description || '');
                setItems(list.items.map((item) => newRow(item.key, item.label)));
                setUsedBy(list.usedBy || []);
                return undefined;
            })
            .catch((err) => { if (active) setError(err.response?.data?.message || t('Failed to load the list.')); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [open, listId]);

    const updateItem = (rowId, changes) => setItems((prev) => prev.map((item) => (item.rowId === rowId ? { ...item, ...changes } : item)));

    const moveItem = (index, offset) => setItems((prev) => {
        const next = [...prev];
        [next[index], next[index + offset]] = [next[index + offset], next[index]];
        return next;
    });

    const handleAddPasted = () => {
        const pasted = parsePastedItems(pasteText || '');
        // Rows left blank are replaced by the pasted items
        setItems((prev) => [...prev.filter((item) => item.key.trim() || item.label.trim()), ...pasted]);
        setPasteText(null);
    };

    const handleSave = async () => {
        const filled = items.filter((item) => item.key.trim() || item.label.trim());
        if (!name.trim()) return setError(t('Enter a list name.'));
        if (filled.some((item) => !item.key.trim())) return setError(t('Every item needs an ID.'));
        const keys = filled.map((item) => item.key.trim().toLowerCase());
        const duplicate = keys.find((key, index) => keys.indexOf(key) !== index);
        if (duplicate) return setError(t('The ID "{duplicate}" is used by more than one item.', { duplicate }));

        setSaving(true);
        setError('');
        try {
            const payload = {
                name: name.trim(),
                description: description.trim(),
                items: filled.map((item) => ({ key: item.key.trim(), label: item.label.trim() || item.key.trim() }))
            };
            const id = await saveValueList(listId, payload);
            onSaved({ id, name: payload.name });
        } catch (err) {
            setError(err.response?.data?.message || t('Failed to save the list.'));
        } finally {
            setSaving(false);
        }
        return undefined;
    };

    return (
        <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{listId ? t('Edit list: {name}', { name: name || '…' }) : t('New Value List')}</DialogTitle>
            <DialogContent dividers>
                {loading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>
                ) : (
                    <>
                        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                        {usedBy.length > 0 && (
                            <Alert severity="info" sx={{ mb: 2 }}>
                                {t('Used by {usedBy}. Records store the item ID: changing a value renames it everywhere, while changing or removing an ID leaves records that use it showing the old ID.', { usedBy: describeUsage(usedBy) })}
                            </Alert>
                        )}
                        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2, mb: 2 }}>
                            <TextField label={t('List Name')} required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('e.g., Account Status')} />
                            <TextField label={t('Description')} value={description} onChange={(e) => setDescription(e.target.value)} />
                        </Box>

                        <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '8px' }}>
                            <Table size="small">
                                <TableHead>
                                    <TableRow>
                                        <TableCell sx={{ fontWeight: 700, bgcolor: 'surface.subtle', width: '35%' }}>{t('ID (stored)')}</TableCell>
                                        <TableCell sx={{ fontWeight: 700, bgcolor: 'surface.subtle' }}>{t('Value (shown)')}</TableCell>
                                        <TableCell sx={{ bgcolor: 'surface.subtle', width: 120 }} />
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {items.length === 0 && (
                                        <TableRow>
                                            <TableCell colSpan={3} align="center" sx={{ color: 'text.secondary', py: 2 }}>
                                                {t('No items yet. Add them one by one or paste several at once.')}
                                            </TableCell>
                                        </TableRow>
                                    )}
                                    {items.map((item, index) => (
                                        <TableRow key={item.rowId}>
                                            <TableCell>
                                                <TextField
                                                    size="small"
                                                    fullWidth
                                                    value={item.key}
                                                    placeholder={t('e.g., active')}
                                                    onChange={(e) => updateItem(item.rowId, { key: e.target.value })}
                                                    inputProps={{ 'aria-label': t('Item {index} ID', { index: index + 1 }), maxLength: 100, style: { fontFamily: 'monospace' } }}
                                                />
                                            </TableCell>
                                            <TableCell>
                                                <TextField
                                                    size="small"
                                                    fullWidth
                                                    value={item.label}
                                                    placeholder={t('e.g., Active')}
                                                    onChange={(e) => updateItem(item.rowId, { label: e.target.value })}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Enter' && index === items.length - 1) {
                                                            e.preventDefault();
                                                            setItems((prev) => [...prev, newRow()]);
                                                        }
                                                    }}
                                                    inputProps={{ 'aria-label': t('Item {index} value', { index: index + 1 }), maxLength: 255 }}
                                                />
                                            </TableCell>
                                            <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                                                <IconButton size="small" disabled={index === 0} onClick={() => moveItem(index, -1)} title={t('Move up')}><UpIcon fontSize="small" /></IconButton>
                                                <IconButton size="small" disabled={index === items.length - 1} onClick={() => moveItem(index, 1)} title={t('Move down')}><DownIcon fontSize="small" /></IconButton>
                                                <IconButton size="small" color="error" onClick={() => setItems((prev) => prev.filter((i) => i.rowId !== item.rowId))} title={t('Remove item')}>
                                                    <DeleteIcon fontSize="small" />
                                                </IconButton>
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </TableContainer>

                        <Box sx={{ display: 'flex', gap: 1, mt: 1.5 }}>
                            <Button startIcon={<AddIcon />} onClick={() => setItems((prev) => [...prev, newRow()])} sx={{ textTransform: 'none' }}>
                                {t('Add item')}
                            </Button>
                            <Button startIcon={<PasteIcon />} onClick={() => setPasteText(pasteText === null ? '' : null)} sx={{ textTransform: 'none' }}>
                                {t('Paste several')}
                            </Button>
                        </Box>

                        {pasteText !== null && (
                            <Box sx={{ mt: 1.5 }}>
                                <TextField
                                    multiline
                                    minRows={4}
                                    fullWidth
                                    label={t('Items, one per line')}
                                    placeholder={t('active = Active\ninactive = Inactive\nOn hold')}
                                    value={pasteText}
                                    onChange={(e) => setPasteText(e.target.value)}
                                    helperText={t('"ID = Value", "ID, Value" or ID and Value separated by a tab (as copied from a spreadsheet). A line with only a value uses it as its ID too.')}
                                    InputProps={{ sx: { fontFamily: 'monospace' } }}
                                />
                                <Button variant="outlined" size="small" onClick={handleAddPasted} disabled={!pasteText.trim()} sx={{ mt: 1, textTransform: 'none' }}>
                                    {t('Add these items')}
                                </Button>
                            </Box>
                        )}

                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2 }}>
                            {t('The ID is what records store; the value is what users see and pick. Items appear in this order.')}
                        </Typography>
                    </>
                )}
            </DialogContent>
            <DialogActions sx={{ px: 3, py: 1.5 }}>
                <Button onClick={onClose} disabled={saving} sx={{ textTransform: 'none' }}>{t('Cancel')}</Button>
                <Button variant="contained" onClick={handleSave} disabled={saving || loading} sx={{ textTransform: 'none', fontWeight: 600 }}>
                    {saving ? t('Saving…') : t('Save list')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

import React, { useEffect, useMemo, useState } from 'react';
import {
    Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, CircularProgress,
    InputAdornment, List, ListItemButton, ListItemText, TextField, Typography
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import SearchIcon from '@mui/icons-material/Search';
import PlaylistAddIcon from '@mui/icons-material/PlaylistAdd';
import { fetchTemplateFieldSources } from '../api/templatesApi';
import { BASE_SOURCE, fieldToken } from '../utils/templateFields';
import { t } from '../../../i18n';

/**
 * Fields that can be placed in a template of `tableName`: the module's own fields and the fields of
 * every module one relationship away. `onInsert(field)` inserts one field; `onInsertAll(fields)`
 * inserts a table with every field of a group. Each field is { token, label, columnLabel }.
 */
export default function TemplateFieldPicker({ tableName, onInsert, onInsertAll }) {
    const [sources, setSources] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [search, setSearch] = useState('');
    const [expanded, setExpanded] = useState({ [BASE_SOURCE]: true });
    const isSearching = search.trim() !== '';

    useEffect(() => {
        if (!tableName) {
            setSources([]);
            return undefined;
        }
        let active = true;
        setLoading(true);
        setError('');
        fetchTemplateFieldSources(tableName)
            .then(({ module, links }) => {
                if (!active) return;
                const base = module
                    ? [{ key: BASE_SOURCE, label: t('{displayName} (this module)', { displayName: module.displayName }), description: t('Fields of the record'), fields: module.fields }]
                    : [];
                setSources([...base, ...links]);
            })
            .catch((err) => {
                if (active) setError(err.response?.data?.message || t('Failed to load the module fields.'));
            })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [tableName]);

    // Every source with its fields as insertable entries, narrowed by the search text
    const groups = useMemo(() => {
        const query = search.trim().toLowerCase();
        return sources
            .map((source) => {
                const prefix = source.key === BASE_SOURCE ? '' : `${source.label} › `;
                const fields = source.fields.map((field) => ({
                    token: fieldToken(source.key, field.name),
                    label: `${prefix}${field.label}`,
                    columnLabel: field.label,
                    name: field.name
                }));
                const matchesSource = query && source.label.toLowerCase().includes(query);
                return {
                    ...source,
                    fields: query && !matchesSource
                        ? fields.filter((f) => f.label.toLowerCase().includes(query) || f.name.toLowerCase().includes(query))
                        : fields
                };
            })
            .filter((group) => group.fields.length > 0);
    }, [sources, search]);

    if (!tableName) {
        return <Typography variant="body2" color="text.secondary">{t('Select a module to see the fields you can insert.')}</Typography>;
    }
    if (loading) {
        return <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress size={24} /></Box>;
    }
    if (error) return <Alert severity="error">{error}</Alert>;

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, minHeight: 0 }}>
            <Typography variant="body2" color="text.secondary">
                {t('Click a field to insert it at the cursor. It is replaced by the record\'s value when the template is used.')}
            </Typography>
            <TextField
                size="small"
                placeholder={t('Search fields')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
            />

            <Box sx={{ overflowY: 'auto', minHeight: 0 }}>
                {groups.length === 0 && (
                    <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>{t('No matching fields.')}</Typography>
                )}
                {groups.map((group) => (
                    <Accordion
                        key={group.key}
                        // Every matching group is open while searching
                        expanded={isSearching || Boolean(expanded[group.key])}
                        onChange={(e, isOpen) => setExpanded((prev) => ({ ...prev, [group.key]: isOpen }))}
                        disableGutters
                        variant="outlined"
                        sx={{ '&:not(:last-of-type)': { borderBottom: 0 }, '&::before': { display: 'none' } }}
                    >
                        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                            <ListItemText
                                primary={group.label}
                                secondary={group.description}
                                slotProps={{ primary: { variant: 'body2', fontWeight: 600 }, secondary: { variant: 'caption' } }}
                                sx={{ my: 0 }}
                            />
                        </AccordionSummary>
                        <AccordionDetails sx={{ p: 0 }}>
                            <Box sx={{ px: 1.5, pb: 0.5 }}>
                                <Button
                                    size="small"
                                    startIcon={<PlaylistAddIcon />}
                                    onClick={() => onInsertAll(group.fields)}
                                    sx={{ textTransform: 'none' }}
                                >
                                    {t('Insert all {count} fields as a table', { count: group.fields.length })}
                                </Button>
                            </Box>
                            <List dense disablePadding>
                                {group.fields.map((field) => (
                                    <ListItemButton
                                        key={field.token}
                                        onClick={() => onInsert(field)}
                                        // Keep the editor's caret where it is
                                        onMouseDown={(e) => e.preventDefault()}
                                        sx={{ pl: 2.5 }}
                                    >
                                        <ListItemText
                                            primary={field.columnLabel}
                                            secondary={`{{${field.token}}}`}
                                            slotProps={{ secondary: { sx: { fontFamily: 'monospace', fontSize: 11 } } }}
                                        />
                                    </ListItemButton>
                                ))}
                            </List>
                        </AccordionDetails>
                    </Accordion>
                ))}
            </Box>
        </Box>
    );
}

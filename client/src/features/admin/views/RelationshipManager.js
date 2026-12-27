import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
    Alert, Box, Button, Checkbox, Chip, CircularProgress, Divider, FormControl, FormControlLabel,
    InputLabel, ListItemText, MenuItem, OutlinedInput, Paper, Select, Snackbar, Stack, Switch, Typography
} from '@mui/material';
import {
    Add as AddIcon,
    ArrowBack as ArrowBackIcon,
    Delete as DeleteIcon,
    Save as SaveIcon
} from '@mui/icons-material';
import CreateRelationshipDialog from '../components/CreateRelationshipDialog';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import {
    fetchModuleRelationships, updateRelationshipSubpanels, deleteRelationship
} from '../api/relationshipsApi';
import { fieldLabel, t } from '../../../i18n';

const BASE_PATH = '/admin/modules';

const TYPE_LABELS = {
    get one_to_one() { return t('One to One'); },
    get one_to_many() { return t('One to Many'); },
    get many_to_many() { return t('Many to Many'); }
};


// Sentence describing the relationship from the point of view of the module being configured
const describeRelationship = (rel, currentTable) => {
    const { primaryDisplayName: primary, relatedDisplayName: related, type } = rel;
    const isPrimary = rel.primaryTable === currentTable;

    if (type === 'many_to_many') {
        return isPrimary
            ? t('Each {primary} can be linked to many {related} records, and vice versa.', { primary, related })
            : t('Each {related} can be linked to many {primary} records, and vice versa.', { related, primary });
    }
    if (type === 'one_to_one') {
        return isPrimary
            ? t('Each {primary} has at most one {related}.', { primary, related })
            : t('Each {related} belongs to one {primary}.', { related, primary });
    }
    return isPrimary
        ? t('Each {primary} has many {related} records.', { primary, related })
        : t('Each {related} belongs to one {primary}.', { related, primary });
};

const SubpanelSettings = ({ tableName, title, description, value, columnOptions, onChange }) => (
    <Box sx={{ p: 2, bgcolor: 'surface.subtle', borderRadius: '8px', border: (theme) => `1px solid ${theme.palette.divider}` }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap' }}>
            <Box sx={{ minWidth: 0 }}>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{title}</Typography>
                <Typography variant="caption" color="text.secondary">{description}</Typography>
            </Box>
            <FormControlLabel
                control={<Switch checked={value.visible} onChange={(e) => onChange({ ...value, visible: e.target.checked })} />}
                label={value.visible ? t('Shown') : t('Hidden')}
                sx={{ mr: 0, flexShrink: 0 }}
            />
        </Box>

        <FormControl fullWidth size="small" sx={{ mt: 2 }} disabled={!value.visible}>
            <InputLabel>{t('Columns')}</InputLabel>
            <Select
                multiple
                value={value.columns}
                onChange={(e) => onChange({ ...value, columns: e.target.value })}
                input={<OutlinedInput label={t('Columns')} />}
                renderValue={(selected) => (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                        {selected.map((name) => (
                            <Chip key={name} label={fieldLabel(tableName, name)} size="small" />
                        ))}
                    </Box>
                )}
            >
                {columnOptions.map((col) => (
                    <MenuItem key={col.name} value={col.name}>
                        <Checkbox size="small" checked={value.columns.includes(col.name)} />
                        <ListItemText
                            primary={fieldLabel(tableName, col.name)}
                            secondary={col.type}
                        />
                    </MenuItem>
                ))}
            </Select>
        </FormControl>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            {value.columns.length
                ? t('Columns are shown in the order they were selected. The record ID is always shown.')
                : t('No columns selected: the most descriptive columns are picked automatically.')}
        </Typography>
    </Box>
);

function RelationshipCard({ rel, currentTable, moduleColumns, onSaved, onDeleted, notify }) {
    const [draft, setDraft] = useState(rel.subpanels);
    const [saving, setSaving] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const { confirm } = useDialogs();

    useEffect(() => { setDraft(rel.subpanels); }, [rel.subpanels]);

    const isDirty = JSON.stringify(draft) !== JSON.stringify(rel.subpanels);
    const isLinkField = rel.type !== 'many_to_many';

    // Each subpanel lives on one module and lists the records of the other one
    const sides = Object.keys(rel.subpanels).map((side) => {
        const ownerName = side === 'primary' ? rel.primaryDisplayName : rel.relatedDisplayName;
        const targetTable = side === 'primary' ? rel.relatedTable : rel.primaryTable;
        const targetName = side === 'primary' ? rel.relatedDisplayName : rel.primaryDisplayName;
        return {
            side,
            title: t('Subpanel on {ownerName} records', { ownerName }),
            description: t('Lists the related {targetName} records.', { targetName }),
            targetTable,
            columnOptions: (moduleColumns[targetTable] || []).filter((col) => !(isLinkField && col.name === rel.fkField))
        };
    });

    const handleSave = async () => {
        setSaving(true);
        try {
            await updateRelationshipSubpanels(rel.id, draft);
            notify(t('Subpanel settings saved.'));
            onSaved();
        } catch (err) {
            notify(err.response?.data?.message || t('Failed to save subpanel settings.'), 'error');
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        const confirmed = await confirm({
            title: t('Delete this relationship?'),
            message: isLinkField
                ? t('The link field "{fkField}" will be removed from {relatedDisplayName}, including all of its stored links. This cannot be undone.', { fkField: rel.fkField, relatedDisplayName: rel.relatedDisplayName })
                : t('The join table "{joinTable}" and all links between {primaryDisplayName} and {relatedDisplayName} records will be removed. This cannot be undone.', { joinTable: rel.joinTable, primaryDisplayName: rel.primaryDisplayName, relatedDisplayName: rel.relatedDisplayName }),
            confirmText: t('Delete Relationship'),
            tone: 'danger'
        });
        if (!confirmed) return;

        setDeleting(true);
        try {
            await deleteRelationship(rel.id);
            notify(t('Relationship deleted.'));
            onDeleted();
        } catch (err) {
            notify(err.response?.data?.message || t('Failed to delete relationship.'), 'error');
            setDeleting(false);
        }
    };

    return (
        <Paper sx={{ p: { xs: 2, sm: 3 }, borderRadius: '12px', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.05)' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, flexWrap: 'wrap' }}>
                <Box sx={{ minWidth: 0 }}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1, flexWrap: 'wrap' }}>
                        <Chip label={TYPE_LABELS[rel.type] || rel.type} size="small" color="secondary" sx={{ fontWeight: 600 }} />
                        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                            {rel.primaryDisplayName} {rel.type === 'many_to_many' ? '↔' : '→'} {rel.relatedDisplayName}
                        </Typography>
                    </Stack>
                    <Typography variant="body2" color="text.secondary" sx={{ textTransform: 'none' }}>
                        {describeRelationship(rel, currentTable)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                        {isLinkField ? t('Link field: ') : t('Join table: ')}
                        <Box component="span" sx={{ fontFamily: 'monospace' }}>
                            {isLinkField ? `${rel.relatedTable}.${rel.fkField}` : rel.joinTable}
                        </Box>
                        {rel.isRequired && t(' (required)')}
                    </Typography>
                </Box>
                {rel.isSystem ? (
                    <Chip label={t('System')} size="small" color="primary" variant="outlined" sx={{ flexShrink: 0 }} />
                ) : (
                    <Button
                        color="error"
                        variant="outlined"
                        size="small"
                        startIcon={deleting ? <CircularProgress size={14} color="inherit" /> : <DeleteIcon />}
                        onClick={handleDelete}
                        disabled={deleting}
                        sx={{ textTransform: 'none', flexShrink: 0 }}
                    >
                        {t('Delete')}
                    </Button>
                )}
            </Box>

            <Divider sx={{ my: 2 }} />

            <Stack spacing={2}>
                {sides.map(({ side, targetTable, title, description, columnOptions }) => (
                    <SubpanelSettings
                        key={side}
                        tableName={targetTable}
                        title={title}
                        description={description}
                        value={draft[side]}
                        columnOptions={columnOptions}
                        onChange={(next) => setDraft((prev) => ({ ...prev, [side]: next }))}
                    />
                ))}
            </Stack>

            <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 2 }}>
                {isDirty && (
                    <Button color="inherit" onClick={() => setDraft(rel.subpanels)} sx={{ textTransform: 'none' }}>
                        {t('Discard')}
                    </Button>
                )}
                <Button
                    variant="contained"
                    startIcon={<SaveIcon />}
                    onClick={handleSave}
                    disabled={!isDirty || saving}
                    sx={{ bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' }, textTransform: 'none', fontWeight: 600 }}
                >
                    {t('Save Subpanel Settings')}
                </Button>
            </Box>
        </Paper>
    );
}

// /admin/modules/:tableName/relationships
export default function RelationshipManager({ modulesList, modulesLoaded }) {
    const { tableName } = useParams();
    const navigate = useNavigate();
    const currentModule = modulesList.find((mod) => mod.table_name === tableName);

    const [relationships, setRelationships] = useState([]);
    const [moduleColumns, setModuleColumns] = useState({});
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [createOpen, setCreateOpen] = useState(false);
    const [notification, setNotification] = useState({ open: false, message: '', severity: 'success' });

    const notify = (message, severity = 'success') => setNotification({ open: true, message, severity });

    const loadRelationships = useCallback(async () => {
        setLoadError('');
        try {
            const result = await fetchModuleRelationships(tableName);
            setRelationships(result.relationships);
            setModuleColumns(result.moduleColumns);
        } catch (err) {
            console.error('Failed loading relationships:', err);
            setLoadError(err.response?.data?.message || t('Failed to load relationships.'));
        } finally {
            setLoading(false);
        }
    }, [tableName]);

    useEffect(() => { loadRelationships(); }, [loadRelationships]);

    if (!currentModule) {
        return (
            <Box sx={{ display: 'flex', justifyContent: 'center', my: 6 }}>
                {modulesLoaded
                    ? <Typography color="text.secondary">{t('Module "{tableName}" was not found.', { tableName })}</Typography>
                    : <CircularProgress />}
            </Box>
        );
    }

    return (
        <Box sx={{ p: 2, maxWidth: 1100, mx: 'auto' }}>
            <Snackbar
                open={notification.open}
                autoHideDuration={4000}
                onClose={() => setNotification((prev) => ({ ...prev, open: false }))}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            >
                <Alert severity={notification.severity} onClose={() => setNotification((prev) => ({ ...prev, open: false }))} sx={{ width: '100%' }}>
                    {notification.message}
                </Alert>
            </Snackbar>

            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3, gap: 2, flexWrap: 'wrap' }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', minWidth: 0 }}>
                    <Button
                        variant="outlined"
                        color="inherit"
                        startIcon={<ArrowBackIcon />}
                        onClick={() => navigate(BASE_PATH)}
                        sx={{ textTransform: 'none', borderRadius: '6px' }}
                    >
                        {t('Back to Modules')}
                    </Button>
                    <Box>
                        <Typography variant="h5" sx={{ fontWeight: 'bold' }}>
                            {t('Relationships: {display_name}', { display_name: currentModule.display_name })}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                            {t('Link this module to others and choose how related records appear on its records.')}
                        </Typography>
                    </Box>
                </Box>
                <Button
                    variant="contained"
                    startIcon={<AddIcon />}
                    onClick={() => setCreateOpen(true)}
                    sx={{ bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' }, textTransform: 'none', flexShrink: 0 }}
                >
                    {t('New Relationship')}
                </Button>
            </Box>

            {loading ? (
                <Box sx={{ display: 'flex', justifyContent: 'center', my: 6 }}><CircularProgress /></Box>
            ) : loadError ? (
                <Alert severity="error">{loadError}</Alert>
            ) : relationships.length === 0 ? (
                <Paper sx={{ p: 4, textAlign: 'center', borderRadius: '12px' }}>
                    <Typography color="text.secondary">
                        {t('{display_name} has no relationships yet. Click "New Relationship" to create one.', { display_name: currentModule.display_name })}
                    </Typography>
                </Paper>
            ) : (
                <Stack spacing={2}>
                    {relationships.map((rel) => (
                        <RelationshipCard
                            key={rel.id}
                            rel={rel}
                            currentTable={tableName}
                            moduleColumns={moduleColumns}
                            onSaved={loadRelationships}
                            onDeleted={loadRelationships}
                            notify={notify}
                        />
                    ))}
                </Stack>
            )}

            <CreateRelationshipDialog
                open={createOpen}
                currentModule={currentModule}
                modulesList={modulesList}
                onClose={() => setCreateOpen(false)}
                onCreated={() => {
                    setCreateOpen(false);
                    notify(t('Relationship created.'));
                    loadRelationships();
                }}
            />
        </Box>
    );
}

import React, { useState, useEffect } from 'react';
import { 
    Box, Button, TextField, Typography, Paper, IconButton, Grid, Alert, Divider, Link,
    Table, TableBody, TableCell, TableContainer, TableHead, TableRow
} from '@mui/material';
import { 
    Add as AddIcon, Save as SaveIcon, ArrowBack as BackIcon 
} from '@mui/icons-material';
import api from '../../../api';
import ModuleIconPicker from '../../../components/ui/ModuleIconPicker';
import { DEFAULT_MODULE_ICON } from '../../../components/ui/moduleIcons';
import FieldSettingsDialog, { getFieldTypeLabel } from './FieldSettingsDialog';
import CaptureSettings, { EMPTY_CAPTURE } from './CaptureSettings';
import { rich, t } from '../../../i18n';

function ModuleCreator({ onModuleCreated, onBack, initialData = null, mode = 'create' }) {
    const [displayName, setDisplayName] = useState('');
    const [tableName, setTableName] = useState('');
    const [icon, setIcon] = useState(DEFAULT_MODULE_ICON);
    const [fields, setFields] = useState([]);
    // Filling records from a picture or PDF
    const [capture, setCapture] = useState(EMPTY_CAPTURE);
    const [existingModules, setExistingModules] = useState([]);
    const [status, setStatus] = useState({ type: '', message: '' });
    const [loading, setLoading] = useState(false);
    // Field open in the settings dialog: { field, isListed } (isListed = false while adding a new one)
    const [editing, setEditing] = useState(null);

    // Fetch existing modules for relational dropdown lookup mappings
    useEffect(() => {
        const fetchModules = async () => {
            try {
                const response = await api.get('modules');
                if (response.data && response.data.success) {
                    setExistingModules(response.data.modules || []);
                }
            } catch (err) {
                console.error("Failed to load existing modules:", err);
            }
        };
        fetchModules();
    }, []);

    // Initialize/hydrate form states during creation vs layout modification operations
    useEffect(() => {
        if (mode === 'edit' && initialData) {
            setDisplayName(initialData.display_name || '');
            setTableName(initialData.table_name || '');
            setIcon(initialData.icon || DEFAULT_MODULE_ICON);
            setCapture({ ...EMPTY_CAPTURE, ...initialData.capture });
            
            if (initialData.fields && initialData.fields.length > 0) {
                const editableFields = initialData.fields.filter(
                    f => !['id', 'created_at', 'updated_at', 'date_entered', 'date_modified'].includes(f.name.toLowerCase())
                );
                
                setFields(editableFields.map((f, idx) => {
                    const isRequiredField = f.isRequired !== undefined ? f.isRequired : f.is_required;
                    const isReadOnlyField = f.isReadOnly !== undefined ? f.isReadOnly : f.is_read_only;

                    return {
                        id: f.id || `field-${Date.now()}-${idx}-${Math.random()}`,
                        label: f.label || f.name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
                        name: f.name || '',
                        type: f.type, // Successfully maps 'EMAIL', 'PASSWORD', or 'URL' directly
                        relatedTable: f.relatedTable || f.related_table || '',
                        listId: f.listId ?? f.list_id ?? null,
                        isRequired: !!isRequiredField,
                        isReadOnly: !!isReadOnlyField, 
                        isAudited: Boolean(f.isAudited ?? f.is_audited),
                        isSystemLocked: f.name === 'name',
                        isNew: false
                    };
                }));
            }
        } else {
            setDisplayName('');
            setTableName('');
            setIcon(DEFAULT_MODULE_ICON);
            setCapture(EMPTY_CAPTURE);
            setFields([
                { 
                    id: 'core-name', 
                    label: t('Name'), 
                    name: 'name', 
                    type: 'VARCHAR(255)', 
                    relatedTable: '', 
                    isRequired: true, 
                    isReadOnly: false, 
                    isAudited: false,
                    isSystemLocked: true,
                    isNew: true
                }
            ]);
        }
    }, [initialData, mode]);

    const handleDisplayNameChange = (e) => {
        const val = e.target.value;
        setDisplayName(val);
        if (mode === 'create') {
            const rawMachineName = val.toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '');
            setTableName(rawMachineName);
        }
    };

    const handleAddField = () => {
        setEditing({
            isListed: false,
            field: {
                id: `field-${Date.now()}-${Math.random()}`,
                label: '',
                name: '',
                type: 'VARCHAR(255)',
                relatedTable: '',
                isRequired: false,
                isReadOnly: false,
                isAudited: false,
                isSystemLocked: false,
                isNew: true
            }
        });
    };

    const handleApplyField = (updated) => {
        setFields((prev) => (editing?.isListed
            ? prev.map((f) => (f.id === updated.id ? updated : f))
            : [...prev, updated]));
        setEditing(null);
    };

    const handleDeleteField = (toDelete) => {
        setFields((prev) => prev.filter((f) => f.id !== toDelete.id));
        setEditing(null);
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setStatus({ type: '', message: '' });

        if (!displayName.trim() || !tableName.trim()) {
            return setStatus({ type: 'error', message: t('A valid Module Display Name is required.') });
        }
        if (fields.some(f => !f.label.trim() || !f.name.trim())) {
            return setStatus({ type: 'error', message: t('All active database fields require valid names and custom labels.') });
        }
        if (fields.some(f => f.type === 'RELATIONSHIP' && !f.relatedTable)) {
            return setStatus({ type: 'error', message: t('All Relationship attributes must identify a Target table.') });
        }
        if (fields.some(f => f.type === 'LIST' && !f.listId)) {
            return setStatus({ type: 'error', message: t('Every List field must have a value list chosen.') });
        }
        if (fields.some(f => f.isRequired && f.isReadOnly)) {
            return setStatus({ type: 'error', message: t('Conflicting logic detected: Fields cannot be designated as both Required and Read-Only.') });
        }

        setLoading(true);
        const endpoint = mode === 'create' ? 'modules/create' : 'modules/update';
        
        // Pass selections directly without truncation mapping layers
        const structuralPayload = fields.map(({ name, label, type, relatedTable, listId, isRequired, isReadOnly, isAudited }) => ({
            name,
            label,
            type,
            isRelationship: type === 'RELATIONSHIP',
            relatedTable: type === 'RELATIONSHIP' ? relatedTable : null,
            listId: type === 'LIST' ? listId : null,
            isRequired: !!isRequired,
            isReadOnly: !!isReadOnly,
            isAudited: !!isAudited && type !== 'PASSWORD'
        }));

        try {
            const response = await api.post(endpoint, { displayName, tableName, icon, fields: structuralPayload, capture });
            if (response.data.success) {
                if (onModuleCreated) onModuleCreated();
            } else {
                setStatus({ type: 'error', message: response.data.message || t('Failed to save schema configurations.') });
            }
        } catch (err) {
            setStatus({ type: 'error', message: err.response?.data?.message || t('Network interface validation error.') });
        } finally {
            setLoading(false);
        }
    };

    return (
        <Box sx={{ p: 1, maxWidth: 1150, mx: 'auto' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                {onBack && <IconButton onClick={onBack} disabled={loading}><BackIcon /></IconButton>}
                <Typography variant="h5" fontWeight="600">
                    {mode === 'create' ? t('Create New Module') : t('Modify Module Schema Layout')}
                </Typography>
            </Box>

            {status.message && <Alert severity={status.type} sx={{ mb: 3, borderRadius: '8px' }}>{status.message}</Alert>}

            <Paper component="form" onSubmit={handleSubmit} elevation={2} sx={{ p: { xs: 2, sm: 3, md: 4 }, borderRadius: '12px' }}>
                <Grid container spacing={3}>
                    <Grid size={{ xs: 12, md: 5 }}>
                        <TextField
                            label={t('Module Display Name')}
                            fullWidth
                            required
                            placeholder={t('e.g., Application Users')}
                            value={displayName}
                            onChange={handleDisplayNameChange}
                            disabled={loading || mode === 'edit'}
                        />
                    </Grid>
                    <Grid size={{ xs: 12, sm: 8, md: 4 }}>
                        <TextField
                            label={t('Generated Database Table Name')}
                            fullWidth
                            disabled
                            value={tableName}
                            helperText={t('Automated security format conversion map identifier string.')}
                        />
                    </Grid>
                    <Grid size={{ xs: 12, sm: 4, md: 3 }}>
                        <ModuleIconPicker value={icon} onChange={setIcon} disabled={loading} />
                    </Grid>
                    <Grid size={12}>
                        <Divider sx={{ my: 1 }} />
                        <Typography variant="subtitle1" fontWeight="600" sx={{ mb: 1 }}>{t('Module Row Architecture Fields')}</Typography>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
                            {rich('⚠️ Every module enforces a mandatory baseline {name} identification column rule. Every module also gets the out-of-the-box {entered} and {modified} fields: they are filled automatically, read-only, and can be placed in layouts and list views like any other field.', {
                                name: <b>{t('Name')}</b>,
                                entered: <b>{t('Date Entered')}</b>,
                                modified: <b>{t('Date Modified')}</b>
                            })}
                        </Typography>
                    </Grid>

                    <Grid size={12}>
                        <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: '8px' }}>
                            <Table size="small">
                                <TableHead>
                                    <TableRow>
                                        <TableCell sx={{ fontWeight: 700, bgcolor: 'surface.subtle', width: '55%' }}>{t('Field')}</TableCell>
                                        <TableCell sx={{ fontWeight: 700, bgcolor: 'surface.subtle' }}>{t('Type')}</TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {fields.map((field) => (
                                        <TableRow key={field.id} hover>
                                            <TableCell>
                                                <Link
                                                    component="button"
                                                    type="button"
                                                    onClick={() => setEditing({ field, isListed: true })}
                                                    disabled={loading}
                                                    underline="hover"
                                                    sx={{ fontWeight: 600, textAlign: 'left' }}
                                                >
                                                    {field.label || field.name}
                                                </Link>
                                            </TableCell>
                                            <TableCell>{getFieldTypeLabel(field.type)}</TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        </TableContainer>
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                            {t('Click a field to change its label, type, options (required, read-only, audit) or to delete it.')}
                        </Typography>
                    </Grid>

                    <Grid size={12} sx={{ mt: 1 }}>
                        <Button variant="outlined" startIcon={<AddIcon />} onClick={handleAddField} disabled={loading}>
                            {t('Add Field')}
                        </Button>
                    </Grid>
                    <Grid size={12}>
                        <CaptureSettings value={capture} onChange={setCapture} fields={fields} tableName={tableName} disabled={loading} />
                    </Grid>
                    <Grid size={12} sx={{ mt: 2 }}>
                        <Button type="submit" variant="contained" startIcon={<SaveIcon />} disabled={loading} sx={{ py: 1.2, px: 4, borderRadius: '8px', bgcolor: 'primary.main' }}>
                            {loading ? t('Processing Schema...') : mode === 'create' ? t('Confirm & Deploy Master Layout') : t('Save Extended Changes')}
                        </Button>
                    </Grid>
                </Grid>
            </Paper>

            <FieldSettingsDialog
                open={Boolean(editing)}
                field={editing?.field || null}
                otherFieldNames={fields.filter((f) => f.id !== editing?.field?.id).map((f) => f.name)}
                modules={existingModules}
                canDelete={Boolean(editing?.isListed)}
                onApply={handleApplyField}
                onDelete={handleDeleteField}
                onClose={() => setEditing(null)}
            />
        </Box>
    );
}

export default ModuleCreator;
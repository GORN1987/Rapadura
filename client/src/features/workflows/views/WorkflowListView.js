import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Paper, Switch,
    Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import { deleteWorkflow, fetchWorkflows, saveWorkflow } from '../api/workflowsApi';
import { formatDateTime } from '../../dynamic-modules/utils/fieldTypes';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import api from '../../../api';
import { t } from '../../../i18n';

// A new workflow starts with a start event on the stage
const initialDefinition = () => ({
    nodes: [{ id: 'start', type: 'start', x: 120, y: 200, label: '', config: { event: 'save', match: 'all', conditions: [] } }],
    edges: []
});

function CreateWorkflowDialog({ open, modules, defaultModule, onClose, onCreated }) {
    const [name, setName] = useState('');
    const [moduleName, setModuleName] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (open) {
            setName('');
            setModuleName(defaultModule || '');
            setError('');
        }
    }, [open, defaultModule]);

    const handleCreate = async () => {
        if (!name.trim()) return setError(t('Enter a name.'));
        if (!moduleName) return setError(t('Choose a module.'));
        setSaving(true);
        try {
            const { id } = await saveWorkflow(null, { name: name.trim(), module_name: moduleName, enabled: true, definition: initialDefinition() });
            onCreated(id);
        } catch (err) {
            setError(err.response?.data?.message || t('Failed to create the workflow.'));
        } finally {
            setSaving(false);
        }
        return undefined;
    };

    return (
        <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
            <DialogTitle>{t('New Workflow')}</DialogTitle>
            <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '8px !important' }}>
                <TextField autoFocus size="small" label={t('Name')} value={name} onChange={(e) => { setName(e.target.value); setError(''); }} />
                <TextField
                    select
                    size="small"
                    label={t('Module')}
                    value={moduleName}
                    onChange={(e) => { setModuleName(e.target.value); setError(''); }}
                    helperText={t('The workflow runs when records of this module are saved.')}
                >
                    {modules.map((module) => (
                        <MenuItem key={module.table_name} value={module.table_name}>{module.display_name}</MenuItem>
                    ))}
                </TextField>
                {error && <Typography color="error" variant="body2">{error}</Typography>}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>{t('Cancel')}</Button>
                <Button variant="contained" onClick={handleCreate} disabled={saving}>{t('Create and design')}</Button>
            </DialogActions>
        </Dialog>
    );
}

// Admin page listing the workflows of every module
export default function WorkflowListView() {
    const navigate = useNavigate();
    const dialogs = useDialogs();
    const [workflows, setWorkflows] = useState([]);
    const [modules, setModules] = useState([]);
    const [loaded, setLoaded] = useState(false);
    const [moduleFilter, setModuleFilter] = useState('');
    const [creating, setCreating] = useState(false);

    const load = async () => {
        try {
            setWorkflows(await fetchWorkflows());
        } catch (err) {
            console.error('Failed to fetch workflows:', err);
        } finally {
            setLoaded(true);
        }
    };

    useEffect(() => {
        load();
        api.get('modules')
            .then((res) => setModules(res.data?.modules || []))
            .catch((err) => console.error('Failed to fetch modules:', err));
    }, []);

    const handleToggle = async (workflow) => {
        try {
            await saveWorkflow(workflow.id, { enabled: !workflow.enabled });
            setWorkflows((prev) => prev.map((item) => (item.id === workflow.id ? { ...item, enabled: !item.enabled } : item)));
        } catch (err) {
            dialogs.alert({ title: t('Couldn\'t change the workflow'), message: err.response?.data?.message || t('Failed to save.'), tone: 'error' });
        }
    };

    const handleDelete = async (workflow) => {
        const confirmed = await dialogs.confirm({
            title: t('Delete workflow?'),
            message: t('The workflow "{name}" will be deleted. This cannot be undone.', { name: workflow.name }),
            confirmText: t('Delete'),
            tone: 'danger'
        });
        if (!confirmed) return;
        try {
            await deleteWorkflow(workflow.id);
            dialogs.notify(t('Workflow deleted.'));
            load();
        } catch (err) {
            dialogs.alert({ title: t('Couldn\'t delete the workflow'), message: err.response?.data?.message || t('Failed to delete.'), tone: 'error' });
        }
    };

    const shown = moduleFilter ? workflows.filter((workflow) => workflow.module_name === moduleFilter) : workflows;

    return (
        <Box sx={{ p: { xs: 0, sm: 3 } }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3, flexWrap: 'wrap' }}>
                <Box>
                    <Typography variant="h5" fontWeight="700">{t('Workflows')}</Typography>
                    <Typography variant="body2" color="text.secondary">
                        {t('Automations that run when records are saved: change field values, send emails and show messages.')}
                    </Typography>
                </Box>
                <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center' }}>
                    <TextField select size="small" label={t('Module')} value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value)} sx={{ minWidth: 180 }}>
                        <MenuItem value="">{t('All modules')}</MenuItem>
                        {modules.map((module) => <MenuItem key={module.table_name} value={module.table_name}>{module.display_name}</MenuItem>)}
                    </TextField>
                    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)}>{t('Create Workflow')}</Button>
                </Box>
            </Box>

            <Paper sx={{ width: '100%', overflowX: 'auto' }}>
                <Table>
                    <TableHead>
                        <TableRow sx={{ bgcolor: 'surface.subtle' }}>
                            <TableCell><strong>{t('Workflow')}</strong></TableCell>
                            <TableCell><strong>{t('Module')}</strong></TableCell>
                            <TableCell><strong>{t('Steps')}</strong></TableCell>
                            <TableCell><strong>{t('Waiting')}</strong></TableCell>
                            <TableCell><strong>{t('Enabled')}</strong></TableCell>
                            <TableCell><strong>{t('Last Modified')}</strong></TableCell>
                            <TableCell align="right"><strong>{t('Actions')}</strong></TableCell>
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {shown.length === 0 ? (
                            <TableRow>
                                <TableCell colSpan={7} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                                    {loaded ? t('No workflows yet. Click "Create Workflow" to add one.') : <CircularProgress size={24} />}
                                </TableCell>
                            </TableRow>
                        ) : shown.map((workflow) => (
                            <TableRow key={workflow.id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workflows/${workflow.id}`)}>
                                <TableCell>
                                    {workflow.name}
                                    {workflow.description && <Typography variant="caption" color="text.secondary" display="block">{workflow.description}</Typography>}
                                </TableCell>
                                <TableCell>{workflow.moduleDisplayName}</TableCell>
                                <TableCell>{workflow.stepCount}</TableCell>
                                <TableCell>{workflow.waitingCount || '—'}</TableCell>
                                <TableCell onClick={(e) => e.stopPropagation()}>
                                    <Switch size="small" checked={workflow.enabled} onChange={() => handleToggle(workflow)} />
                                </TableCell>
                                <TableCell>{formatDateTime(workflow.date_modified)}</TableCell>
                                <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                                    <IconButton color="primary" onClick={() => navigate(`/admin/workflows/${workflow.id}`)} title={t('Open in the designer')}>
                                        <EditIcon fontSize="small" />
                                    </IconButton>
                                    <IconButton color="error" onClick={() => handleDelete(workflow)} title={t('Delete workflow')}>
                                        <DeleteIcon fontSize="small" />
                                    </IconButton>
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </Paper>

            <CreateWorkflowDialog
                open={creating}
                modules={modules}
                defaultModule={moduleFilter}
                onClose={() => setCreating(false)}
                onCreated={(id) => navigate(`/admin/workflows/${id}`)}
            />
        </Box>
    );
}

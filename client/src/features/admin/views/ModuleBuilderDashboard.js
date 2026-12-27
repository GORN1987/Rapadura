import React, { useState, useEffect } from 'react';
import { Routes, Route, Navigate, useNavigate, useParams } from 'react-router-dom';
import {
    Box, Button, Paper, Typography, Table, TableBody,
    TableCell, TableContainer, TableHead, TableRow, Chip, Stack,
    CircularProgress, Alert, Snackbar
} from '@mui/material';
import {
    Add as AddIcon,
    Edit as EditIcon,
    Settings as SettingsIcon,
    ArrowBack as ArrowBackIcon,
    AccountTree as RelationshipsIcon
} from '@mui/icons-material';
import api from '../../../api';
import ModuleCreator from '../components/ModuleCreator';
import { getModuleIcon } from '../../../components/ui/moduleIcons';
import RelationshipManager from './RelationshipManager';

// Adjust path according to your project directory structure
import LayoutDesigner from './LayoutDesigner';
import { t } from '../../../i18n';

const BASE_PATH = '/admin/modules';

const CenteredBox = ({ children }) => (
    <Box sx={{ display: 'flex', justifyContent: 'center', my: 6 }}>{children}</Box>
);

// Maps module metadata columns to the field structure expected by ModuleCreator
const buildEditableFields = (rawColumns = []) => {
    const metaFields = ['id', 'created_at', 'updated_at', 'date_entered', 'date_modified'];

    // Virtual fields (e.g. teams) are managed by the system, not stored as module columns
    return rawColumns
        .filter(col => !col.isVirtual && !metaFields.includes(col.name.toLowerCase()))
        .map((col, idx) => {
            const requiredCheck = col.isRequired !== undefined ? col.isRequired : col.is_required;
            const readOnlyCheck = col.isReadOnly !== undefined ? col.isReadOnly : col.is_read_only;

            // Detect relationship flags
            const isRel = Boolean(col.isRelationship || col.is_relationship || col.type === 'RELATIONSHIP');
            const relTable = col.relatedTable || col.related_table || col.targetTable || null;

            return {
                id: `field-${Date.now()}-${idx}`,
                name: col.name,
                type: isRel ? 'RELATIONSHIP' : (col.type.toUpperCase() === 'VARCHAR' ? 'VARCHAR(255)' : col.type.toUpperCase()),
                isRelationship: isRel,
                relatedTable: relTable,
                listId: col.listId ?? null,
                isRequired: Boolean(requiredCheck),
                isReadOnly: Boolean(readOnlyCheck),
                isAudited: Boolean(col.isAudited ?? col.is_audited)
            };
        });
};

// /admin/modules/:tableName/edit
function ModuleEditRoute({ modulesList, modulesLoaded, onSaveComplete, showNotification }) {
    const { tableName } = useParams();
    const navigate = useNavigate();
    const [moduleData, setModuleData] = useState(null);
    const mod = modulesList.find(m => m.table_name === tableName);

    useEffect(() => {
        if (!mod) return;
        let cancelled = false;

        const loadModule = async () => {
            try {
                const response = await api.get(`modules/${mod.table_name}`);
                if (cancelled || !response.data) return;

                const filteredFields = buildEditableFields(response.data.columns || []);
                setModuleData({
                    // The name being edited is the original one, not its translation
                    display_name: mod.source_name ?? mod.display_name,
                    table_name: mod.table_name,
                    icon: mod.icon,
                    capture: mod.capture,
                    fields: filteredFields.length > 0 ? filteredFields : [
                        { id: `field-${Date.now()}`, name: '', type: 'VARCHAR(255)', isRequired: false, isReadOnly: false, isRelationship: false, relatedTable: '' }
                    ]
                });
            } catch (err) {
                console.error('Failed loading module metadata details:', err);
                showNotification(t('Error loading module details.'), 'error');
                navigate(BASE_PATH);
            }
        };

        loadModule();
        return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mod?.table_name]);

    if (modulesLoaded && !mod) {
        return <CenteredBox><Typography color="text.secondary">{t('Module "{tableName}" was not found.', { tableName })}</Typography></CenteredBox>;
    }

    if (!moduleData) {
        return <CenteredBox><CircularProgress /></CenteredBox>;
    }

    return (
        <ModuleCreator
            mode="edit"
            initialData={moduleData}
            onBack={() => navigate(BASE_PATH)}
            onModuleCreated={onSaveComplete}
        />
    );
}

// /admin/modules/:tableName/layout
function ModuleLayoutRoute({ modulesList, modulesLoaded, onSaveComplete }) {
    const { tableName } = useParams();
    const navigate = useNavigate();
    const layoutModule = modulesList.find(m => m.table_name === tableName);

    if (!layoutModule) {
        return modulesLoaded
            ? <CenteredBox><Typography color="text.secondary">{t('Module "{tableName}" was not found.', { tableName })}</Typography></CenteredBox>
            : <CenteredBox><CircularProgress /></CenteredBox>;
    }

    return (
        <Box sx={{ p: { xs: 0, sm: 2 }, maxWidth: 1200, mx: 'auto' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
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
                    <Typography variant="h5" sx={{ fontWeight: 'bold' }}>
                        {t('Layout Designer: {display_name}', { display_name: layoutModule.display_name })}
                    </Typography>
                </Box>
            </Box>

            <Paper sx={{ p: { xs: 0, sm: 3 }, borderRadius: '12px' }}>
                <LayoutDesigner
                    tableName={layoutModule.table_name}
                    module={layoutModule}
                    onSave={onSaveComplete}
                    onClose={() => navigate(BASE_PATH)}
                />
            </Paper>
        </Box>
    );
}

function ModuleBuilderDashboard({ onModuleSidebarRefresh }) {
    const navigate = useNavigate();
    const [modulesList, setModulesList] = useState([]);

    // UI state handlers
    const [loading, setLoading] = useState(false);
    const [modulesLoaded, setModulesLoaded] = useState(false);
    const [notification, setNotification] = useState({ open: false, message: '', severity: 'info' });

    const showNotification = (message, severity = 'success') => {
        setNotification({ open: true, message, severity });
    };

    const handleCloseNotification = () => {
        setNotification(prev => ({ ...prev, open: false }));
    };

    const fetchModulesList = async () => {
        setLoading(true);
        try {
            const response = await api.get('modules');
            if (response.data?.success) {
                setModulesList(response.data.modules || []);
            } else if (Array.isArray(response.data)) {
                setModulesList(response.data);
            }
        } catch (err) {
            console.error("Could not fetch registry modules list", err);
            showNotification(t('Failed to load module list.'), 'error');
        } finally {
            setLoading(false);
            setModulesLoaded(true);
        }
    };

    useEffect(() => {
        fetchModulesList();
    }, []);

    const handleOnSaveComplete = () => {
        fetchModulesList();
        if (onModuleSidebarRefresh) onModuleSidebarRefresh();
        navigate(BASE_PATH);
        showNotification(t('Module changes saved successfully.'));
    };

    const handleLayoutSaveComplete = () => {
        showNotification(t('Layout configuration saved successfully.'));
        navigate(BASE_PATH);
        fetchModulesList();
    };

    const modulesListView = (
        <Box sx={{ p: { xs: 0, sm: 2 }, maxWidth: 1100, mx: 'auto' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2, mb: 3 }}>
                <Box>
                    <Typography variant="h4" fontWeight="700">{t('Module Builder')}</Typography>
                    <Typography variant="body2" color="text.secondary">{t('Manage custom system data workspaces')}</Typography>
                </Box>
                <Button
                    variant="contained"
                    startIcon={<AddIcon />}
                    onClick={() => navigate(`${BASE_PATH}/new`)}
                    sx={{ bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' }, textTransform: 'none' }}
                >
                    {t('Create Module')}
                </Button>
            </Box>

            {loading ? (
                <CenteredBox>
                    <CircularProgress />
                </CenteredBox>
            ) : (
                <TableContainer component={Paper} sx={{ borderRadius: '12px', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.05)' }}>
                    <Table>
                        <TableHead sx={{ bgcolor: 'surface.subtle' }}>
                            <TableRow>
                                <TableCell sx={{ fontWeight: 600 }}>{t('Display Name')}</TableCell>
                                <TableCell sx={{ fontWeight: 600 }}>{t('Database Table Identifier')}</TableCell>
                                <TableCell align="right" sx={{ fontWeight: 600, pr: 3 }}>{t('Actions')}</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {modulesList.length === 0 ? (
                                <TableRow>
                                    <TableCell colSpan={3} align="center" sx={{ py: 4, color: 'text.secondary', fontStyle: 'italic' }}>
                                        {t('No modules created yet. Click \'Create Module\' to open your fields form builder.')}
                                    </TableCell>
                                </TableRow>
                            ) : (
                                modulesList.map((mod) => (
                                    <TableRow key={mod.table_name} hover>
                                        <TableCell sx={{ fontWeight: 500 }}>
                                            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
                                                {React.createElement(getModuleIcon(mod.icon), { sx: { fontSize: 20, color: 'text.secondary' } })}
                                                {mod.display_name}
                                            </Box>
                                            {Boolean(mod.is_system) && (
                                                <Chip label={t('System')} size="small" color="primary" variant="outlined" sx={{ ml: 1, height: 20, fontSize: 11 }} />
                                            )}
                                        </TableCell>
                                        <TableCell>
                                            <Chip label={mod.table_name} size="small" variant="outlined" sx={{ fontFamily: 'monospace' }} />
                                        </TableCell>
                                        <TableCell align="right" sx={{ pr: 3 }}>
                                            <Stack direction="row" spacing={1.5} justifyContent="flex-end">
                                                <Button
                                                    size="small"
                                                    variant="outlined"
                                                    startIcon={<EditIcon />}
                                                    onClick={() => navigate(`${BASE_PATH}/${mod.table_name}/edit`)}
                                                    sx={{ textTransform: 'none' }}
                                                >
                                                    {t('Edit Fields')}
                                                </Button>
                                                <Button
                                                    size="small"
                                                    variant="outlined"
                                                    color="secondary"
                                                    startIcon={<RelationshipsIcon />}
                                                    onClick={() => navigate(`${BASE_PATH}/${mod.table_name}/relationships`)}
                                                    sx={{ textTransform: 'none' }}
                                                >
                                                    {t('Relationships')}
                                                </Button>
                                                <Button
                                                    size="small"
                                                    variant="contained"
                                                    color="secondary"
                                                    startIcon={<SettingsIcon />}
                                                    onClick={() => navigate(`${BASE_PATH}/${mod.table_name}/layout`)}
                                                    sx={{
                                                        textTransform: 'none',
                                                        bgcolor: '#7c3aed',
                                                        '&:hover': { bgcolor: '#6d28d9' }
                                                    }}
                                                >
                                                    {t('Configure Layout')}
                                                </Button>
                                            </Stack>
                                        </TableCell>
                                    </TableRow>
                                ))
                            )}
                        </TableBody>
                    </Table>
                </TableContainer>
            )}
        </Box>
    );

    return (
        <>
            <Snackbar
                open={notification.open}
                autoHideDuration={4000}
                onClose={handleCloseNotification}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            >
                <Alert onClose={handleCloseNotification} severity={notification.severity} sx={{ width: '100%' }}>
                    {notification.message}
                </Alert>
            </Snackbar>

            <Routes>
                <Route index element={modulesListView} />
                <Route
                    path="new"
                    element={
                        <ModuleCreator
                            mode="create"
                            initialData={null}
                            onBack={() => navigate(BASE_PATH)}
                            onModuleCreated={handleOnSaveComplete}
                        />
                    }
                />
                <Route
                    path=":tableName/edit"
                    element={
                        <ModuleEditRoute
                            modulesList={modulesList}
                            modulesLoaded={modulesLoaded}
                            onSaveComplete={handleOnSaveComplete}
                            showNotification={showNotification}
                        />
                    }
                />
                <Route
                    path=":tableName/layout"
                    element={
                        <ModuleLayoutRoute
                            modulesList={modulesList}
                            modulesLoaded={modulesLoaded}
                            onSaveComplete={handleLayoutSaveComplete}
                        />
                    }
                />
                <Route
                    path=":tableName/relationships"
                    element={<RelationshipManager modulesList={modulesList} modulesLoaded={modulesLoaded} />}
                />
                <Route path="*" element={<Navigate to={BASE_PATH} replace />} />
            </Routes>
        </>
    );
}

export default ModuleBuilderDashboard;

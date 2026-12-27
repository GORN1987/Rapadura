import React, { useState, useEffect } from 'react';
import {
    Box, Typography, Button, Paper, Table, TableBody,
    TableCell, TableContainer, TableHead, TableRow,
    IconButton, Stack, CircularProgress, Chip, Select,
    MenuItem, FormControl, Dialog, DialogTitle, DialogContent,
    DialogActions, TextField, useMediaQuery
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import AddDashletModal from './AddDashletModal';
import RecordListCard from '../../dynamic-modules/components/record-list/RecordListCard';
import { getBaseType, getListOptionLabel, getRecordPath } from '../../dynamic-modules/utils/fieldTypes';
import { getLabelColumns } from '../../dynamic-modules/utils/relatedRecordLabels';
import useIsMobile from '../../../hooks/useIsMobile';
import api from '../../../api'; // Adjust path to your API utility
import { fieldLabel, moduleLabel, t } from '../../../i18n';

// Half-width toolbar buttons on phones; the text shrinks a little on the narrowest ones
const TOOLBAR_BUTTON_SX = {
    flex: { xs: 1, sm: 'none' },
    whiteSpace: 'nowrap',
    px: { xs: 1, sm: 2 },
    '@media (max-width:359.95px)': { fontSize: '0.7rem', letterSpacing: 0 }
};

// `dragHandleProps` makes the grip icon the drag handle (otherwise the parent decides what drags)
const ModuleDataDashlet = ({ dashlet, onEdit, onDelete, dragHandleProps }) => {
    const isMobile = useIsMobile();
    const [allColumns, setAllColumns] = useState([]);
    const [records, setRecords] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let isMounted = true;
        setLoading(true);

        api.post(`modules/${dashlet.module}/search`, { filters: dashlet.filters || [] })
            .then(res => {
                if (isMounted && res.data && res.data.success) {
                    setAllColumns(res.data.columns || []);
                    setRecords((res.data.rows || []).slice(0, 5));
                }
            })
            .catch(err => console.error(`Error loading dashlet for ${dashlet.module}:`, err))
            .finally(() => { if (isMounted) setLoading(false); });

        return () => { isMounted = false; };
    }, [dashlet.module, JSON.stringify(dashlet.filters)]);

    // Determine displayed columns based on inclusion/exclusion configurations
    const displayColumns = React.useMemo(() => {
        // 1. If explicit excludedColumns exist, filter out those columns from the module schema
        if (dashlet.excludedColumns && dashlet.excludedColumns.length > 0) {
            const excludedSet = new Set(dashlet.excludedColumns);
            return allColumns
                .map(c => c.name)
                .filter(colName => !excludedSet.has(colName));
        }

        // 2. Fall back to the explicitly selected included columns
        return dashlet.selectedColumns || [];
    }, [allColumns, dashlet.selectedColumns, dashlet.excludedColumns]);

    // Phones show each record as a card, titled with the record's name even when that isn't a chosen column
    const cardColumns = displayColumns.map(name => allColumns.find(c => c.name === name) || { name, label: fieldLabel(dashlet.module, name) });
    const formatCell = (name, value) => {
        const column = allColumns.find((c) => c.name === name);
        return column && value && getBaseType(column) === 'list' ? getListOptionLabel(column, value) : String(value ?? '-');
    };
    const nameColumns = React.useMemo(() => getLabelColumns(allColumns), [allColumns]);

    return (
        <Paper 
            variant="outlined" 
            sx={{ 
                height: '100%', 
                display: 'flex', 
                flexDirection: 'column', 
                borderRadius: 2, 
                bgcolor: 'background.paper',
                boxShadow: '0 1px 3px 0 rgba(0, 0, 0, 0.1)'
            }}
        >
            <Box sx={{ 
                p: { xs: 1, sm: 1.5 }, 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'space-between',
                gap: 1,
                borderBottom: (theme) => `1px solid ${theme.palette.divider}`,
                bgcolor: 'surface.subtle'
            }}>
                <Stack direction="row" spacing={{ xs: 0.5, sm: 1 }} sx={{ minWidth: 0, alignItems: 'center' }}>
                    <Box
                        className="drag-handle"
                        {...dragHandleProps}
                        aria-label={dragHandleProps ? t('Move {title}', { title: t(dashlet.title) }) : undefined}
                        sx={{ cursor: 'grab', display: 'flex', color: 'text.secondary', p: dragHandleProps ? 1 : 0 }}
                    >
                        <DragIndicatorIcon />
                    </Box>
                    <Typography fontWeight="700" variant="subtitle1" noWrap title={t(dashlet.title)} sx={{ color: 'text.primary', minWidth: 0 }}>
                        {t(dashlet.title)}
                    </Typography>
                    <Chip label={moduleLabel(dashlet.module)} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.7rem', display: { xs: 'none', sm: 'inline-flex' } }} />
                </Stack>
                <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
                    <IconButton size={isMobile ? 'medium' : 'small'} color="primary" aria-label={t('Edit {title}', { title: t(dashlet.title) })} onClick={() => onEdit(dashlet)}>
                        <EditIcon fontSize="small" />
                    </IconButton>
                    <IconButton size={isMobile ? 'medium' : 'small'} color="error" aria-label={t('Delete {title}', { title: t(dashlet.title) })} onClick={() => onDelete(dashlet.id)}>
                        <DeleteIcon fontSize="small" />
                    </IconButton>
                </Stack>
            </Box>

            <Box sx={{ p: { xs: 1, sm: 1.5 }, flexGrow: 1, overflow: 'auto' }}>
                {loading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress size={28} /></Box>
                ) : records.length === 0 ? (
                    <Typography color="text.secondary" variant="body2" align="center" sx={{ py: 3 }}>
                        {t('No matching records.')}
                    </Typography>
                ) : isMobile ? (
                    <Stack spacing={1}>
                        {records.map((row, idx) => (
                            <RecordListCard
                                key={row.id || idx}
                                columns={cardColumns}
                                row={row}
                                nameColumns={nameColumns}
                                recordPath={getRecordPath(dashlet.module, row.id)}
                            />
                        ))}
                    </Stack>
                ) : (
                    <TableContainer>
                        <Table size="small">
                            <TableHead>
                                <TableRow>
                                    {displayColumns.map(col => (
                                        <TableCell key={col} sx={{ fontWeight: 700, fontSize: '0.75rem' }}>
                                            {fieldLabel(dashlet.module, col).toUpperCase()}
                                        </TableCell>
                                    ))}
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {records.map((row, idx) => (
                                    <TableRow key={row.id || idx} hover>
                                        {displayColumns.map(col => (
                                            <TableCell key={col} sx={{ fontSize: '0.8rem' }}>
                                                {formatCell(col, row[col])}
                                            </TableCell>
                                        ))}
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </TableContainer>
                )}
            </Box>
        </Paper>
    );
};

export default function DashboardHomeView() {
    // One column of dashlets (phones and small tablets): they are reordered up and down, by the grip
    // icon only, so that scrolling with a finger doesn't pick a dashlet up
    const isSingleColumn = useMediaQuery((theme) => theme.breakpoints.down('md'), { noSsr: true });

    const [dashboards, setDashboards] = useState([]);
    const [selectedDashboardId, setSelectedDashboardId] = useState('');
    const [loading, setLoading] = useState(true);

    // Modal States
    const [isDashletModalOpen, setIsDashletModalOpen] = useState(false);
    const [editingDashlet, setEditingDashlet] = useState(null);

    const [isCreateDashboardOpen, setIsCreateDashboardOpen] = useState(false);
    const [newDashboardTitle, setNewDashboardTitle] = useState('');

    useEffect(() => {
        let isMounted = true;

        const loadDashboards = async () => {
            setLoading(true);
            try {
                const res = await api.get('dashboards');
                
                if (isMounted && res.data.success && res.data.dashboards.length > 0) {
                    const fetchedDashboards = res.data.dashboards;
                    setDashboards(fetchedDashboards);

                    // Restore selected dashboard ID from localStorage
                    const savedDashboardId = localStorage.getItem('selectedDashboardId');
                    const exists = fetchedDashboards.some(d => String(d.id) === String(savedDashboardId));

                    if (savedDashboardId && exists) {
                        setSelectedDashboardId(savedDashboardId);
                    } else {
                        // Fallback to first dashboard
                        const defaultId = fetchedDashboards[0].id;
                        setSelectedDashboardId(defaultId);
                        localStorage.setItem('selectedDashboardId', defaultId);
                    }
                }
            } catch (err) {
                if (isMounted) console.error("Failed to load dashboards:", err);
            } finally {
                if (isMounted) setLoading(false);
            }
        };

        loadDashboards();

        return () => {
            isMounted = false;
        };
    }, []);

    // Handle dashboard selection change and persist to localStorage
    const handleDashboardChange = (event) => {
        const id = event.target.value;
        setSelectedDashboardId(id);
        localStorage.setItem('selectedDashboardId', id);
    };

    const currentDashboard = dashboards.find(d => String(d.id) === String(selectedDashboardId));

    const syncCurrentDashboardLayout = (updatedDashlets) => {
        if (!currentDashboard) return;

        setDashboards(prev => prev.map(d => d.id === currentDashboard.id ? { ...d, dashlets: updatedDashlets } : d));

        api.put(`dashboards/${currentDashboard.id}`, { dashlets: updatedDashlets })
            .catch(err => console.error("Failed saving dashboard update:", err));
    };

    const createNewDashboard = async (title) => {
        if (!title) return;
        try {
            const res = await api.post('dashboards', { title, dashlets: [] });
            if (res.data.success) {
                const newDb = { id: res.data.id, title, dashlets: [] };
                setDashboards(prev => [...prev, newDb]);
                setSelectedDashboardId(newDb.id);
                localStorage.setItem('selectedDashboardId', newDb.id);
            }
        } catch (err) {
            console.error("Failed to create dashboard:", err);
        }
    };

    const handleDragEnd = (result) => {
        if (!result.destination || !currentDashboard) return;
        const items = Array.from(currentDashboard.dashlets);
        const [reorderedItem] = items.splice(result.source.index, 1);
        items.splice(result.destination.index, 0, reorderedItem);
        syncCurrentDashboardLayout(items);
    };

    const handleSaveDashlet = (dashletData) => {
        if (!currentDashboard) return;

        const existingIndex = currentDashboard.dashlets.findIndex(d => d.id === dashletData.id);
        let updatedDashlets;

        if (existingIndex > -1) {
            // Update existing dashlet
            updatedDashlets = [...currentDashboard.dashlets];
            updatedDashlets[existingIndex] = dashletData;
        } else {
            // Add new dashlet
            updatedDashlets = [dashletData, ...currentDashboard.dashlets];
        }

        syncCurrentDashboardLayout(updatedDashlets);
        setEditingDashlet(null);
    };

    const handleOpenAddModal = () => {
        setEditingDashlet(null);
        setIsDashletModalOpen(true);
    };

    const handleOpenEditModal = (dashlet) => {
        setEditingDashlet(dashlet);
        setIsDashletModalOpen(true);
    };

    const handleDeleteDashlet = (id) => {
        if (!currentDashboard) return;
        const updated = currentDashboard.dashlets.filter(d => d.id !== id);
        syncCurrentDashboardLayout(updated);
    };

    if (loading) {
        return <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}><CircularProgress /></Box>;
    }

    return (
        <Box sx={{ p: { xs: 0, sm: 2 } }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: { xs: 1.5, sm: 3 }, flexWrap: 'wrap', gap: { xs: 1, sm: 2 } }}>
                {/* Phones: the dashboard picker takes a line of its own, the two buttons share the next one */}
                <Stack direction="row" useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap', gap: { xs: 1, sm: 2 }, display: { xs: 'contents', sm: 'flex' } }}>
                    <FormControl size="small" sx={{ minWidth: 200, width: { xs: '100%', sm: 'auto' } }}>
                        <Select
                            value={selectedDashboardId}
                            onChange={handleDashboardChange}
                            sx={{ fontWeight: 700, bgcolor: 'background.paper' }}
                        >
                            {dashboards.map(d => (
                                <MenuItem key={d.id} value={d.id}>{t(d.title)}</MenuItem>
                            ))}
                        </Select>
                    </FormControl>

                    <Button
                        variant="outlined"
                        startIcon={<AddIcon />}
                        onClick={() => setIsCreateDashboardOpen(true)}
                        sx={TOOLBAR_BUTTON_SX}
                    >
                        {t('New Dashboard')}
                    </Button>
                </Stack>

                <Button
                    variant="contained"
                    startIcon={<AddIcon />}
                    onClick={handleOpenAddModal}
                    sx={{ ...TOOLBAR_BUTTON_SX, fontWeight: 600, bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' } }}
                >
                    {t('Add Dashlet')}
                </Button>
            </Box>

            {currentDashboard && (
                <DragDropContext onDragEnd={handleDragEnd}>
                    <Droppable droppableId="dashlets-grid" direction={isSingleColumn ? 'vertical' : 'horizontal'}>
                        {(provided) => (
                            <Box
                                {...provided.droppableProps}
                                ref={provided.innerRef}
                                sx={{
                                    display: 'grid',
                                    gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' },
                                    gap: { xs: 1.5, sm: 2.5 }
                                }}
                            >
                                {currentDashboard.dashlets.map((dashlet, index) => (
                                    <Draggable key={dashlet.id} draggableId={dashlet.id} index={index}>
                                        {(draggableProvided) => (
                                            <Box
                                                ref={draggableProvided.innerRef}
                                                {...draggableProvided.draggableProps}
                                                sx={{ minHeight: { xs: 0, sm: 280 } }}
                                            >
                                                <div {...(isSingleColumn ? {} : draggableProvided.dragHandleProps)} style={{ height: '100%' }}>
                                                    <ModuleDataDashlet
                                                        dashlet={dashlet}
                                                        onEdit={handleOpenEditModal}
                                                        onDelete={handleDeleteDashlet}
                                                        dragHandleProps={isSingleColumn ? draggableProvided.dragHandleProps : undefined}
                                                    />
                                                </div>
                                            </Box>
                                        )}
                                    </Draggable>
                                ))}
                                {provided.placeholder}
                            </Box>
                        )}
                    </Droppable>
                </DragDropContext>
            )}

            {/* Create Dashboard Dialog */}
            <Dialog open={isCreateDashboardOpen} onClose={() => setIsCreateDashboardOpen(false)} maxWidth="xs" fullWidth>
                <DialogTitle>{t('Create Dashboard')}</DialogTitle>
                <DialogContent>
                    <TextField
                        autoFocus
                        margin="dense"
                        label={t('Dashboard Title')}
                        fullWidth
                        value={newDashboardTitle}
                        onChange={(e) => setNewDashboardTitle(e.target.value)}
                    />
                </DialogContent>
                <DialogActions sx={{ px: 3, pb: 2 }}>
                    <Button onClick={() => setIsCreateDashboardOpen(false)}>{t('Cancel')}</Button>
                    <Button 
                        variant="contained" 
                        onClick={() => {
                            createNewDashboard(newDashboardTitle);
                            setNewDashboardTitle('');
                            setIsCreateDashboardOpen(false);
                        }}
                        disabled={!newDashboardTitle}
                    >
                        {t('Create')}
                    </Button>
                </DialogActions>
            </Dialog>

            {/* Configurator Modal for Adding or Editing Dashlets */}
            <AddDashletModal
                open={isDashletModalOpen}
                onClose={() => setIsDashletModalOpen(false)}
                onSave={handleSaveDashlet}
                initialData={editingDashlet}
            />
        </Box>
    );
}
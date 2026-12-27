import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
    Box,
    Paper,
    Typography,
    Button,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    TablePagination,
    IconButton,
    CircularProgress,
    Chip,
    TextField,
    MenuItem,
    Select,
    FormControl,
    InputLabel,
    Stack,
    Collapse
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RefreshIcon from '@mui/icons-material/Refresh';
import FilterListIcon from '@mui/icons-material/FilterList';
import ClearIcon from '@mui/icons-material/Clear';
import SearchIcon from '@mui/icons-material/Search';
import BoltIcon from '@mui/icons-material/Bolt';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import RecordDrawer from './RecordDrawer';
import DocumentAiSearch from '../../documents/components/DocumentAiSearch';
import ModuleLogicDialog from '../../admin/components/ModuleLogicDialog';
import { fetchModuleLogic } from '../../admin/api/moduleLogicApi';
import { useCurrentUser } from '../../auth/CurrentUserContext';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import RecordListRow from '../components/record-list/RecordListRow';
import RecordListCard from '../components/record-list/RecordListCard';
import useIsMobile from '../../../hooks/useIsMobile';
import ColumnHeaderRow from '../components/record-list/ColumnHeaderRow';
import ColumnPickerButton from '../components/record-list/ColumnPickerButton';
import ExportCsvButton from '../components/record-list/ExportCsvButton';
import ModuleActionsButton from '../components/module-actions/ModuleActionsButton';
import useListColumns from '../hooks/useListColumns';
import { getLabelColumns } from '../utils/relatedRecordLabels';
import api from '../../../api';
import { fieldLabel, moduleLabel, t } from '../../../i18n';

const OPERATORS = [
    { value: 'equals', get label() { return t('Equals (=)'); } },
    { value: 'contains', get label() { return t('Contains'); } },
    { value: 'starts_with', get label() { return t('Starts with'); } },
    { value: 'ends_with', get label() { return t('Ends with'); } },
    { value: 'gt', get label() { return t('Greater than (>)'); } },
    { value: 'gte', get label() { return t('Greater than or equal (>=)'); } },
    { value: 'lt', get label() { return t('Less than (<)'); } },
    { value: 'lte', get label() { return t('Less than or equal (<=)'); } },
    { value: 'not_equals', get label() { return t('Not equals (!=)'); } }
];

// `basePath` is the list URL (e.g. /modules/contacts); records open at `${basePath}/:recordId`, creation at `${basePath}/new`
const DynamicModuleManager = ({ tableName, basePath, userPermissions = { canEdit: true, canDelete: true } }) => {
    const navigate = useNavigate();
    const location = useLocation();
    const dialogs = useDialogs();
    const isMobile = useIsMobile();
    const { '*': recordParam = '' } = useParams();
    const isCreatingRecord = recordParam === 'new';
    const openRecordId = recordParam && !isCreatingRecord ? recordParam : null;

    // Schema & Data states
    const [columns, setColumns] = useState([]);
    const [records, setRecords] = useState([]);
    const [loading, setLoading] = useState(true);

    // Pagination states
    const [page, setPage] = useState(0);
    const [rowsPerPage, setRowsPerPage] = useState(10);
    const [totalRecords, setTotalRecords] = useState(0);

    // Filter states
    const [showFilters, setShowFilters] = useState(false);
    const [filterColumn, setFilterColumn] = useState('');
    const [filterOperator, setFilterOperator] = useState('equals');
    const [filterValue, setFilterValue] = useState('');
    const [appliedFilters, setAppliedFilters] = useState([]);

    // Record opened from the URL that isn't part of the currently loaded list
    const [fetchedRecord, setFetchedRecord] = useState(null);
    const [recordStatus, setRecordStatus] = useState('idle'); // 'idle' | 'loading' | 'notFound'

    // Record currently being edited inline in the list (only one row at a time)
    const [editingRowId, setEditingRowId] = useState(null);

    // Custom module logic (admins configure it from here when the module has any)
    const isAdmin = Boolean(useCurrentUser()?.is_admin);
    const [logicCount, setLogicCount] = useState(0);
    const [logicOpen, setLogicOpen] = useState(false);

    useEffect(() => {
        if (!isAdmin || !tableName) return undefined;
        let active = true;
        fetchModuleLogic(tableName)
            .then((logic) => { if (active) setLogicCount(logic.length); })
            .catch(() => { if (active) setLogicCount(0); });
        return () => { active = false; };
    }, [isAdmin, tableName]);

    // Normalizer maintaining pre-formatted labels from backend payloads
    const normalizeColumns = (rawColumns) => {
        if (!Array.isArray(rawColumns)) return [];
        
        return rawColumns.map((col, index) => {
            if (typeof col === 'string') {
                return { 
                    name: col, 
                    label: fieldLabel(tableName, col), 
                    type: 'string' 
                };
            }
            
            const fieldName = col.name || col.field || col.column_name || col.key || `col_${index}`;
            const columnLabel = col.headerName || col.label || col.title || col.header || col.displayName || fieldName;
            
            return {
                ...col,
                name: fieldName,
                label: columnLabel,
                type: col.type || col.dataType || 'string'
            };
        });
    };

    // Single unified fetch combining schema, record, and filter payloads
    const fetchData = useCallback(async () => {
        if (!tableName) return;
        setEditingRowId(null);
        setLoading(true);
        try {
            // Build query params including pagination & serialized active filters
            const params = {
                page: page + 1,
                limit: rowsPerPage,
                filters: appliedFilters.length > 0 ? JSON.stringify(appliedFilters) : undefined
            };

            const recordsRes = await api.get(`modules/${tableName}/records`, { params });
            const resData = recordsRes.data || {};

            // Prioritize columns returned from the records payload
            let rawColumns = resData.columns || resData.fields;

            // Fallback to separate schema endpoint if record request lacks structural metadata
            if (!rawColumns || rawColumns.length === 0) {
                try {
                    const schemaRes = await api.get(`modules/${tableName}/schema`);
                    rawColumns = schemaRes.data?.columns || schemaRes.data?.fields || schemaRes.data;
                } catch (schemaErr) {
                    console.warn('Schema endpoint fallback error:', schemaErr);
                }
            }

            const normalizedCols = normalizeColumns(rawColumns);
            setColumns(normalizedCols);

            const rawData = resData.data || resData.rows || resData.records || resData.results || [];
            const totalCount = resData.meta?.totalRows || resData.total || resData.count || rawData.length;

            setRecords(Array.isArray(rawData) ? rawData : []);
            setTotalRecords(Number(totalCount) || 0);

        } catch (error) {
            console.error('Failed to load table details or schema:', error);
        } finally {
            setLoading(false);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tableName, page, rowsPerPage, appliedFilters]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const { visibleColumns, moveColumn, toggleColumn, resetColumns, isCustomized } = useListColumns(tableName, columns);
    const hasFileFields = columns.some((col) => col.type === 'FILE');
    // The record link goes on the best name column among the shown ones
    const nameColumns = useMemo(() => getLabelColumns(visibleColumns), [visibleColumns]);

    const listedRecord = openRecordId ? records.find((r) => String(r?.id) === openRecordId) : null;

    // Load the record by id when its URL is opened directly and it isn't on the current page
    useEffect(() => {
        if (!openRecordId || loading || listedRecord) {
            setFetchedRecord(null);
            setRecordStatus('idle');
            return;
        }

        let cancelled = false;
        setRecordStatus('loading');

        const filters = JSON.stringify([{ column: 'id', operator: 'equals', value: openRecordId }]);
        api.get(`modules/${tableName}/records`, { params: { filters } })
            .then((res) => {
                const rows = res.data?.data || res.data?.rows || [];
                const match = rows.find((r) => String(r?.id) === openRecordId) || null;
                if (cancelled) return;
                setFetchedRecord(match);
                setRecordStatus(match ? 'idle' : 'notFound');
            })
            .catch((error) => {
                console.error('Failed to load record:', error);
                if (!cancelled) setRecordStatus('notFound');
            });

        return () => { cancelled = true; };
    }, [tableName, openRecordId, loading, listedRecord]);

    // Add filter item to list
    const handleAddFilter = () => {
        if (!filterColumn || !filterValue.trim()) return;

        const colObj = columns.find(c => c.name === filterColumn);
        const newFilter = {
            column: filterColumn,
            columnLabel: colObj?.label || filterColumn,
            operator: filterOperator,
            value: filterValue.trim()
        };

        setAppliedFilters(prev => [...prev, newFilter]);
        setFilterValue('');
        setPage(0); // Reset to page 0 on new filter criteria
    };

    // Remove filter item from list
    const handleRemoveFilter = (indexToRemove) => {
        setAppliedFilters(prev => prev.filter((_, idx) => idx !== indexToRemove));
        setPage(0);
    };

    // Clear all filters
    const handleClearAllFilters = () => {
        setAppliedFilters([]);
        setPage(0);
    };

    const handleOpenCreateDrawer = () => navigate(`${basePath}/new`);

    // A record opened from another record's related field goes back to that record when closed
    const isStackedRecord = Boolean(location.state?.fromRecord) && window.history.state?.idx > 0;

    const handleCloseDrawer = () => (isStackedRecord ? navigate(-1) : navigate(basePath));

    const handleDeleteRecord = async (id) => {
        const confirmed = await dialogs.confirm({
            title: t('Delete record?'),
            message: t('Record #{id} will be permanently deleted. This cannot be undone.', { id }),
            confirmText: t('Delete'),
            tone: 'danger'
        });
        if (!confirmed) return;
        try {
            await api.delete(`modules/${tableName}/record/${id}`);
            dialogs.notify(t('Record deleted.'));
            fetchData();
        } catch (error) {
            console.error('Delete operation failed:', error);
            dialogs.alert({ title: t('Couldn\'t delete the record'), message: error.response?.data?.message || t('Failed to delete record.'), tone: 'error' });
        }
    };

    return (
        <Box sx={{ p: { xs: 0, sm: 1, md: 3 }, width: '100%' }}>
            {/* Header Toolbar */}
            <Paper sx={{ p: { xs: 1.5, sm: 2 }, mb: 2, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
                <Box sx={{ minWidth: 0 }}>
                    <Typography variant="h5" sx={{ fontWeight: 600 }}>
                        {tableName ? moduleLabel(tableName) : t('Module Manager')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        {t('Showing total {totalRecords} records ({count} columns defined)', { totalRecords, count: columns.length })}
                    </Typography>
                </Box>

                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                    <Button
                        variant={showFilters ? "contained" : "outlined"}
                        color="secondary"
                        startIcon={<FilterListIcon />}
                        onClick={() => setShowFilters(!showFilters)}
                        sx={{ textTransform: 'none' }}
                    >
                        {appliedFilters.length > 0 ? t('Filters ({count})', { count: appliedFilters.length }) : t('Filters')}
                    </Button>

                    <ColumnPickerButton
                        allColumns={columns}
                        visibleColumns={visibleColumns}
                        isCustomized={isCustomized}
                        onToggleColumn={toggleColumn}
                        onReset={resetColumns}
                    />

                    {/* The records request returns every row matching the filters (paging happens here in the list) */}
                    <ExportCsvButton
                        tableName={tableName}
                        visibleColumns={visibleColumns}
                        allColumns={columns}
                        rows={records}
                    />

                    {/* Special features of the module (server/moduleActions), e.g. Invite Users */}
                    <ModuleActionsButton tableName={tableName} onCompleted={fetchData} />

                    {logicCount > 0 && (
                        <Button
                            variant="outlined"
                            startIcon={<BoltIcon />}
                            onClick={() => setLogicOpen(true)}
                            sx={{ textTransform: 'none' }}
                            title={t('Configure the custom logic of this module')}
                        >
                            {t('Module Logic')}
                        </Button>
                    )}

                    <IconButton onClick={fetchData} color="primary" title={t('Refresh table data')}>
                        <RefreshIcon />
                    </IconButton>

                    {userPermissions.canEdit && (
                        <Button
                            variant="contained"
                            startIcon={<AddIcon />}
                            onClick={handleOpenCreateDrawer}
                            sx={{ bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' }, textTransform: 'none', fontWeight: 600 }}
                        >
                            {t('Create {tableName}', { tableName: tableName ? moduleLabel(tableName) : t('Record') })}
                        </Button>
                    )}
                </Box>
            </Paper>

            {/* AI search of the files in this module's File fields (hidden while AI search isn't set up) */}
            {hasFileFields && <DocumentAiSearch key={tableName} moduleTable={tableName} />}

            {/* Filter Control Section */}
            <Collapse in={showFilters}>
                <Paper sx={{ p: { xs: 1.5, sm: 2 }, mb: { xs: 2, sm: 3 }, bgcolor: 'surface.subtle', border: (theme) => `1px solid ${theme.palette.divider}` }}>
                    <Typography variant="subtitle2" sx={{ mb: 1.5, fontWeight: 600, color: 'text.primary' }}>
                        {t('Filter Records')}
                    </Typography>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} useFlexGap flexWrap="wrap">
                        <FormControl size="small" sx={{ minWidth: 180 }}>
                            <InputLabel>{t('Column')}</InputLabel>
                            <Select
                                value={filterColumn}
                                label={t('Column')}
                                onChange={(e) => setFilterColumn(e.target.value)}
                            >
                                {columns.filter((col) => !col.isVirtual).map((col) => (
                                    <MenuItem key={col.name} value={col.name}>
                                        {col.label}
                                    </MenuItem>
                                ))}
                            </Select>
                        </FormControl>

                        <FormControl size="small" sx={{ minWidth: 180 }}>
                            <InputLabel>{t('Operator')}</InputLabel>
                            <Select
                                value={filterOperator}
                                label={t('Operator')}
                                onChange={(e) => setFilterOperator(e.target.value)}
                            >
                                {OPERATORS.map((op) => (
                                    <MenuItem key={op.value} value={op.value}>
                                        {op.label}
                                    </MenuItem>
                                ))}
                            </Select>
                        </FormControl>

                        <TextField
                            size="small"
                            label={t('Value')}
                            variant="outlined"
                            value={filterValue}
                            onChange={(e) => setFilterValue(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && handleAddFilter()}
                            sx={{ flexGrow: 1, minWidth: { sm: 160 } }}
                        />

                        <Button
                            variant="contained"
                            startIcon={<SearchIcon />}
                            onClick={handleAddFilter}
                            disabled={!filterColumn || !filterValue.trim()}
                            sx={{ textTransform: 'none', height: 40 }}
                        >
                            {t('Apply')}
                        </Button>
                    </Stack>

                    {/* Active Filter Chips */}
                    {appliedFilters.length > 0 && (
                        <Box sx={{ mt: 2, display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                            <Typography variant="caption" sx={{ fontWeight: 600, color: 'text.secondary' }}>
                                {t('Active Filters:')}
                            </Typography>
                            {appliedFilters.map((filter, idx) => {
                                const opLabel = OPERATORS.find(o => o.value === filter.operator)?.label || filter.operator;
                                return (
                                    <Chip
                                        key={idx}
                                        label={`${filter.columnLabel} ${opLabel} "${filter.value}"`}
                                        onDelete={() => handleRemoveFilter(idx)}
                                        size="small"
                                        color="primary"
                                        variant="outlined"
                                    />
                                );
                            })}
                            <Button
                                size="small"
                                color="error"
                                startIcon={<ClearIcon fontSize="small" />}
                                onClick={handleClearAllFilters}
                                sx={{ textTransform: 'none', fontSize: '0.75rem' }}
                            >
                                {t('Clear All')}
                            </Button>
                        </Box>
                    )}
                </Paper>
            </Collapse>

            {/* Main Data: cards on phones, a table everywhere else */}
            {isMobile && (
                <Stack spacing={1.5}>
                    {loading ? (
                        <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
                            <CircularProgress size={32} />
                        </Box>
                    ) : records.length === 0 ? (
                        <Paper sx={{ py: 6, px: 2, textAlign: 'center', color: 'text.secondary' }}>
                            {t('No records found in module {tableName}.', { tableName: moduleLabel(tableName) })}
                        </Paper>
                    ) : (
                        records.map((row, rowIdx) => {
                            const rowId = row?.id ?? row?._id;
                            return (
                                <RecordListCard
                                    key={rowId ?? `row-${rowIdx}`}
                                    columns={visibleColumns}
                                    row={row}
                                    nameColumns={nameColumns}
                                    recordPath={`${basePath}/${rowId}`}
                                    hasDeletePermission={userPermissions.canDelete}
                                    onDelete={() => handleDeleteRecord(rowId)}
                                />
                            );
                        })
                    )}

                    <Paper>
                        <TablePagination
                            rowsPerPageOptions={[5, 10, 25, 50]}
                            component="div"
                            count={totalRecords}
                            rowsPerPage={rowsPerPage}
                            page={page}
                            labelRowsPerPage={t('Per page:')}
                            onPageChange={(e, newPage) => setPage(newPage)}
                            onRowsPerPageChange={(e) => {
                                setRowsPerPage(parseInt(e.target.value, 10));
                                setPage(0);
                            }}
                        />
                    </Paper>
                </Stack>
            )}

            {!isMobile && (
            <Paper sx={{ width: '100%', overflow: 'hidden' }}>
                <TableContainer sx={{ maxHeight: 'calc(100vh - 300px)' }}>
                    <Table stickyHeader size="small">
                        <TableHead>
                            <ColumnHeaderRow columns={visibleColumns} onMoveColumn={moveColumn} />
                        </TableHead>

                        <TableBody>
                            {loading ? (
                                <TableRow>
                                    <TableCell colSpan={Math.max(visibleColumns.length, 1) + 1} align="center" sx={{ py: 6 }}>
                                        <CircularProgress size={32} />
                                    </TableCell>
                                </TableRow>
                            ) : records.length === 0 ? (
                                <TableRow>
                                    <TableCell colSpan={Math.max(visibleColumns.length, 1) + 1} align="center" sx={{ py: 6, color: 'text.secondary' }}>
                                        {t('No records found in module {tableName}.', { tableName: moduleLabel(tableName) })}
                                    </TableCell>
                                </TableRow>
                            ) : (
                                records.map((row, rowIdx) => {
                                    const rowKey = row?.id || row?._id || `row-${rowIdx}`;

                                    if (columns.length === 0) {
                                        return (
                                            <TableRow hover key={rowKey}>
                                                <TableCell colSpan={2} color="text.secondary">
                                                    {JSON.stringify(row)}
                                                </TableCell>
                                            </TableRow>
                                        );
                                    }

                                    const rowId = row?.id ?? row?._id;
                                    return (
                                        <RecordListRow
                                            key={rowKey}
                                            tableName={tableName}
                                            columns={visibleColumns}
                                            row={row}
                                            nameColumns={nameColumns}
                                            recordPath={`${basePath}/${rowId}`}
                                            isEditing={editingRowId !== null && String(rowId) === String(editingRowId)}
                                            hasEditPermission={userPermissions.canEdit}
                                            hasDeletePermission={userPermissions.canDelete}
                                            onEdit={() => setEditingRowId(rowId)}
                                            onCancelEdit={() => setEditingRowId(null)}
                                            onSaved={fetchData}
                                            onDelete={() => handleDeleteRecord(rowId)}
                                        />
                                    );
                                })
                            )}
                        </TableBody>
                    </Table>
                </TableContainer>

                <TablePagination
                    rowsPerPageOptions={[5, 10, 25, 50]}
                    component="div"
                    count={totalRecords}
                    rowsPerPage={rowsPerPage}
                    page={page}
                    onPageChange={(e, newPage) => setPage(newPage)}
                    onRowsPerPageChange={(e) => {
                        setRowsPerPage(parseInt(e.target.value, 10));
                        setPage(0);
                    }}
                />
            </Paper>
            )}

            {/* Record Drawer (driven by the URL) */}
            {recordParam && (
                <RecordDrawer
                    tableName={tableName}
                    columns={columns}
                    recordId={openRecordId}
                    record={isCreatingRecord ? null : (listedRecord || fetchedRecord)}
                    loading={loading || Boolean(openRecordId && !listedRecord && !fetchedRecord && recordStatus !== 'notFound')}
                    notFound={recordStatus === 'notFound'}
                    hasEditPermission={userPermissions.canEdit}
                    stacked={isStackedRecord}
                    onClose={handleCloseDrawer}
                    onRecordChanged={fetchData}
                    onSave={() => {
                        handleCloseDrawer();
                        fetchData();
                    }}
                />
            )}

            {logicCount > 0 && (
                <ModuleLogicDialog
                    open={logicOpen}
                    tableName={tableName}
                    title={t('Module Logic · {tableName}', { tableName: moduleLabel(tableName) })}
                    onClose={() => setLogicOpen(false)}
                />
            )}
        </Box>
    );
};

export default DynamicModuleManager;
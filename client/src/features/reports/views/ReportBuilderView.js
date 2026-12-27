// src/features/reports/views/ReportBuilderView.jsx
import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
    Box, Typography, Paper, Button, Table, TableBody, TableCell, TableHead,
    TableRow, IconButton, Chip, CircularProgress
} from '@mui/material';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import VisibilityIcon from '@mui/icons-material/Visibility';
import BarChartIcon from '@mui/icons-material/BarChart';
import TableRowsIcon from '@mui/icons-material/TableRows';
import ReportDetailsView from './ReportDetailsView';
import ReportWizard from '../components/ReportWizard';
import { collectConditions, toFilterGroup } from '../utils/reportDefinition';
import api from '../../../api';
import { t } from '../../../i18n';

const BASE_PATH = '/reports';

// Maps the sub-path under /reports to a view mode: '' | 'new' | ':id' | ':id/edit'
const parseReportPath = (subPath = '') => {
    const [segment, action] = subPath.split('/');
    if (!segment) return { mode: 'list', reportId: null };
    if (segment === 'new') return { mode: 'create', reportId: null };
    return { mode: action === 'edit' ? 'edit' : 'details', reportId: segment };
};

export default function ReportBuilderView({ dynamicModules = [] }) {
    const navigate = useNavigate();
    const { '*': subPath } = useParams();
    const { mode, reportId } = parseReportPath(subPath);

    const [reports, setReports] = useState([]);
    const [reportsLoaded, setReportsLoaded] = useState(false);
    const selectedReport = reportId ? reports.find((r) => String(r.id) === reportId) || null : null;

    const moduleName = (tableName) =>
        dynamicModules.find((m) => m.table_name === tableName)?.display_name || tableName;

    const fetchReports = async () => {
        try {
            const res = await api.get('/reports');
            if (res.data?.success) setReports(res.data.reports || []);
        } catch (err) {
            console.error('Failed to fetch reports:', err);
        } finally {
            setReportsLoaded(true);
        }
    };

    useEffect(() => {
        fetchReports();
    }, []);

    const handleBackToList = () => navigate(BASE_PATH);

    const handleSaved = () => {
        fetchReports();
        handleBackToList();
    };

    const handleDeleteReport = async (id) => {
        try {
            await api.delete(`/reports/${id}`);
            fetchReports();
        } catch (err) {
            console.error('Failed to delete report:', err);
        }
    };

    if (reportId && !selectedReport) {
        return (
            <Box sx={{ p: { xs: 0, sm: 3 } }}>
                <Button startIcon={<ArrowBackIcon />} onClick={handleBackToList} sx={{ mb: 2 }}>
                    {t('Back to Reports List')}
                </Button>
                <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
                    {reportsLoaded ? (
                        <Typography color="text.secondary">{t('Report "{reportId}" was not found.', { reportId })}</Typography>
                    ) : (
                        <CircularProgress />
                    )}
                </Box>
            </Box>
        );
    }

    if (mode === 'details') {
        return (
            <ReportDetailsView
                report={selectedReport}
                moduleName={moduleName(selectedReport.config?.module || selectedReport.module_name)}
                onBack={handleBackToList}
                onEdit={() => navigate(`${BASE_PATH}/${selectedReport.id}/edit`)}
            />
        );
    }

    if (mode === 'create' || mode === 'edit') {
        return (
            <ReportWizard
                // Remount per route so the wizard state starts from the right report
                key={mode === 'edit' ? `edit-${selectedReport.id}` : 'create'}
                report={mode === 'edit' ? selectedReport : null}
                modules={dynamicModules}
                onCancel={handleBackToList}
                onSaved={handleSaved}
            />
        );
    }

    return (
        <Box sx={{ p: { xs: 0, sm: 3 } }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 3, alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
                <Typography variant="h5" fontWeight="700">{t('Report Builder')}</Typography>
                <Button variant="contained" startIcon={<AddIcon />} onClick={() => navigate(`${BASE_PATH}/new`)}>
                    {t('Create Report')}
                </Button>
            </Box>

            <Paper sx={{ width: '100%', overflowX: 'auto' }}>
                <Table>
                    <TableHead>
                        <TableRow sx={{ bgcolor: 'surface.subtle' }}>
                            <TableCell><strong>{t('Report Name')}</strong></TableCell>
                            <TableCell><strong>{t('Module')}</strong></TableCell>
                            <TableCell><strong>{t('Type')}</strong></TableCell>
                            <TableCell><strong>{t('Columns')}</strong></TableCell>
                            <TableCell><strong>{t('Filters')}</strong></TableCell>
                            <TableCell align="right"><strong>{t('Actions')}</strong></TableCell>
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {reports.length === 0 ? (
                            <TableRow>
                                <TableCell colSpan={6} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                                    {reportsLoaded ? t('No reports found. Click "Create Report" to add one.') : <CircularProgress size={24} />}
                                </TableCell>
                            </TableRow>
                        ) : (
                            reports.map((report) => {
                                const config = report.config || {};
                                const isAggregate = config.type === 'aggregate';
                                return (
                                    <TableRow key={report.id} hover>
                                        <TableCell>{report.name}</TableCell>
                                        <TableCell>{moduleName(config.module || report.module_name)}</TableCell>
                                        <TableCell>
                                            <Chip
                                                icon={isAggregate ? <BarChartIcon fontSize="small" /> : <TableRowsIcon fontSize="small" />}
                                                label={isAggregate ? t('Aggregation') : t('List')}
                                                size="small"
                                                color={isAggregate ? 'secondary' : 'default'}
                                            />
                                        </TableCell>
                                        <TableCell>{(config.columns || []).length}</TableCell>
                                        <TableCell>{collectConditions(toFilterGroup(config.filters)).length}</TableCell>
                                        <TableCell align="right">
                                            <IconButton color="info" onClick={() => navigate(`${BASE_PATH}/${report.id}`)} title={t('Run / View Report')}>
                                                <VisibilityIcon fontSize="small" />
                                            </IconButton>
                                            <IconButton color="primary" onClick={() => navigate(`${BASE_PATH}/${report.id}/edit`)} title={t('Edit Report')}>
                                                <EditIcon fontSize="small" />
                                            </IconButton>
                                            <IconButton color="error" onClick={() => handleDeleteReport(report.id)} title={t('Delete Report')}>
                                                <DeleteIcon fontSize="small" />
                                            </IconButton>
                                        </TableCell>
                                    </TableRow>
                                );
                            })
                        )}
                    </TableBody>
                </Table>
            </Paper>
        </Box>
    );
}

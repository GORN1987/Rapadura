// src/features/reports/views/ReportDetailsView.jsx
import React, { useState, useEffect } from 'react';
import { Box, Typography, Paper, Button, CircularProgress, Chip, Stack, Alert } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import EditIcon from '@mui/icons-material/Edit';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import PrintIcon from '@mui/icons-material/Print';
import { ReportChart, ReportTable } from '../components/ReportResults';
import { optionLabel } from '../utils/reportDefinition';
import { buildCsv, csvFilename, downloadCsv } from '../../../utils/csvExport';
import api from '../../../api';
import { t } from '../../../i18n';

export default function ReportDetailsView({ report, moduleName, onBack, onEdit }) {
    const [result, setResult] = useState({ columns: [], rows: [] });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        const fetchReportData = async () => {
            setLoading(true);
            setError('');
            try {
                const response = await api.get(`/reports/${report.id}/execute`);
                setResult({ columns: response.data.columns || [], rows: response.data.rows || [] });
            } catch (err) {
                setError(err?.response?.data?.message || t('Failed to run this report.'));
            } finally {
                setLoading(false);
            }
        };

        if (report?.id) fetchReportData();
    }, [report?.id]);

    const config = report.config || {};
    const isAggregate = config.type === 'aggregate';
    const { columns, rows } = result;

    const handleExportCSV = () => {
        if (!rows.length) return;
        downloadCsv(csvFilename(report.name || 'report'), buildCsv(columns, rows, (row, col) => optionLabel(col.options, row[col.key])));
    };

    return (
        <Box sx={{ p: { xs: 0, sm: 3 } }}>
            <Box
                sx={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 1.5,
                    mb: 2,
                    '@media print': { display: 'none' }
                }}
            >
                <Button startIcon={<ArrowBackIcon />} onClick={onBack}>
                    {t('Back to Reports')}
                </Button>

                <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap">
                    <Button variant="outlined" startIcon={<EditIcon />} onClick={onEdit}>
                        {t('Edit')}
                    </Button>
                    <Button
                        variant="outlined"
                        startIcon={<FileDownloadIcon />}
                        onClick={handleExportCSV}
                        disabled={loading || rows.length === 0}
                    >
                        {t('Export CSV')}
                    </Button>
                    <Button
                        variant="contained"
                        startIcon={<PrintIcon />}
                        onClick={() => window.print()}
                        disabled={loading || rows.length === 0}
                    >
                        {t('Print / Save PDF')}
                    </Button>
                </Stack>
            </Box>

            <Paper sx={{ p: { xs: 2, sm: 3 }, mb: 3 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5, mb: 3 }}>
                    <Box>
                        <Typography variant="h5" fontWeight="700">{report.name}</Typography>
                        <Typography variant="body2" color="text.secondary">
                            {t('Module: {moduleName}', { moduleName })}
                        {!loading && !error && ` · ${rows.length === 1 ? t('1 row') : t('{count} rows', { count: rows.length })}`}
                        </Typography>
                    </Box>
                    <Chip label={isAggregate ? t('Aggregation') : t('List')} color={isAggregate ? 'secondary' : 'default'} variant="outlined" />
                </Box>

                {loading && (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
                        <CircularProgress />
                    </Box>
                )}
                {!loading && error && <Alert severity="error">{error}</Alert>}
                {!loading && !error && (
                    <>
                        {isAggregate && <ReportChart chart={config.chart} columns={columns} rows={rows} />}
                        <ReportTable columns={columns} rows={rows} />
                    </>
                )}
            </Paper>
        </Box>
    );
}

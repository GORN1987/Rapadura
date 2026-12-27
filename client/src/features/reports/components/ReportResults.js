import React from 'react';
import { Box, Paper, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { BarChart, LineChart, PieChart } from '@mui/x-charts';
import { formatCellValue } from '../utils/reportDefinition';
import { t } from '../../../i18n';

const groupLabel = (row, groupColumns) =>
    groupColumns.length
        ? groupColumns.map((col) => formatCellValue(row[col.key], col)).join(' / ')
        : t('Total');

export function ReportChart({ chart, columns, rows }) {
    const groupColumns = columns.filter((col) => col.role === 'group');
    const measureColumns = columns.filter((col) => col.role === 'measure');
    if (!chart || chart === 'none' || !measureColumns.length || !rows.length) return null;

    const labels = rows.map((row) => groupLabel(row, groupColumns));
    const series = measureColumns.map((col) => ({
        data: rows.map((row) => Number(row[col.key] || 0)),
        label: col.label
    }));

    return (
        <Paper variant="outlined" sx={{ p: 2, mb: 3, '@media print': { pageBreakInside: 'avoid' } }}>
            <Box sx={{ width: '100%', height: 340 }}>
                {chart === 'bar' && (
                    <BarChart xAxis={[{ scaleType: 'band', data: labels }]} series={series} height={320} />
                )}
                {chart === 'line' && (
                    <LineChart xAxis={[{ scaleType: 'point', data: labels }]} series={series} height={320} />
                )}
                {chart === 'pie' && (
                    <PieChart
                        series={[{
                            data: rows.map((row, index) => ({
                                id: index,
                                value: Number(row[measureColumns[0].key] || 0),
                                label: labels[index]
                            })),
                            innerRadius: 30,
                            outerRadius: 110
                        }]}
                        height={320}
                    />
                )}
            </Box>
        </Paper>
    );
}

export function ReportTable({ columns, rows }) {
    if (!rows.length) {
        return (
            <Typography color="text.secondary" align="center" sx={{ py: 4 }}>
                {t('No records match this report.')}
            </Typography>
        );
    }

    return (
        <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
                <TableHead>
                    <TableRow>
                        {columns.map((col) => (
                            <TableCell key={col.key} align={col.role === 'measure' ? 'right' : 'left'}>
                                <strong>{col.label}</strong>
                            </TableCell>
                        ))}
                    </TableRow>
                </TableHead>
                <TableBody>
                    {rows.map((row, index) => (
                        // eslint-disable-next-line react/no-array-index-key
                        <TableRow key={index} hover>
                            {columns.map((col) => (
                                <TableCell key={col.key} align={col.role === 'measure' ? 'right' : 'left'}>
                                    {formatCellValue(row[col.key], col)}
                                </TableCell>
                            ))}
                        </TableRow>
                    ))}
                </TableBody>
            </Table>
        </Box>
    );
}


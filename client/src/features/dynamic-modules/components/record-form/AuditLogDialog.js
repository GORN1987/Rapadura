import React, { useEffect, useMemo, useState } from 'react';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
    Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography
} from '@mui/material';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import { fetchRecordAudit } from '../../api/moduleRecordsApi';
import { getBaseType } from '../../utils/fieldTypes';
import FieldDisplayValue from './FieldDisplayValue';
import { fieldLabel, formatDateTimeLong, t } from '../../../../i18n';

const DATE_TYPES = ['datetime', 'date', 'timestamp'];


const formatDateTime = (value) => {
    const date = new Date(value);
    return isNaN(date.getTime()) ? String(value) : formatDateTimeLong(date);
};

// Renders a logged value the same way the record form shows it (linked record chips, Yes / No...)
const AuditValue = ({ col, value }) => {
    if (value !== null && value !== undefined && DATE_TYPES.includes(getBaseType(col))) {
        return formatDateTime(value);
    }
    return <FieldDisplayValue col={col} value={value} />;
};

/**
 * Change history of a record's audited fields: who changed which field, when, and from / to what.
 */
export default function AuditLogDialog({ open, onClose, tableName, recordId, columns = [] }) {
    const [state, setState] = useState({ loading: true, error: '', entries: [], auditedFields: [] });

    const columnsByName = useMemo(
        () => new Map(columns.map((col) => [String(col.name).toLowerCase(), col])),
        [columns]
    );

    useEffect(() => {
        if (!open) return undefined;
        let cancelled = false;
        setState((prev) => ({ ...prev, loading: true, error: '' }));

        fetchRecordAudit(tableName, recordId)
            .then(({ entries, auditedFields }) => {
                if (!cancelled) setState({ loading: false, error: '', entries, auditedFields });
            })
            .catch((err) => {
                if (!cancelled) {
                    setState({ loading: false, error: err.response?.data?.message || t('Failed to load the audit log.'), entries: [], auditedFields: [] });
                }
            });

        return () => { cancelled = true; };
    }, [open, tableName, recordId]);

    const getColumn = (fieldName) => columnsByName.get(String(fieldName).toLowerCase()) || { name: fieldName, type: 'VARCHAR(255)' };
    const getLabel = (fieldName) => {
        const col = columnsByName.get(String(fieldName).toLowerCase());
        return col?.label || col?.displayName || fieldLabel('', fieldName);
    };

    const { loading, error, entries, auditedFields } = state;

    return (
        <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>
                {t('Audit Log')}
                <Typography variant="body2" color="text.secondary">
                    {auditedFields.length > 0
                        ? t('Record #{recordId} · Audited fields: {auditedFields}', { recordId, auditedFields: auditedFields.map(getLabel).join(', ') })
                        : t('Record #{recordId}', { recordId })}
                </Typography>
            </DialogTitle>
            <DialogContent dividers sx={{ p: 0 }}>
                {loading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
                        <CircularProgress size={28} />
                    </Box>
                ) : error ? (
                    <Alert severity="error" sx={{ m: 2 }}>{error}</Alert>
                ) : entries.length === 0 ? (
                    <Box sx={{ p: 4, textAlign: 'center' }}>
                        <Typography color="text.secondary">
                            {auditedFields.length === 0
                                ? t('No fields of this module are audited. Enable "Audit" on fields in the Module Builder to track their changes.')
                                : t('No changes have been recorded for this record yet.')}
                        </Typography>
                    </Box>
                ) : (
                    <TableContainer>
                        <Table size="small" stickyHeader>
                            <TableHead>
                                <TableRow>
                                    <TableCell sx={{ fontWeight: 600 }}>{t('Date')}</TableCell>
                                    <TableCell sx={{ fontWeight: 600 }}>{t('Field')}</TableCell>
                                    <TableCell sx={{ fontWeight: 600 }}>{t('Change')}</TableCell>
                                    <TableCell sx={{ fontWeight: 600 }}>{t('Changed By')}</TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {entries.map((entry) => {
                                    const col = getColumn(entry.fieldName);
                                    return (
                                        <TableRow key={entry.id} hover>
                                            <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(entry.changedAt)}</TableCell>
                                            <TableCell sx={{ fontWeight: 500 }}>{getLabel(entry.fieldName)}</TableCell>
                                            <TableCell>
                                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', wordBreak: 'break-word' }}>
                                                    <Box sx={{ color: 'text.secondary' }}><AuditValue col={col} value={entry.oldValue} /></Box>
                                                    <ArrowForwardIcon sx={{ fontSize: 16, color: 'text.disabled' }} />
                                                    <Box><AuditValue col={col} value={entry.newValue} /></Box>
                                                </Box>
                                            </TableCell>
                                            <TableCell>{entry.changedBy?.name || t('System')}</TableCell>
                                        </TableRow>
                                    );
                                })}
                            </TableBody>
                        </Table>
                    </TableContainer>
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} sx={{ textTransform: 'none' }}>{t('Close')}</Button>
            </DialogActions>
        </Dialog>
    );
}

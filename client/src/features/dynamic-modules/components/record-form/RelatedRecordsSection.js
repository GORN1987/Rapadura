import React, { useState, useEffect, useCallback } from 'react';
import useOpenRelatedRecord from '../../hooks/useOpenRelatedRecord';
import {
    Alert, Box, Button, Chip, CircularProgress, Collapse, IconButton, Paper,
    Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tooltip, Typography
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import AddLinkIcon from '@mui/icons-material/AddLink';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import RelationshipPickerModal from '../../../../components/ui/RelationshipPickerModal';
import {
    fetchRecordSubpanels, fetchSubpanelRecords, linkSubpanelRecord, unlinkSubpanelRecord
} from '../../api/moduleRecordsApi';
import { formatTeamNames, isBooleanField, isTeamsField } from '../../utils/fieldTypes';
import { useDialogs } from '../../../../components/ui/dialogs/DialogProvider';
import { fieldLabel, t } from '../../../../i18n';

const ACCENT = 'primary.main';
const PREVIEW_COLUMN_COUNT = 4;
const LABEL_KEYWORDS = ['name', 'title', 'label', 'email', 'subject', 'display'];
const HIDDEN_COLUMNS = ['id', 'created_at', 'updated_at', 'date_entered', 'date_modified'];
const TYPE_LABELS = { one_to_one: '1:1', one_to_many: '1:N', many_to_many: 'N:M' };

// Automatic columns: the most descriptive ones first (name, title...), skipping the link field itself
const pickPreviewColumns = (columns, linkField) => {
    const candidates = columns.filter((col) => {
        const name = String(col.name || '').toLowerCase();
        return name && !HIDDEN_COLUMNS.includes(name) && name !== String(linkField || '').toLowerCase();
    });
    const isLabelColumn = (col) => LABEL_KEYWORDS.some((kw) => col.name.toLowerCase().includes(kw));

    return [
        ...candidates.filter(isLabelColumn),
        ...candidates.filter((col) => !isLabelColumn(col))
    ].slice(0, PREVIEW_COLUMN_COUNT);
};

// Columns chosen in the relationship settings win; otherwise fall back to the automatic choice
const resolveColumns = (subpanel, columns) => {
    if (subpanel.columns?.length) {
        const byName = new Map(columns.map((col) => [col.name, col]));
        const configured = subpanel.columns.map((name) => byName.get(name)).filter(Boolean);
        if (configured.length) return configured.filter((col) => col.name !== 'id');
    }
    return pickPreviewColumns(columns, subpanel.fkField);
};

const formatCellValue = (col, value) => {
    if (isTeamsField(col)) return formatTeamNames(value) || '—';
    if (isBooleanField(col)) return value ? t('Yes') : t('No');
    if (value === null || value === undefined || value === '') return '—';
    return String(value);
};

/**
 * One subpanel: the records linked to the open record through one relationship.
 */
function RelationshipSubpanel({ tableName, recordId, subpanel, hasEditPermission }) {
    const { targetTable, targetDisplayName, type, fkField, isRequired, isReadOnly } = subpanel;
    const openRelatedRecord = useOpenRelatedRecord();

    const [rows, setRows] = useState([]);
    const [columns, setColumns] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [pickerOpen, setPickerOpen] = useState(false);
    const [busyId, setBusyId] = useState(null);
    const [expanded, setExpanded] = useState(true);
    const dialogs = useDialogs();

    // Required link fields can't be cleared (the column is NOT NULL); read-only ones can't be changed at all
    const canRelate = hasEditPermission && !isReadOnly;
    const canUnlink = canRelate && !isRequired;

    const loadRows = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const result = await fetchSubpanelRecords(tableName, recordId, subpanel);
            setRows(result.rows);
            setColumns(resolveColumns(subpanel, result.columns));
        } catch (err) {
            console.error(`Failed loading related ${targetTable} records:`, err);
            setError(err.response?.status === 403
                ? t('You don\'t have access to {targetDisplayName}.', { targetDisplayName })
                : err.response?.data?.message || t('Failed to load related records.'));
        } finally {
            setLoading(false);
        }
    }, [tableName, recordId, subpanel, targetTable, targetDisplayName]);

    useEffect(() => { loadRows(); }, [loadRows]);

    const runLinkAction = async (targetId, action) => {
        setBusyId(targetId);
        try {
            await action(tableName, recordId, subpanel, targetId);
            await loadRows();
        } catch (err) {
            console.error('Failed updating relationship:', err);
            dialogs.alert({
                title: t('Couldn\'t update the relationship'),
                message: err.response?.data?.message || t('Failed to update relationship.'),
                tone: 'error'
            });
        } finally {
            setBusyId(null);
        }
    };

    const handleOpenPicker = async () => {
        if (type === 'one_to_one' && rows.length > 0) {
            const confirmed = await dialogs.confirm({
                title: t('Replace the related record?'),
                message: t('This record can only be related to one {targetDisplayName} record. Choosing another one replaces the current link.', { targetDisplayName }),
                confirmText: t('Choose Another'),
                tone: 'warning'
            });
            if (!confirmed) return;
        }
        setPickerOpen(true);
    };

    const handleSelectRecord = (record) => {
        setPickerOpen(false);
        if (record) runLinkAction(record.id, linkSubpanelRecord);
    };

    const handleUnlink = async (row) => {
        const confirmed = await dialogs.confirm({
            title: t('Remove the relationship?'),
            message: t('The link with {targetDisplayName} #{id} will be removed. The record itself is not deleted.', { targetDisplayName, id: row.id }),
            confirmText: t('Remove'),
            tone: 'danger'
        });
        if (confirmed) runLinkAction(row.id, unlinkSubpanelRecord);
    };

    return (
        <Paper variant="outlined" sx={{ borderColor: 'divider', borderRadius: '8px', overflow: 'hidden', mb: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, py: 0.75, bgcolor: 'surface.subtle' }}>
                <IconButton
                    size="small"
                    aria-label={expanded ? t('Collapse panel') : t('Expand panel')}
                    onClick={() => setExpanded((prev) => !prev)}
                >
                    <ExpandMoreIcon
                        fontSize="small"
                        sx={{ transform: expanded ? 'rotate(0deg)' : 'rotate(-90deg)', transition: 'transform 0.2s' }}
                    />
                </IconButton>
                <Typography sx={{ fontWeight: 600, fontSize: '0.9rem' }} noWrap>
                    {targetDisplayName}
                </Typography>
                <Chip label={loading ? '…' : rows.length} size="small" sx={{ height: 20, fontWeight: 600 }} />
                <Chip label={TYPE_LABELS[type] || type} size="small" variant="outlined" sx={{ height: 20, fontSize: 11 }} />
                {fkField && (
                    <Typography variant="caption" color="text.secondary" noWrap>
                        {t('via {fkField}', { fkField: fieldLabel('', fkField) })}
                    </Typography>
                )}
                <Box sx={{ flex: 1 }} />
                {canRelate && (
                    <Button
                        size="small"
                        variant="outlined"
                        startIcon={<AddLinkIcon />}
                        onClick={handleOpenPicker}
                        sx={{ textTransform: 'none', fontWeight: 600, borderColor: ACCENT, color: ACCENT, flexShrink: 0 }}
                    >
                        {t('Relate')}
                    </Button>
                )}
            </Box>

            <Collapse in={expanded} sx={{ borderTop: (theme) => `1px solid ${theme.palette.divider}` }}>
                {loading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
                        <CircularProgress size={22} />
                    </Box>
                ) : error ? (
                    <Alert severity="warning" sx={{ m: 2 }}>{error}</Alert>
                ) : rows.length === 0 ? (
                    <Typography variant="body2" color="text.secondary" align="center" sx={{ py: 3 }}>
                        {t('No related {targetDisplayName} records.', { targetDisplayName })}
                    </Typography>
                ) : (
                    <TableContainer sx={{ maxHeight: 320 }}>
                        <Table size="small" stickyHeader>
                            <TableHead>
                                <TableRow>
                                    <TableCell sx={{ fontWeight: 700, bgcolor: 'surface.muted', width: 70 }}>{t('ID')}</TableCell>
                                    {columns.map((col) => (
                                        <TableCell key={col.name} sx={{ fontWeight: 700, bgcolor: 'surface.muted' }}>
                                            {fieldLabel(targetTable, col.name)}
                                        </TableCell>
                                    ))}
                                    <TableCell align="right" sx={{ fontWeight: 700, bgcolor: 'surface.muted', width: 100 }}>
                                        {t('Actions')}
                                    </TableCell>
                                </TableRow>
                            </TableHead>
                            <TableBody>
                                {rows.map((row) => (
                                    <TableRow key={row.id} hover>
                                        <TableCell sx={{ fontWeight: 500 }}>#{row.id}</TableCell>
                                        {columns.map((col) => (
                                            <TableCell key={col.name}>{formatCellValue(col, row[col.name])}</TableCell>
                                        ))}
                                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                                            {busyId === row.id ? (
                                                <CircularProgress size={18} sx={{ mr: 1 }} />
                                            ) : (
                                                <>
                                                    <Tooltip title={t('Open record')}>
                                                        <IconButton size="small" color="primary" onClick={() => openRelatedRecord(targetTable, row.id)}>
                                                            <OpenInNewIcon fontSize="small" />
                                                        </IconButton>
                                                    </Tooltip>
                                                    {canRelate && (
                                                        <Tooltip title={canUnlink ? t('Remove relationship') : t('This relationship is required and cannot be removed')}>
                                                            <span>
                                                                <IconButton size="small" color="error" disabled={!canUnlink} onClick={() => handleUnlink(row)}>
                                                                    <LinkOffIcon fontSize="small" />
                                                                </IconButton>
                                                            </span>
                                                        </Tooltip>
                                                    )}
                                                </>
                                            )}
                                        </TableCell>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                    </TableContainer>
                )}
            </Collapse>

            {pickerOpen && (
                <RelationshipPickerModal
                    open
                    tableName={targetTable}
                    excludeIds={rows.map((row) => row.id)}
                    onClose={() => setPickerOpen(false)}
                    onSelectRecord={handleSelectRecord}
                />
            )}
        </Paper>
    );
}

/**
 * "Related Records" section of an open record: one subpanel per relationship configured
 * (in Module Builder → Relationships) to be shown on this module's records.
 */
export default function RelatedRecordsSection({ tableName, recordId, hasEditPermission }) {
    const [subpanels, setSubpanels] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let active = true;
        setLoading(true);

        fetchRecordSubpanels(tableName)
            .then((result) => { if (active) setSubpanels(result.filter((panel) => panel.visible)); })
            .catch((err) => console.error(`Failed loading relationships for ${tableName}:`, err))
            .finally(() => { if (active) setLoading(false); });

        return () => { active = false; };
    }, [tableName]);

    if (loading || subpanels.length === 0) return null;

    return (
        <Box sx={{ mt: 4 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>
                {t('Related Records')}
            </Typography>
            {subpanels.map((subpanel) => (
                <RelationshipSubpanel
                    key={subpanel.key}
                    tableName={tableName}
                    recordId={recordId}
                    subpanel={subpanel}
                    hasEditPermission={hasEditPermission}
                />
            ))}
        </Box>
    );
}

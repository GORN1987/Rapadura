import React, { useState } from 'react';
import { Button, CircularProgress, ListItemText, Menu, MenuItem, Tooltip } from '@mui/material';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import { exportModuleCsv, getExportableColumns } from '../../utils/moduleCsvExport';
import { useDialogs } from '../../../../components/ui/dialogs/DialogProvider';
import { t } from '../../../../i18n';

/**
 * "Export CSV" menu of a module list: every record matching the current filters,
 * with either the columns shown in the list (in their order) or all of the module's fields.
 */
export default function ExportCsvButton({ tableName, visibleColumns, allColumns, rows }) {
    const [anchor, setAnchor] = useState(null);
    const [exporting, setExporting] = useState(false);
    const dialogs = useDialogs();

    const visibleCount = getExportableColumns(visibleColumns).length;
    const allCount = getExportableColumns(allColumns).length;
    const recordLabel = rows.length === 1 ? t('{count} record', { count: rows.length }) : t('{count} records', { count: rows.length });

    const handleExport = async (columns) => {
        setAnchor(null);
        setExporting(true);
        try {
            await exportModuleCsv({ tableName, columns, rows });
        } catch (err) {
            console.error('CSV export failed:', err);
            dialogs.alert({ title: t('Export failed'), message: t('The CSV export failed. Please try again.'), tone: 'error' });
        } finally {
            setExporting(false);
        }
    };

    const button = (
        <Button
            variant="outlined"
            color="inherit"
            startIcon={exporting ? <CircularProgress size={16} color="inherit" /> : <FileDownloadIcon />}
            onClick={(e) => setAnchor(e.currentTarget)}
            disabled={exporting || rows.length === 0}
            aria-haspopup="menu"
            sx={{ textTransform: 'none', color: 'text.secondary', borderColor: 'divider' }}
        >
            {t('Export CSV')}
        </Button>
    );

    return (
        <>
            {rows.length === 0 ? (
                <Tooltip title={t('No records to export')}><span>{button}</span></Tooltip>
            ) : button}
            <Menu
                anchorEl={anchor}
                open={Boolean(anchor)}
                onClose={() => setAnchor(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            >
                <MenuItem onClick={() => handleExport(visibleColumns)}>
                    <ListItemText
                        primary={t('Columns shown in the list')}
                        secondary={visibleCount === 1 ? t('{recordLabel} · {visibleCount} column', { recordLabel, visibleCount }) : t('{recordLabel} · {visibleCount} columns', { recordLabel, visibleCount })}
                    />
                </MenuItem>
                <MenuItem onClick={() => handleExport(allColumns)}>
                    <ListItemText
                        primary={t('All fields')}
                        secondary={allCount === 1 ? t('{recordLabel} · {allCount} column', { recordLabel, allCount }) : t('{recordLabel} · {allCount} columns', { recordLabel, allCount })}
                    />
                </MenuItem>
            </Menu>
        </>
    );
}

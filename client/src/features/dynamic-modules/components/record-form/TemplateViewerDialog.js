import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import PrintIcon from '@mui/icons-material/Print';
import { renderRecordTemplate } from '../../api/moduleRecordsApi';
import { t } from '../../../../i18n';

// The template is a standalone document: shown in a frame with its own (print-friendly) styles
const documentHtml = (title, body) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${title.replace(/</g, '&lt;')}</title>
<style>
    body { margin: 24px; font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.5; color: #1f2328; background: #fff; }
    img { max-width: 100%; }
    table { border-collapse: collapse; }
    @media print { body { margin: 0; } }
</style></head><body>${body}</body></html>`;

/**
 * Shows `template` ({ id, name }) filled with the values of record `recordId`.
 */
export default function TemplateViewerDialog({ open, tableName, recordId, template, onClose }) {
    const frameRef = useRef(null);
    const [rendered, setRendered] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!open || !template) return undefined;
        let active = true;
        setLoading(true);
        setError('');
        setRendered(null);
        renderRecordTemplate(tableName, recordId, template.id)
            .then((result) => { if (active) setRendered(result); })
            .catch((err) => { if (active) setError(err.response?.data?.message || t('Failed to load the template.')); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [open, tableName, recordId, template]);

    const handlePrint = () => frameRef.current?.contentWindow?.print();

    const title = rendered?.name || template?.name || 'Template';

    return (
        <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" slotProps={{ paper: { sx: { height: '90vh' } } }}>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, pr: 1.5 }}>
                <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</Box>
                <IconButton aria-label="close" onClick={onClose}><CloseIcon /></IconButton>
            </DialogTitle>
            <DialogContent dividers sx={{ p: 0, display: 'flex', flexDirection: 'column', bgcolor: '#ffffff' }}>
                {loading && (
                    <Box sx={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><CircularProgress /></Box>
                )}
                {error && <Alert severity="error" sx={{ m: 2 }}>{error}</Alert>}
                {rendered && (
                    <Box
                        component="iframe"
                        ref={frameRef}
                        title={title}
                        srcDoc={documentHtml(title, rendered.html)}
                        // No scripts from the template; same origin so it can be printed from here
                        sandbox="allow-same-origin allow-modals"
                        sx={{ flex: 1, width: '100%', border: 0 }}
                    />
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} color="inherit" sx={{ textTransform: 'none' }}>{t('Close')}</Button>
                <Button
                    variant="contained"
                    startIcon={<PrintIcon />}
                    onClick={handlePrint}
                    disabled={!rendered}
                    sx={{ textTransform: 'none', fontWeight: 600 }}
                >
                    {t('Print / Save as PDF')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

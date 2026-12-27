import React, { useEffect, useMemo, useState } from 'react';
import {
    Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
    IconButton, Stack, Typography
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import api from '../../../api';
import { formatDateTimeLong, t } from '../../../i18n';

const formatSize = (bytes) => {
    if (!Number.isFinite(bytes)) return '';
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

/*
 * Email HTML is untrusted: it is shown in a sandboxed frame (no scripts, no access to the app or its
 * session). Links open in a new tab. The frame keeps a white page, which is what email HTML expects.
 */
const buildFrameDocument = (html) => `<!doctype html>
<html><head><meta charset="utf-8"><base target="_blank">
<style>
  html, body { margin: 0; background: #ffffff; color: #111827; }
  body { padding: 16px; font: 14px/1.5 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; overflow-wrap: anywhere; }
  img { max-width: 100%; height: auto; }
  table { max-width: 100%; }
  pre { white-space: pre-wrap; }
</style></head><body>${html}</body></html>`;

/**
 * Full view of one email: loads its decoded body (GET /emails/:id/body) when opened.
 */
export default function EmailViewerDialog({ email, onClose }) {
    const [state, setState] = useState({ loading: true, error: '', html: '', text: '', attachments: [] });

    // Loads once per opened email (the list may pass a new object for the same email on re-render)
    const emailId = email?.id;
    useEffect(() => {
        if (!emailId) return undefined;
        let cancelled = false;
        setState({ loading: true, error: '', html: '', text: '', attachments: [] });

        api.get(`emails/${emailId}/body`)
            .then((res) => {
                if (cancelled) return;
                const { html = '', text = '', attachments = [] } = res.data || {};
                setState({ loading: false, error: '', html, text, attachments });
            })
            .catch((err) => {
                if (!cancelled) {
                    setState({ loading: false, error: err.response?.data?.message || t('Failed to load this email.'), html: '', text: '', attachments: [] });
                }
            });

        return () => { cancelled = true; };
    }, [emailId]);

    const frameDocument = useMemo(() => (state.html ? buildFrameDocument(state.html) : ''), [state.html]);

    if (!email) return null;

    const receivedAt = email.received_at ? formatDateTimeLong(email.received_at) : '';
    const { loading, error, text, attachments } = state;

    return (
        <Dialog open onClose={onClose} maxWidth="md" fullWidth scroll="paper" aria-labelledby="email-viewer-title">
            <DialogTitle id="email-viewer-title" sx={{ pr: 6 }}>
                <Typography variant="h6" component="div" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>
                    {email.subject || t('(no subject)')}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                    <strong>{t('From:')}</strong> {email.sender_email || t('Unknown sender')}
                    {receivedAt && <> · {receivedAt}</>}
                </Typography>
                <IconButton aria-label={t('Close')} onClick={onClose} sx={{ position: 'absolute', right: 8, top: 8 }}>
                    <CloseIcon />
                </IconButton>
            </DialogTitle>

            <DialogContent dividers sx={{ p: 0, display: 'flex', flexDirection: 'column' }}>
                {attachments.length > 0 && (
                    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
                        {attachments.map((att, idx) => (
                            <Chip
                                key={`${att.filename}-${idx}`}
                                icon={<AttachFileIcon />}
                                label={att.size ? `${att.filename} · ${formatSize(att.size)}` : `${att.filename}`}
                                size="small"
                                variant="outlined"
                            />
                        ))}
                    </Stack>
                )}

                {loading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', p: 6 }}><CircularProgress size={28} /></Box>
                ) : error ? (
                    <Alert severity="error" sx={{ m: 2 }}>{error}</Alert>
                ) : frameDocument ? (
                    <Box
                        component="iframe"
                        title={t('Email: {subject}', { subject: email.subject || t('no subject') })}
                        srcDoc={frameDocument}
                        sandbox="allow-popups allow-popups-to-escape-sandbox"
                        referrerPolicy="no-referrer"
                        sx={{ border: 0, width: '100%', height: '65vh', bgcolor: '#ffffff', display: 'block' }}
                    />
                ) : (
                    <Typography
                        component="pre"
                        sx={{ m: 0, p: 2, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontFamily: 'inherit', fontSize: 14 }}
                    >
                        {text || t('This email has no content.')}
                    </Typography>
                )}
            </DialogContent>

            <DialogActions>
                <Button onClick={onClose} sx={{ textTransform: 'none' }}>{t('Close')}</Button>
            </DialogActions>
        </Dialog>
    );
}

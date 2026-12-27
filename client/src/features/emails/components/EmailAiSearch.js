import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Alert, Badge, Box, Button, Card, CardActions, CardContent, Chip, CircularProgress, Divider, Drawer, IconButton,
    LinearProgress, MenuItem, Paper, Stack, Tab, Tabs, TextField, Tooltip, Typography
} from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import CloseIcon from '@mui/icons-material/Close';
import CheckIcon from '@mui/icons-material/Check';
import BlockIcon from '@mui/icons-material/Block';
import UndoIcon from '@mui/icons-material/Undo';
import DeleteIcon from '@mui/icons-material/Delete';
import FlagIcon from '@mui/icons-material/Flag';
import StopIcon from '@mui/icons-material/Stop';
import {
    cancelAiSearch, deleteAiSearch, fetchAiSearch, fetchAiSearches, setAiFlagStatus, startAiSearch
} from '../api/emailAiSearchApi';
import { formatDuration, timingText } from '../../../utils/aiSearchTiming';
import { formatDateTimeLong, t } from '../../../i18n';

const POLL_MS = 2500;

const errorMessage = (err, fallback) => err.response?.data?.message || fallback;

const STATUS_LABELS = {
    running: { get label() { return t('Running'); }, color: 'info' },
    completed: { get label() { return t('Completed'); }, color: 'success' },
    cancelled: { get label() { return t('Cancelled'); }, color: 'default' },
    failed: { get label() { return t('Failed'); }, color: 'error' }
};

const FLAG_FILTERS = [
    { value: 'pending', get label() { return t('To review'); } },
    { value: 'confirmed', get label() { return t('Confirmed'); } },
    { value: 'dismissed', get label() { return t('Dismissed'); } },
    { value: 'all', get label() { return t('All'); } }
];

const formatDate = (value) => (value ? formatDateTimeLong(value) : '');

// One flagged email in the review drawer
function FlagCard({ flag, onOpen, onSetStatus, busy }) {
    const { email } = flag;
    return (
        <Card variant="outlined" sx={{ borderRadius: 2, flexShrink: 0, opacity: flag.status === 'dismissed' ? 0.65 : 1 }}>
            <CardContent sx={{ pb: 1 }}>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Typography variant="subtitle2" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>
                        {email.subject || t('(no subject)')}
                    </Typography>
                    {flag.status !== 'pending' && (
                        <Chip
                            size="small"
                            label={flag.status === 'confirmed' ? t('Confirmed') : t('Dismissed')}
                            color={flag.status === 'confirmed' ? 'success' : 'default'}
                        />
                    )}
                </Stack>
                <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
                    {email.sender_email || t('Unknown sender')} · {formatDate(email.received_at)}
                </Typography>
                {flag.reason && (
                    <Stack direction="row" spacing={1} sx={{ mt: 1.25, p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
                        <AutoAwesomeIcon fontSize="small" color="primary" sx={{ mt: '2px' }} />
                        <Typography variant="body2">{flag.reason}</Typography>
                    </Stack>
                )}
            </CardContent>
            <CardActions sx={{ px: 2, pb: 1.5, pt: 0, flexWrap: 'wrap', gap: 0.5 }}>
                <Button size="small" variant="outlined" onClick={() => onOpen(email)} sx={{ textTransform: 'none' }}>
                    {t('Open email')}
                </Button>
                <Box sx={{ flexGrow: 1 }} />
                {flag.status === 'pending' ? (
                    <>
                        <Button
                            size="small" color="success" startIcon={<CheckIcon />} disabled={busy}
                            onClick={() => onSetStatus(flag, 'confirmed')} sx={{ textTransform: 'none' }}
                        >
                            {t('Confirm')}
                        </Button>
                        <Button
                            size="small" color="inherit" startIcon={<BlockIcon />} disabled={busy}
                            onClick={() => onSetStatus(flag, 'dismissed')} sx={{ textTransform: 'none' }}
                        >
                            {t('Dismiss')}
                        </Button>
                    </>
                ) : (
                    <Button
                        size="small" color="inherit" startIcon={<UndoIcon />} disabled={busy}
                        onClick={() => onSetStatus(flag, 'pending')} sx={{ textTransform: 'none' }}
                    >
                        {t('Back to review')}
                    </Button>
                )}
            </CardActions>
        </Card>
    );
}

/**
 * AI search of the emails (Ollama): the request bar above the email list and the drawer where the
 * emails the model flagged as pertinent are reviewed. onFlagsChange receives the flags of the search
 * shown in the drawer, so the list can mark those emails.
 */
export default function EmailAiSearch({ onOpenEmail, onFlagsChange }) {
    const [loaded, setLoaded] = useState(false);
    const [configured, setConfigured] = useState(false);
    const [model, setModel] = useState('');
    const [searches, setSearches] = useState([]);
    const [activeId, setActiveId] = useState(null);
    const [active, setActive] = useState(null); // { search, flags }
    const [query, setQuery] = useState('');
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [filter, setFilter] = useState('pending');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const loadSearches = useCallback(async () => {
        const data = await fetchAiSearches();
        setSearches(data.searches);
        setConfigured(data.configured);
        setModel(data.model);
        return data.searches;
    }, []);

    // Latest search is shown on load (keeps following it if it is still running)
    useEffect(() => {
        loadSearches()
            .then((list) => { if (list.length) setActiveId(list[0].id); })
            .catch((err) => setError(errorMessage(err, t('Failed to load the AI searches.'))))
            .finally(() => setLoaded(true));
    }, [loadSearches]);

    const loadActive = useCallback(async (id) => {
        const data = await fetchAiSearch(id);
        setActive(data);
        return data;
    }, []);

    useEffect(() => {
        if (!activeId) { setActive(null); return; }
        loadActive(activeId).catch((err) => setError(errorMessage(err, t('Failed to load the AI search.'))));
    }, [activeId, loadActive]);

    // Polls the running search for progress and new flags
    const isRunning = active?.search?.status === 'running';
    useEffect(() => {
        if (!isRunning || !activeId) return undefined;
        const timer = setInterval(async () => {
            try {
                const data = await loadActive(activeId);
                if (data.search.status !== 'running') loadSearches();
            } catch (err) {
                setError(errorMessage(err, t('Lost track of the AI search.')));
            }
        }, POLL_MS);
        return () => clearInterval(timer);
    }, [isRunning, activeId, loadActive, loadSearches]);

    useEffect(() => { onFlagsChange?.(active?.flags || []); }, [active, onFlagsChange]);

    const start = async (event) => {
        event?.preventDefault();
        if (!query.trim()) return;
        setBusy(true);
        setError('');
        try {
            const search = await startAiSearch(query.trim());
            await loadSearches();
            setActiveId(search.id);
            setFilter('pending');
            setDrawerOpen(true);
        } catch (err) {
            setError(errorMessage(err, t('Failed to start the AI search.')));
        } finally {
            setBusy(false);
        }
    };

    const cancel = async () => {
        if (!activeId) return;
        try {
            await cancelAiSearch(activeId);
            await loadActive(activeId);
            await loadSearches();
        } catch (err) {
            setError(errorMessage(err, t('Failed to cancel the AI search.')));
        }
    };

    const remove = async () => {
        if (!activeId || !window.confirm(t('Delete this AI search and its flags?'))) return;
        try {
            await deleteAiSearch(activeId);
            const list = await loadSearches();
            setActiveId(list[0]?.id || null);
        } catch (err) {
            setError(errorMessage(err, t('Failed to delete the AI search.')));
        }
    };

    const setFlagStatus = async (flag, status) => {
        setBusy(true);
        // Optimistic: the card moves to its new tab right away
        setActive((prev) => prev && ({ ...prev, flags: prev.flags.map((f) => (f.id === flag.id ? { ...f, status } : f)) }));
        try {
            await setAiFlagStatus(flag.id, status);
            loadSearches();
        } catch (err) {
            setError(errorMessage(err, t('Failed to update the flag.')));
            loadActive(activeId);
        } finally {
            setBusy(false);
        }
    };

    const flags = useMemo(() => active?.flags || [], [active]);
    const pendingCount = flags.filter((f) => f.status === 'pending').length;
    const visibleFlags = filter === 'all' ? flags : flags.filter((f) => f.status === filter);
    const counts = useMemo(() => flags.reduce((acc, f) => ({ ...acc, [f.status]: (acc[f.status] || 0) + 1 }), {}), [flags]);

    if (!loaded) return null;

    const search = active?.search;
    const progress = search?.total ? Math.round((search.processed / search.total) * 100) : 0;

    return (
        <>
            <Paper variant="outlined" sx={{ p: 2, mb: 3, borderRadius: 2 }}>
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
                    <AutoAwesomeIcon color="primary" fontSize="small" />
                    <Typography variant="subtitle1" fontWeight={700}>{t('AI Search')}</Typography>
                    {model && <Chip size="small" variant="outlined" label={model} />}
                </Stack>

                {!configured ? (
                    <Alert severity="info">
                        {t('AI search is not set up yet. An admin must enter the Ollama address and model in Admin → AI Search Settings.')}
                    </Alert>
                ) : (
                    <Box component="form" onSubmit={start}>
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                            <TextField
                                size="small"
                                fullWidth
                                placeholder={t('Describe what you are looking for, e.g. "invoices or payment requests from suppliers"')}
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                disabled={isRunning || busy}
                                inputProps={{ maxLength: 1000 }}
                            />
                            <Button
                                type="submit"
                                variant="contained"
                                startIcon={<AutoAwesomeIcon />}
                                disabled={!query.trim() || isRunning || busy}
                                sx={{ textTransform: 'none', whiteSpace: 'nowrap', flexShrink: 0 }}
                            >
                                {t('Search with AI')}
                            </Button>
                            <Badge badgeContent={pendingCount} color="error" sx={{ flexShrink: 0 }}>
                                <Button
                                    variant="outlined"
                                    startIcon={<FlagIcon />}
                                    onClick={() => setDrawerOpen(true)}
                                    disabled={!searches.length}
                                    sx={{ textTransform: 'none', whiteSpace: 'nowrap', width: '100%' }}
                                >
                                    {t('Flagged emails')}
                                </Button>
                            </Badge>
                        </Stack>
                    </Box>
                )}

                {isRunning && (
                    <Box sx={{ mt: 2 }}>
                        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
                            <Typography variant="body2" color="text.secondary">
                                {t('Reading emails for “{query}” · {processed}/{total} · {flagged} flagged{search}', { query: search.query, processed: search.processed, total: search.total, flagged: search.flagged, search: timingText(search, 'email') && ` · ${timingText(search, 'email')}` })}
                            </Typography>
                            <Button size="small" color="inherit" startIcon={<StopIcon />} onClick={cancel} sx={{ textTransform: 'none' }}>
                                {t('Cancel')}
                            </Button>
                        </Stack>
                        <LinearProgress variant={search.processed ? 'determinate' : 'indeterminate'} value={progress} />
                    </Box>
                )}

                {error && <Alert severity="error" onClose={() => setError('')} sx={{ mt: 2 }}>{error}</Alert>}
            </Paper>

            <Drawer
                anchor="right"
                open={drawerOpen}
                onClose={() => setDrawerOpen(false)}
                PaperProps={{ sx: { width: { xs: '100%', sm: 460 }, display: 'flex', flexDirection: 'column' } }}
            >
                <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, py: 1.5 }}>
                    <FlagIcon color="primary" />
                    <Typography variant="h6" fontWeight={700} sx={{ flexGrow: 1 }}>{t('Flagged for review')}</Typography>
                    <IconButton aria-label={t('Close')} onClick={() => setDrawerOpen(false)}><CloseIcon /></IconButton>
                </Stack>
                <Divider />

                <Box sx={{ px: 2, pt: 2 }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                        <TextField
                            select
                            size="small"
                            fullWidth
                            label={t('Search')}
                            value={activeId || ''}
                            onChange={(e) => setActiveId(Number(e.target.value))}
                        >
                            {searches.map((s) => (
                                <MenuItem key={s.id} value={s.id}>
                                    <Box sx={{ minWidth: 0 }}>
                                        <Typography variant="body2" noWrap>{s.query}</Typography>
                                        <Typography variant="caption" color="text.secondary">
                                            {s.pending ? (s.status !== 'running' && s.durationSeconds != null ? t('{createdAt} · {flagged} flagged · {pending} to review · took {durationSeconds}', { createdAt: formatDate(s.createdAt), flagged: s.flagged, pending: s.pending, durationSeconds: formatDuration(s.durationSeconds) }) : t('{createdAt} · {flagged} flagged · {pending} to review', { createdAt: formatDate(s.createdAt), flagged: s.flagged, pending: s.pending })) : (s.status !== 'running' && s.durationSeconds != null ? t('{createdAt} · {flagged} flagged · took {durationSeconds}', { createdAt: formatDate(s.createdAt), flagged: s.flagged, durationSeconds: formatDuration(s.durationSeconds) }) : t('{createdAt} · {flagged} flagged', { createdAt: formatDate(s.createdAt), flagged: s.flagged }))}
                                        </Typography>
                                    </Box>
                                </MenuItem>
                            ))}
                        </TextField>
                        <Tooltip title={t('Delete this search')}>
                            <span>
                                <IconButton onClick={remove} disabled={!activeId}><DeleteIcon /></IconButton>
                            </span>
                        </Tooltip>
                    </Stack>

                    {search && (
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 1.5 }}>
                            <Chip size="small" label={STATUS_LABELS[search.status]?.label || search.status} color={STATUS_LABELS[search.status]?.color || 'default'} />
                            <Typography variant="caption" color="text.secondary">
                                {search.errors ? t('{processed}/{total} emails read · {flagged} flagged · {errors} not evaluated{search}', { processed: search.processed, total: search.total, flagged: search.flagged, errors: search.errors, search: timingText(search, 'email') && ` · ${timingText(search, 'email')}` }) : t('{processed}/{total} emails read · {flagged} flagged{search}', { processed: search.processed, total: search.total, flagged: search.flagged, search: timingText(search, 'email') && ` · ${timingText(search, 'email')}` })}
                            </Typography>
                            {isRunning && <CircularProgress size={14} />}
                        </Stack>
                    )}
                    {isRunning && <LinearProgress variant={search.processed ? 'determinate' : 'indeterminate'} value={progress} sx={{ mt: 1 }} />}
                    {search?.error && <Alert severity={search.status === 'failed' ? 'error' : 'warning'} sx={{ mt: 1.5 }}>{search.error}</Alert>}

                    <Tabs value={filter} onChange={(e, v) => setFilter(v)} variant="scrollable" sx={{ mt: 1 }}>
                        {FLAG_FILTERS.map((f) => (
                            <Tab
                                key={f.value}
                                value={f.value}
                                label={f.value === 'all' ? `${f.label} (${flags.length})` : `${f.label} (${counts[f.value] || 0})`}
                                sx={{ textTransform: 'none', minWidth: 0 }}
                            />
                        ))}
                    </Tabs>
                </Box>
                <Divider />

                <Stack spacing={1.5} sx={{ p: 2, overflowY: 'auto', flexGrow: 1, minHeight: 0 }}>
                    {visibleFlags.length === 0 ? (
                        <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
                            {isRunning
                                ? t('Pertinent emails will appear here as the model reads them.')
                                : filter === 'pending' ? t('Nothing left to review.') : t('No emails here.')}
                        </Typography>
                    ) : visibleFlags.map((flag) => (
                        <FlagCard key={flag.id} flag={flag} onOpen={onOpenEmail} onSetStatus={setFlagStatus} busy={busy} />
                    ))}
                </Stack>
            </Drawer>
        </>
    );
}

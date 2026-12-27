import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
    Alert, Badge, Box, Button, Card, CardActions, CardContent, Chip, CircularProgress, Divider, Drawer, IconButton,
    LinearProgress, MenuItem, Paper, Stack, Tab, Tabs, TextField, Tooltip, Typography
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import FlagIcon from '@mui/icons-material/Flag';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import CheckIcon from '@mui/icons-material/Check';
import BlockIcon from '@mui/icons-material/Block';
import UndoIcon from '@mui/icons-material/Undo';
import DeleteIcon from '@mui/icons-material/Delete';
import StopIcon from '@mui/icons-material/Stop';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import ImageIcon from '@mui/icons-material/Image';
import DescriptionIcon from '@mui/icons-material/Description';
import {
    cancelDocumentAiSearch, deleteDocumentAiSearch, fetchDocumentAiSearch, fetchDocumentAiSearches,
    setDocumentAiFlagStatus, startDocumentAiSearch
} from '../api/documentAiSearchApi';
import { getUploadedFileUrl } from '../../dynamic-modules/api/moduleRecordsApi';
import { formatDuration, timingText } from '../../../utils/aiSearchTiming';
import { formatDateTimeLong, t } from '../../../i18n';

const POLL_MS = 2500;

const errorMessage = (err, fallback) => err.response?.data?.message || fallback;

const formatDate = (value) => (value ? formatDateTimeLong(value) : '');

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

// How the model read the document
const READ_AS = {
    text: { get label() { return t('Read as text'); }, Icon: DescriptionIcon },
    pages: { get label() { return t('Scanned pages'); }, Icon: PictureAsPdfIcon },
    image: { get label() { return t('Image'); }, Icon: ImageIcon }
};

// System modules live outside /modules
const recordPath = ({ moduleTable, recordId }) => {
    if (moduleTable === 'users') return `/users/${recordId}`;
    if (moduleTable === 'teams') return `/admin/teams/${recordId}`;
    return `/modules/${moduleTable}/${recordId}`;
};

const fileIcon = (flag) => {
    if (flag.readAs === 'image') return ImageIcon;
    return /\.pdf$/i.test(flag.document.fileName) ? PictureAsPdfIcon : DescriptionIcon;
};

// One flagged document
function FlagCard({ flag, onSetStatus, busy, onOpenRecord }) {
    const { document: doc } = flag;
    const FileIcon = fileIcon(flag);
    const readAs = READ_AS[flag.readAs] || READ_AS.text;
    return (
        <Card variant="outlined" sx={{ borderRadius: 2, display: 'flex', flexDirection: 'column', opacity: flag.status === 'dismissed' ? 0.65 : 1 }}>
            <CardContent sx={{ pb: 1, flexGrow: 1 }}>
                <Stack direction="row" spacing={1} alignItems="flex-start">
                    <FileIcon color="action" sx={{ mt: '2px' }} />
                    <Box sx={{ minWidth: 0, flexGrow: 1 }}>
                        <Typography variant="subtitle2" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>
                            {doc.fileName}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
                            {doc.moduleName} · {doc.recordLabel ? `${doc.recordLabel} (#${doc.recordId})` : `#${doc.recordId}`} · {doc.field}
                        </Typography>
                    </Box>
                    {flag.status !== 'pending' && (
                        <Chip
                            size="small"
                            label={flag.status === 'confirmed' ? t('Confirmed') : t('Dismissed')}
                            color={flag.status === 'confirmed' ? 'success' : 'default'}
                        />
                    )}
                </Stack>
                <Chip size="small" variant="outlined" icon={<readAs.Icon />} label={readAs.label} sx={{ mt: 1 }} />
                {flag.reason && (
                    <Stack direction="row" spacing={1} sx={{ mt: 1.25, p: 1, borderRadius: 1, bgcolor: 'action.hover' }}>
                        <AutoAwesomeIcon fontSize="small" color="primary" sx={{ mt: '2px' }} />
                        <Typography variant="body2">{flag.reason}</Typography>
                    </Stack>
                )}
            </CardContent>
            <CardActions sx={{ px: 2, pb: 1.5, pt: 0, flexWrap: 'wrap', gap: 0.5 }}>
                <Button
                    size="small" variant="outlined" startIcon={<OpenInNewIcon />} sx={{ textTransform: 'none' }}
                    component="a" href={getUploadedFileUrl(doc.path)} target="_blank" rel="noopener noreferrer"
                >
                    {t('Open file')}
                </Button>
                <Button size="small" component={RouterLink} to={recordPath(doc)} onClick={onOpenRecord} sx={{ textTransform: 'none' }}>
                    {t('Open record')}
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
 * AI search of the documents (files uploaded to FILE fields of records) through Ollama: the request
 * bar, the progress of the running search and the review of the documents the model flagged.
 *
 * Without `moduleTable` (the Document AI Search page) it searches every module, or the one picked,
 * and the flags are reviewed below the bar. With `moduleTable` (a module's record list) it searches
 * that module's documents only, shows only its searches, and the flags are reviewed in a drawer; it
 * renders nothing there while AI search isn't set up.
 */
export default function DocumentAiSearch({ moduleTable: fixedModule = null }) {
    const inModule = Boolean(fixedModule);
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [info, setInfo] = useState({ configured: false, model: '', visionModel: '', modules: [] });
    const [searches, setSearches] = useState([]);
    const [activeId, setActiveId] = useState(null);
    const [active, setActive] = useState(null); // { search, flags }
    const [query, setQuery] = useState('');
    const [moduleTable, setModuleTable] = useState('');
    const [filter, setFilter] = useState('pending');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const loadSearches = useCallback(async () => {
        const data = await fetchDocumentAiSearches(fixedModule);
        setSearches(data.searches);
        setInfo({ configured: data.configured, model: data.model, visionModel: data.visionModel, modules: data.modules });
        return data.searches;
    }, [fixedModule]);

    useEffect(() => {
        loadSearches()
            .then((list) => { if (list.length) setActiveId(list[0].id); })
            .catch((err) => setError(errorMessage(err, t('Failed to load the document AI searches.'))))
            .finally(() => setLoaded(true));
    }, [loadSearches]);

    const loadActive = useCallback(async (id) => {
        const data = await fetchDocumentAiSearch(id);
        setActive(data);
        return data;
    }, []);

    useEffect(() => {
        if (!activeId) { setActive(null); return; }
        loadActive(activeId).catch((err) => setError(errorMessage(err, t('Failed to load the AI search.'))));
    }, [activeId, loadActive]);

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

    const start = async (event) => {
        event?.preventDefault();
        if (!query.trim()) return;
        setBusy(true);
        setError('');
        try {
            const search = await startDocumentAiSearch(query.trim(), fixedModule || moduleTable);
            await loadSearches();
            setActiveId(search.id);
            setFilter('pending');
            if (inModule) setDrawerOpen(true);
        } catch (err) {
            setError(errorMessage(err, t('Failed to start the AI search.')));
        } finally {
            setBusy(false);
        }
    };

    const cancel = async () => {
        if (!activeId) return;
        try {
            await cancelDocumentAiSearch(activeId);
            await loadActive(activeId);
            await loadSearches();
        } catch (err) {
            setError(errorMessage(err, t('Failed to cancel the AI search.')));
        }
    };

    const remove = async () => {
        if (!activeId || !window.confirm(t('Delete this AI search and its flags?'))) return;
        try {
            await deleteDocumentAiSearch(activeId);
            const list = await loadSearches();
            setActiveId(list[0]?.id || null);
        } catch (err) {
            setError(errorMessage(err, t('Failed to delete the AI search.')));
        }
    };

    const setFlagStatus = async (flag, status) => {
        setBusy(true);
        setActive((prev) => prev && ({ ...prev, flags: prev.flags.map((f) => (f.id === flag.id ? { ...f, status } : f)) }));
        try {
            await setDocumentAiFlagStatus(flag.id, status);
            loadSearches();
        } catch (err) {
            setError(errorMessage(err, t('Failed to update the flag.')));
            loadActive(activeId);
        } finally {
            setBusy(false);
        }
    };

    const flags = useMemo(() => active?.flags || [], [active]);
    const visibleFlags = filter === 'all' ? flags : flags.filter((f) => f.status === filter);
    const counts = useMemo(() => flags.reduce((acc, f) => ({ ...acc, [f.status]: (acc[f.status] || 0) + 1 }), {}), [flags]);
    const pendingCount = counts.pending || 0;
    const totalDocuments = info.modules.reduce((sum, m) => sum + m.documents, 0);

    if (!loaded) {
        return inModule ? null : <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>;
    }
    if (inModule && !info.configured) return null;

    const search = active?.search;
    const progress = search?.total ? Math.round((search.processed / search.total) * 100) : 0;
    const searchedModule = search?.moduleTable && info.modules.find((m) => m.tableName === search.moduleTable);

    const requestPanel = (
        <Paper variant="outlined" sx={{ p: 2, mb: inModule ? 2 : 3, borderRadius: 2 }}>
            <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }} flexWrap="wrap" useFlexGap>
                <AutoAwesomeIcon color="primary" fontSize="small" />
                <Typography variant="subtitle1" fontWeight={700}>{inModule ? t('AI Search of the documents') : t('AI Search')}</Typography>
                {info.model && <Chip size="small" variant="outlined" label={info.model} />}
                {info.visionModel && info.visionModel !== info.model && (
                    <Chip size="small" variant="outlined" icon={<ImageIcon />} label={info.visionModel} />
                )}
            </Stack>

            {!info.configured ? (
                <Alert severity="info">
                    {t('AI search is not set up yet. An admin must enter the Ollama address and model in Admin → AI Search Settings.')}
                </Alert>
            ) : !info.modules.length ? (
                <Alert severity="info">
                    {inModule
                        ? t('No documents to search yet: files uploaded to the File fields of these records will be searchable here.')
                        : t('There are no documents to search yet: files uploaded to the File fields of records you can see will appear here.')}
                </Alert>
            ) : (
                <Box component="form" onSubmit={start}>
                    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
                        <TextField
                            size="small"
                            fullWidth
                            placeholder={t('Describe what you are looking for, e.g. "signed contracts or invoices over 1000 EUR"')}
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            disabled={isRunning || busy}
                            inputProps={{ maxLength: 1000 }}
                        />
                        {!inModule && (
                            <TextField
                                select
                                size="small"
                                label={t('In')}
                                value={moduleTable}
                                onChange={(e) => setModuleTable(e.target.value)}
                                disabled={isRunning || busy}
                                sx={{ minWidth: 220, flexShrink: 0 }}
                                SelectProps={{ displayEmpty: true }}
                                InputLabelProps={{ shrink: true }}
                            >
                                <MenuItem value="">{t('All modules ({totalDocuments} documents)', { totalDocuments })}</MenuItem>
                                {info.modules.map((m) => (
                                    <MenuItem key={m.tableName} value={m.tableName}>{m.displayName} ({m.documents})</MenuItem>
                                ))}
                            </TextField>
                        )}
                        <Button
                            type="submit"
                            variant="contained"
                            startIcon={<AutoAwesomeIcon />}
                            disabled={!query.trim() || isRunning || busy}
                            sx={{ textTransform: 'none', whiteSpace: 'nowrap', flexShrink: 0 }}
                        >
                            {t('Search with AI')}
                        </Button>
                        {inModule && (
                            <Badge badgeContent={pendingCount} color="error" sx={{ flexShrink: 0 }}>
                                <Button
                                    variant="outlined"
                                    startIcon={<FlagIcon />}
                                    onClick={() => setDrawerOpen(true)}
                                    disabled={!searches.length}
                                    sx={{ textTransform: 'none', whiteSpace: 'nowrap', width: '100%' }}
                                >
                                    {t('Flagged documents')}
                                </Button>
                            </Badge>
                        )}
                    </Stack>
                </Box>
            )}

            {isRunning && (
                <Box sx={{ mt: 2 }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
                        <Typography variant="body2" color="text.secondary">
                            {t('Reading documents for “{query}” · {processed}/{total} · {flagged} flagged{search}', { query: search.query, processed: search.processed, total: search.total, flagged: search.flagged, search: timingText(search, 'document') && ` · ${timingText(search, 'document')}` })}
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
    );

    const review = (
        <>
            <Box sx={{ p: 2, pb: 0 }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                    <TextField
                        select
                        size="small"
                        label={t('Search')}
                        value={activeId || ''}
                        onChange={(e) => setActiveId(Number(e.target.value))}
                        sx={{ flexGrow: 1, maxWidth: { sm: 560 } }}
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
                            {search.skipped ? (search.errors ? t('{value}{processed}/{total} documents read · {flagged} flagged · {skipped} skipped · {errors} not evaluated{value2}{search}', { value: searchedModule ? `${searchedModule.displayName} · ` : search.moduleTable ? `${search.moduleTable} · ` : '', processed: search.processed, total: search.total, flagged: search.flagged, skipped: search.skipped, errors: search.errors, value2: search.visionModel ? t(' · pictures read by {visionModel}', { visionModel: search.visionModel }) : '', search: timingText(search, 'document') && ` · ${timingText(search, 'document')}` }) : t('{value}{processed}/{total} documents read · {flagged} flagged · {skipped} skipped{value2}{search}', { value: searchedModule ? `${searchedModule.displayName} · ` : search.moduleTable ? `${search.moduleTable} · ` : '', processed: search.processed, total: search.total, flagged: search.flagged, skipped: search.skipped, value2: search.visionModel ? t(' · pictures read by {visionModel}', { visionModel: search.visionModel }) : '', search: timingText(search, 'document') && ` · ${timingText(search, 'document')}` })) : (search.errors ? t('{value}{processed}/{total} documents read · {flagged} flagged · {errors} not evaluated{value2}{search}', { value: searchedModule ? `${searchedModule.displayName} · ` : search.moduleTable ? `${search.moduleTable} · ` : '', processed: search.processed, total: search.total, flagged: search.flagged, errors: search.errors, value2: search.visionModel ? t(' · pictures read by {visionModel}', { visionModel: search.visionModel }) : '', search: timingText(search, 'document') && ` · ${timingText(search, 'document')}` }) : t('{value}{processed}/{total} documents read · {flagged} flagged{value2}{search}', { value: searchedModule ? `${searchedModule.displayName} · ` : search.moduleTable ? `${search.moduleTable} · ` : '', processed: search.processed, total: search.total, flagged: search.flagged, value2: search.visionModel ? t(' · pictures read by {visionModel}', { visionModel: search.visionModel }) : '', search: timingText(search, 'document') && ` · ${timingText(search, 'document')}` }))}
                        </Typography>
                        {isRunning && <CircularProgress size={14} />}
                    </Stack>
                )}
                {search?.error && (
                    <Alert severity={search.status === 'failed' ? 'error' : 'warning'} sx={{ mt: 1.5 }}>{search.error}</Alert>
                )}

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

            <Box sx={{ p: 2 }}>
                {visibleFlags.length === 0 ? (
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
                        {isRunning
                            ? t('Pertinent documents will appear here as the model reads them.')
                            : filter === 'pending' ? t('Nothing left to review.') : t('No documents here.')}
                    </Typography>
                ) : (
                    <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', md: inModule ? '1fr' : '1fr 1fr' } }}>
                        {visibleFlags.map((flag) => (
                            <FlagCard
                                key={flag.id} flag={flag} onSetStatus={setFlagStatus} busy={busy}
                                onOpenRecord={inModule ? () => setDrawerOpen(false) : undefined}
                            />
                        ))}
                    </Box>
                )}
            </Box>
        </>
    );

    if (inModule) {
        return (
            <>
                {requestPanel}
                <Drawer
                    anchor="right"
                    open={drawerOpen}
                    onClose={() => setDrawerOpen(false)}
                    PaperProps={{ sx: { width: { xs: '100%', sm: 480 }, display: 'flex', flexDirection: 'column' } }}
                >
                    <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, py: 1.5 }}>
                        <FlagIcon color="primary" />
                        <Typography variant="h6" fontWeight={700} sx={{ flexGrow: 1 }}>{t('Flagged for review')}</Typography>
                        <IconButton aria-label={t('Close')} onClick={() => setDrawerOpen(false)}><CloseIcon /></IconButton>
                    </Stack>
                    <Divider />
                    <Box sx={{ overflowY: 'auto', flexGrow: 1, minHeight: 0 }}>{review}</Box>
                </Drawer>
            </>
        );
    }

    return (
        <>
            {requestPanel}
            {searches.length > 0 && <Paper variant="outlined" sx={{ borderRadius: 2 }}>{review}</Paper>}
        </>
    );
}

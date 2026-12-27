// src/features/admin/views/EmailLogsView.js
import React, { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
    Accordion, AccordionDetails, AccordionSummary, Alert, AlertTitle, Box, Button, Chip, CircularProgress, Dialog,
    DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton, MenuItem, Paper, Switch, Table,
    TableBody, TableCell, TableHead, TablePagination, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import NetworkCheckIcon from '@mui/icons-material/NetworkCheck';
import RefreshIcon from '@mui/icons-material/Refresh';
import SettingsIcon from '@mui/icons-material/Settings';
import {
    clearEmailLogs, fetchEmailLogSettings, fetchEmailLogSummary, fetchEmailLogs, runEmailDiagnostics, saveEmailLogSettings
} from '../api/emailLogsApi';
import { formatDateTime } from '../../dynamic-modules/utils/fieldTypes';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import { t } from '../../../i18n';

const LEVELS = [
    { value: 'error', get label() { return t('Error'); }, get plural() { return t('Errors'); }, color: 'error' },
    { value: 'warning', get label() { return t('Warning'); }, get plural() { return t('Warnings'); }, color: 'warning' },
    { value: 'info', get label() { return t('Info'); }, get plural() { return t('Info'); }, color: 'info' }
];
const CATEGORIES = [
    { value: 'outbound', get label() { return t('Outbound (sending)'); } },
    { value: 'exchange', get label() { return t('Exchange (sign-in / tokens)'); } },
    { value: 'inbound', get label() { return t('Inbound (IMAP sync)'); } },
    { value: 'notification', get label() { return t('Notifications'); } }
];
const CHECK_SEVERITY = { error: 'error', warning: 'warning', info: 'info', ok: 'success' };
const EMPTY_FILTERS = { level: '', category: '', search: '', from: '', to: '' };
const SUMMARY_DAYS = 7;

const levelChip = (level) => {
    const option = LEVELS.find((item) => item.value === level);
    return <Chip size="small" color={option?.color || 'default'} label={option?.label || level} />;
};

const categoryLabel = (category) => CATEGORIES.find((item) => item.value === category)?.label.split(' (')[0] || category;

const errorMessage = (err, fallback) => err.response?.data?.message || fallback;

// Checks of the email setup, worst first
function DiagnosticsPanel({ checks, loading, onRun }) {
    const order = ['error', 'warning', 'info', 'ok'];
    const sorted = [...checks].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity));
    const problems = checks.filter((item) => item.severity === 'error' || item.severity === 'warning').length;

    return (
        <Paper sx={{ p: 2, mb: 3 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 2, flexWrap: 'wrap' }}>
                <Box>
                    <Typography variant="h6" fontWeight="700">{t('Diagnostics')}</Typography>
                    <Typography variant="body2" color="text.secondary">
                        {loading ? t('Checking the email setup…') : problems
                            ? t('{problems} problem(s) can keep email from being sent or synced.', { problems })
                            : t('No problem found in the email setup.')}
                    </Typography>
                </Box>
                <Box sx={{ display: 'flex', gap: 1 }}>
                    <Button startIcon={<RefreshIcon />} onClick={() => onRun(false)} disabled={loading}>{t('Check Again')}</Button>
                    <Tooltip title={t('Also connects to every outbound account (SMTP login / Microsoft token). No email is sent.')}>
                        <span>
                            <Button variant="outlined" startIcon={loading ? <CircularProgress size={16} /> : <NetworkCheckIcon />} onClick={() => onRun(true)} disabled={loading}>
                                {t('Test Connections')}
                            </Button>
                        </span>
                    </Tooltip>
                </Box>
            </Box>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {sorted.map((item, index) => (
                    <Alert key={`${item.area}-${item.title}-${index}`} severity={CHECK_SEVERITY[item.severity] || 'info'}>
                        <AlertTitle sx={{ mb: item.detail || item.fix ? 0.5 : 0 }}>
                            <Typography component="span" variant="caption" sx={{ mr: 1, opacity: 0.7, textTransform: 'uppercase' }}>{item.area}</Typography>
                            {item.title}
                        </AlertTitle>
                        {item.detail && <Typography variant="body2">{item.detail}</Typography>}
                        {item.fix && <Typography variant="body2" sx={{ mt: 0.5 }}><strong>{t('Fix:')}</strong> {item.fix}</Typography>}
                    </Alert>
                ))}
            </Box>
        </Paper>
    );
}

// Counts of the last days and the most frequent errors (clicking one filters the log on it)
function SummaryPanel({ summary, onPickError }) {
    if (!summary) return null;
    const total = (level) => summary.counts.filter((row) => row.level === level).reduce((sum, row) => sum + Number(row.count), 0);
    return (
        <Paper sx={{ p: 2, mb: 3 }}>
            <Typography variant="h6" fontWeight="700" sx={{ mb: 1 }}>{t('Last {days} days', { days: summary.days })}</Typography>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 2 }}>
                {LEVELS.map((level) => (
                    <Chip key={level.value} color={level.color} variant="outlined" label={`${level.plural}: ${total(level.value)}`} />
                ))}
                {CATEGORIES.map((category) => {
                    const errors = summary.counts.filter((row) => row.category === category.value && row.level === 'error')
                        .reduce((sum, row) => sum + Number(row.count), 0);
                    return errors ? <Chip key={category.value} size="small" label={t('{value} errors: {errors}', { value: categoryLabel(category.value), errors })} /> : null;
                })}
            </Box>
            {summary.topErrors.length > 0 && (
                <>
                    <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('Most frequent errors')}</Typography>
                    <Box sx={{ overflowX: 'auto' }}>
                    <Table size="small">
                        <TableHead>
                            <TableRow>
                                <TableCell>{t('Error')}</TableCell>
                                <TableCell>{t('Category')}</TableCell>
                                <TableCell align="right">{t('Count')}</TableCell>
                                <TableCell>{t('Last Seen')}</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {summary.topErrors.map((row) => (
                                <TableRow key={`${row.category}-${row.action}-${row.message}`} hover sx={{ cursor: 'pointer' }} onClick={() => onPickError(row)} title={t('Show these entries')}>
                                    <TableCell sx={{ maxWidth: 520 }}>{row.message}</TableCell>
                                    <TableCell>{categoryLabel(row.category)} · {row.action}</TableCell>
                                    <TableCell align="right">{row.count}</TableCell>
                                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(row.lastSeen)}</TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                    </Box>
                </>
            )}
        </Paper>
    );
}

function LogSettingsPanel({ onCleared }) {
    const [settings, setSettings] = useState(null);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState(null);
    const dialogs = useDialogs();

    useEffect(() => {
        fetchEmailLogSettings().then(setSettings).catch((err) => setStatus({ severity: 'error', text: errorMessage(err, t('Failed to load the log settings.')) }));
    }, []);

    const handleSave = async () => {
        setBusy(true);
        setStatus(null);
        try {
            await saveEmailLogSettings(settings);
            setStatus({ severity: 'success', text: t('Log settings saved.') });
        } catch (err) {
            setStatus({ severity: 'error', text: errorMessage(err, t('Failed to save the log settings.')) });
        } finally {
            setBusy(false);
        }
    };

    const handleClear = async () => {
        const confirmed = await dialogs.confirm({
            title: t('Clear the email log?'),
            message: t('Every log entry will be deleted. Diagnostics are not affected.'),
            confirmText: t('Clear Log'),
            tone: 'danger'
        });
        if (!confirmed) return;
        setBusy(true);
        try {
            await clearEmailLogs();
            setStatus({ severity: 'info', text: t('Email log cleared.') });
            onCleared();
        } catch (err) {
            setStatus({ severity: 'error', text: errorMessage(err, t('Failed to clear the log.')) });
        } finally {
            setBusy(false);
        }
    };

    return (
        <Accordion sx={{ mb: 3 }}>
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <SettingsIcon fontSize="small" />
                    <Typography fontWeight="600">{t('Log Settings')}</Typography>
                    {settings && (
                        <Typography variant="body2" color="text.secondary">
                            · {settings.enabled ? settings.minLevel === 'info' ? t('logging everything, kept {retentionDays} days', { retentionDays: settings.retentionDays }) : t('logging level "{level}" and above, kept {retentionDays} days', { level: LEVELS.find((level) => level.value === settings.minLevel)?.label, retentionDays: settings.retentionDays }) : t('logging is off')}
                        </Typography>
                    )}
                </Box>
            </AccordionSummary>
            <AccordionDetails>
                {!settings ? <CircularProgress size={24} /> : (
                    <Grid container spacing={2} alignItems="center">
                        <Grid size={{ xs: 12, sm: 4 }}>
                            <FormControlLabel
                                control={<Switch checked={settings.enabled} onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })} />}
                                label={t('Log email activity')}
                            />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 4 }}>
                            <TextField
                                select
                                fullWidth
                                size="small"
                                label={t('Record')}
                                value={settings.minLevel}
                                onChange={(e) => setSettings({ ...settings, minLevel: e.target.value })}
                                helperText={t('Info also records every email sent and every sync.')}
                            >
                                <MenuItem value="info">{t('Everything (info, warnings, errors)')}</MenuItem>
                                <MenuItem value="warning">{t('Warnings and errors')}</MenuItem>
                                <MenuItem value="error">{t('Errors only')}</MenuItem>
                            </TextField>
                        </Grid>
                        <Grid size={{ xs: 12, sm: 4 }}>
                            <TextField
                                fullWidth
                                size="small"
                                type="number"
                                label={t('Keep entries (days)')}
                                value={settings.retentionDays}
                                onChange={(e) => setSettings({ ...settings, retentionDays: e.target.value })}
                                helperText={t('Older entries are deleted automatically.')}
                            />
                        </Grid>
                        <Grid size={12} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                            <Button color="error" startIcon={<DeleteSweepIcon />} onClick={handleClear} disabled={busy}>{t('Clear Log')}</Button>
                            <Button variant="contained" onClick={handleSave} disabled={busy}>{t('Save Settings')}</Button>
                        </Grid>
                    </Grid>
                )}
                {status && <Alert severity={status.severity} sx={{ mt: 2 }}>{status.text}</Alert>}
            </AccordionDetails>
        </Accordion>
    );
}

// Full entry: message, context and the error as captured (codes, server answer, stack)
function LogDetailsDialog({ entry, onClose }) {
    const json = entry ? JSON.stringify(entry.details, null, 2) : '';
    return (
        <Dialog open={Boolean(entry)} onClose={onClose} maxWidth="md" fullWidth>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                {entry && levelChip(entry.level)}
                <span>{entry && `${categoryLabel(entry.category)} · ${entry.action}`}</span>
            </DialogTitle>
            <DialogContent dividers>
                {entry && (
                    <>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                            {formatDateTime(entry.createdAt)}{entry.accountName ? t(' · Account: {accountName}', { accountName: entry.accountName }) : entry.accountId ? t(' · Account #{accountId} (deleted)', { accountId: entry.accountId }) : ''}
                        </Typography>
                        <Typography sx={{ mb: 2, fontWeight: 600 }}>{entry.message}</Typography>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <Typography variant="subtitle2">{t('Details')}</Typography>
                            <Tooltip title={t('Copy details')}>
                                <IconButton size="small" onClick={() => navigator.clipboard?.writeText(`${entry.message}\n${json}`)}>
                                    <ContentCopyIcon fontSize="small" />
                                </IconButton>
                            </Tooltip>
                        </Box>
                        <Box
                            component="pre"
                            sx={{ m: 0, p: 1.5, bgcolor: 'surface.subtle', borderRadius: 1, fontSize: 12, overflow: 'auto', maxHeight: 420, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                        >
                            {json}
                        </Box>
                    </>
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>{t('Close')}</Button>
            </DialogActions>
        </Dialog>
    );
}

// Admin page of the email log: diagnostics of the setup, recent failures, and every logged entry
export default function EmailLogsView() {
    const [checks, setChecks] = useState([]);
    const [checking, setChecking] = useState(false);
    const [summary, setSummary] = useState(null);
    const [filterInputs, setFilterInputs] = useState(EMPTY_FILTERS);
    const [filters, setFilters] = useState(EMPTY_FILTERS);
    const [page, setPage] = useState(0);
    const [rowsPerPage, setRowsPerPage] = useState(25);
    const [logs, setLogs] = useState([]);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [openEntry, setOpenEntry] = useState(null);

    const runChecks = useCallback(async (live) => {
        setChecking(true);
        try {
            setChecks(await runEmailDiagnostics(live));
        } catch (err) {
            setChecks([{ severity: 'error', area: 'Diagnostics', title: errorMessage(err, t('Failed to run the diagnostics.')) }]);
        } finally {
            setChecking(false);
        }
    }, []);

    const loadLogs = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const active = Object.fromEntries(Object.entries(filters).filter(([, value]) => value));
            // datetime-local values are in the viewer's timezone
            for (const key of ['from', 'to']) {
                if (active[key]) active[key] = new Date(active[key]).toISOString();
            }
            const [result, overview] = await Promise.all([
                fetchEmailLogs({ ...active, page: page + 1, limit: rowsPerPage }),
                fetchEmailLogSummary(SUMMARY_DAYS)
            ]);
            setLogs(result.logs);
            setTotal(result.total);
            setSummary(overview);
        } catch (err) {
            setError(errorMessage(err, t('Failed to load the email log.')));
        } finally {
            setLoading(false);
        }
    }, [filters, page, rowsPerPage]);

    useEffect(() => { runChecks(false); }, [runChecks]);
    useEffect(() => { loadLogs(); }, [loadLogs]);

    const applyFilters = (next) => {
        setFilterInputs(next);
        setFilters(next);
        setPage(0);
    };

    // Live connection tests write their failures to the log
    const handleRunChecks = async (live) => {
        await runChecks(live);
        if (live) loadLogs();
    };

    const setInput = (key) => (e) => setFilterInputs((prev) => ({ ...prev, [key]: e.target.value }));

    return (
        <Box sx={{ p: { xs: 0, sm: 3 } }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3, flexWrap: 'wrap' }}>
                <Box>
                    <Typography variant="h5" fontWeight="700">{t('Email Logs')}</Typography>
                    <Typography variant="body2" color="text.secondary">
                        {t('What happens around email (sending, Microsoft sign-ins, inbox syncs, notifications), to find out why mail isn\'t sent or received.')}
                    </Typography>
                </Box>
                <Button component={RouterLink} to="/admin/settings" variant="outlined">{t('Email Settings')}</Button>
            </Box>

            <DiagnosticsPanel checks={checks} loading={checking} onRun={handleRunChecks} />
            <SummaryPanel summary={summary} onPickError={(row) => applyFilters({ ...EMPTY_FILTERS, level: 'error', category: row.category, search: row.message })} />
            <LogSettingsPanel onCleared={loadLogs} />

            <Paper sx={{ p: 2, mb: 2 }}>
                <Grid container spacing={1.5} alignItems="center">
                    <Grid size={{ xs: 6, md: 2 }}>
                        <TextField select fullWidth size="small" label={t('Level')} value={filterInputs.level} onChange={setInput('level')}>
                            <MenuItem value="">{t('All')}</MenuItem>
                            {LEVELS.map((level) => <MenuItem key={level.value} value={level.value}>{level.label}</MenuItem>)}
                        </TextField>
                    </Grid>
                    <Grid size={{ xs: 6, md: 2 }}>
                        <TextField select fullWidth size="small" label={t('Category')} value={filterInputs.category} onChange={setInput('category')}>
                            <MenuItem value="">{t('All')}</MenuItem>
                            {CATEGORIES.map((category) => <MenuItem key={category.value} value={category.value}>{category.label}</MenuItem>)}
                        </TextField>
                    </Grid>
                    <Grid size={{ xs: 12, md: 3 }}>
                        <TextField
                            fullWidth
                            size="small"
                            label={t('Search')}
                            placeholder={t('Message, address, error code…')}
                            value={filterInputs.search}
                            onChange={setInput('search')}
                            onKeyDown={(e) => { if (e.key === 'Enter') applyFilters(filterInputs); }}
                        />
                    </Grid>
                    <Grid size={{ xs: 6, md: 2 }}>
                        <TextField fullWidth size="small" type="datetime-local" label={t('From')} value={filterInputs.from} onChange={setInput('from')} slotProps={{ inputLabel: { shrink: true } }} />
                    </Grid>
                    <Grid size={{ xs: 6, md: 2 }}>
                        <TextField fullWidth size="small" type="datetime-local" label={t('To')} value={filterInputs.to} onChange={setInput('to')} slotProps={{ inputLabel: { shrink: true } }} />
                    </Grid>
                    <Grid size={{ xs: 12, md: 1 }} sx={{ display: 'flex', gap: 0.5 }}>
                        <Button variant="contained" onClick={() => applyFilters(filterInputs)}>{t('Apply')}</Button>
                    </Grid>
                </Grid>
                <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 1 }}>
                    <Button size="small" onClick={() => applyFilters(EMPTY_FILTERS)}>{t('Clear Filters')}</Button>
                    <Button size="small" startIcon={<RefreshIcon />} onClick={loadLogs}>{t('Refresh')}</Button>
                </Box>
            </Paper>

            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

            <Paper sx={{ width: '100%', overflowX: 'auto' }}>
                <Table size="small">
                    <TableHead>
                        <TableRow sx={{ bgcolor: 'surface.subtle' }}>
                            <TableCell><strong>{t('Time')}</strong></TableCell>
                            <TableCell><strong>{t('Level')}</strong></TableCell>
                            <TableCell><strong>{t('Category')}</strong></TableCell>
                            <TableCell><strong>{t('Message')}</strong></TableCell>
                            <TableCell><strong>{t('Account')}</strong></TableCell>
                        </TableRow>
                    </TableHead>
                    <TableBody>
                        {logs.length === 0 ? (
                            <TableRow>
                                <TableCell colSpan={5} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                                    {loading ? <CircularProgress size={24} /> : t('No log entries match.')}
                                </TableCell>
                            </TableRow>
                        ) : logs.map((entry) => (
                            <TableRow key={entry.id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenEntry(entry)}>
                                <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDateTime(entry.createdAt)}</TableCell>
                                <TableCell>{levelChip(entry.level)}</TableCell>
                                <TableCell sx={{ whiteSpace: 'nowrap' }}>{categoryLabel(entry.category)} · {entry.action}</TableCell>
                                <TableCell sx={{ maxWidth: 560 }}>
                                    <Typography variant="body2" noWrap title={entry.message}>{entry.message}</Typography>
                                </TableCell>
                                <TableCell>{entry.accountName || (entry.accountId ? `#${entry.accountId}` : '—')}</TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
                <TablePagination
                    component="div"
                    count={total}
                    page={page}
                    rowsPerPage={rowsPerPage}
                    rowsPerPageOptions={[25, 50, 100]}
                    onPageChange={(e, next) => setPage(next)}
                    onRowsPerPageChange={(e) => { setRowsPerPage(Number(e.target.value)); setPage(0); }}
                />
            </Paper>

            <LogDetailsDialog entry={openEntry} onClose={() => setOpenEntry(null)} />
        </Box>
    );
}

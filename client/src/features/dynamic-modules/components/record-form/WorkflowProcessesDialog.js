import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
    DialogTitle, IconButton, Tab, Tabs, Tooltip, Typography
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import RefreshIcon from '@mui/icons-material/Refresh';
import { fetchRecordWorkflowRuns } from '../../api/moduleRecordsApi';
import { cancelQueueItem, runQueueItemNow } from '../../../workflows/api/workflowsApi';
import { formatDateTime } from '../../utils/fieldTypes';
import { useCurrentUser } from '../../../auth/CurrentUserContext';
import { useDialogs } from '../../../../components/ui/dialogs/DialogProvider';
import { rich, t } from '../../../../i18n';

/*
 * The workflow processes of a record (Actions › Workflow Processes): the runs in progress (running
 * now, or waiting on a timer or an AI job) and the finished ones, each with the log of its steps.
 * Refreshes itself while something is in progress. Admins can run a waiting step now or cancel it.
 */

const REFRESH_MS = 5000;

const RUN_STATUS = {
    running: { get label() { return t('Running'); }, color: 'info' },
    waiting: { get label() { return t('Waiting'); }, color: 'warning' },
    completed: { get label() { return t('Completed'); }, color: 'success' },
    stopped: { get label() { return t('Stopped'); }, color: 'default' },
    failed: { get label() { return t('Failed'); }, color: 'error' },
    cancelled: { get label() { return t('Cancelled'); }, color: 'default' }
};

const STEP_STATUS = {
    done: { get label() { return t('Done'); }, color: 'success' },
    waiting: { get label() { return t('Queued'); }, color: 'warning' },
    retry: { get label() { return t('Retrying'); }, color: 'warning' },
    skipped: { get label() { return t('Skipped'); }, color: 'default' },
    failed: { get label() { return t('Failed'); }, color: 'error' },
    info: { get label() { return t('Note'); }, color: 'default' }
};

const TRIGGERS = { get create() { return t('record created'); }, get update() { return t('record updated'); } };

// "in 2h 5m" / "any moment now"
const untilText = (date) => {
    const ms = new Date(date).getTime() - Date.now();
    if (Number.isNaN(ms)) return '';
    if (ms <= 0) return t('any moment now');
    const minutes = Math.round(ms / 60000);
    if (minutes < 60) return t('in {minutes} min', { minutes: Math.max(1, minutes) });
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return t('in {hours}h {minutes}m', { hours, minutes: minutes % 60 });
    return t('in {days} days', { days: Math.round(hours / 24) });
};

const duration = (start, end) => {
    const seconds = Math.max(0, Math.round((new Date(end) - new Date(start)) / 1000));
    if (Number.isNaN(seconds)) return '';
    if (seconds < 60) return `${seconds}s`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
    if (seconds < 172800) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
    return t('{days} days', { days: Math.round(seconds / 86400) });
};

function StepLog({ steps }) {
    if (!steps.length) return <Typography variant="body2" color="text.secondary">{t('No steps logged yet.')}</Typography>;
    return (
        <Box component="ol" sx={{ listStyle: 'none', m: 0, p: 0, position: 'relative' }}>
            {steps.map((step, index) => {
                const status = STEP_STATUS[step.status] || STEP_STATUS.info;
                return (
                    // eslint-disable-next-line react/no-array-index-key
                    <Box component="li" key={index} sx={{ display: 'flex', gap: 1.5, pb: 1.5, position: 'relative' }}>
                        {/* Timeline dot and line */}
                        <Box sx={{ position: 'relative', width: 12, flexShrink: 0, display: 'flex', justifyContent: 'center' }}>
                            <Box sx={{ width: 10, height: 10, mt: 0.75, borderRadius: '50%', bgcolor: `${status.color === 'default' ? 'grey' : status.color}.main`, zIndex: 1 }} />
                            {index < steps.length - 1 && <Box sx={{ position: 'absolute', top: 14, bottom: -6, width: 2, bgcolor: 'divider' }} />}
                        </Box>
                        <Box sx={{ minWidth: 0, flex: 1 }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                                <Typography variant="body2" fontWeight={600}>{step.label}</Typography>
                                <Chip size="small" variant="outlined" color={status.color} label={status.label} sx={{ height: 20 }} />
                                <Typography variant="caption" color="text.secondary">{formatDateTime(step.at)}</Typography>
                            </Box>
                            {step.detail && (
                                <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                                    {step.detail}
                                </Typography>
                            )}
                        </Box>
                    </Box>
                );
            })}
        </Box>
    );
}

function RunCard({ run, isAdmin, onQueueAction, defaultExpanded }) {
    const status = RUN_STATUS[run.status] || RUN_STATUS.completed;
    const waiting = run.waitingOn || [];
    return (
        <Accordion defaultExpanded={defaultExpanded} disableGutters variant="outlined" sx={{ '&:before': { display: 'none' }, borderRadius: 2, mb: 1.5, overflow: 'hidden' }}>
            <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', width: '100%', pr: 1 }}>
                    <Chip size="small" color={status.color} label={status.label} icon={run.status === 'running' ? <CircularProgress size={12} color="inherit" /> : undefined} />
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography variant="body2" fontWeight={700} noWrap>{run.workflowName}</Typography>
                        <Typography variant="caption" color="text.secondary">
                            {[
                                t('Started {date}', { date: formatDateTime(run.startedAt) }),
                                TRIGGERS[run.trigger],
                                run.startedBy && t('by {name}', { name: run.startedBy }),
                                run.finishedAt && t('took {duration}', { duration: duration(run.startedAt, run.finishedAt) })
                            ].filter(Boolean).join(' · ')}
                        </Typography>
                    </Box>
                </Box>
            </AccordionSummary>
            <AccordionDetails sx={{ pt: 0 }}>
                {run.error && <Alert severity="error" sx={{ mb: 1.5, py: 0 }}>{run.error}</Alert>}
                {waiting.map((item) => (
                    <Alert
                        key={item.id}
                        severity={item.status === 'failed' ? 'error' : 'warning'}
                        sx={{ mb: 1.5, py: 0, alignItems: 'center' }}
                        action={isAdmin && item.status !== 'running' ? (
                            <Box sx={{ display: 'flex', gap: 0.5 }}>
                                <Button color="inherit" size="small" onClick={() => onQueueAction('run', item)}>{t('Run now')}</Button>
                                <Button color="inherit" size="small" onClick={() => onQueueAction('cancel', item)}>{t('Cancel')}</Button>
                            </Box>
                        ) : undefined}
                    >
                        {item.status === 'running' && rich('Running {step} now…', { step: <strong>{item.label}</strong> })}
                        {item.status === 'pending' && (
                            <>
                                {item.attempts > 0
                                    ? rich('Waiting for {step}: due {date} ({time}) · attempt {attempt} of 3', { step: <strong>{item.label}</strong>, date: formatDateTime(item.runAt), time: untilText(item.runAt), attempt: item.attempts + 1 })
                                    : rich('Waiting for {step}: due {date} ({time})', { step: <strong>{item.label}</strong>, date: formatDateTime(item.runAt), time: untilText(item.runAt) })}
                            </>
                        )}
                        {item.status === 'failed' && rich('{step} failed after {attempts} attempts', { step: <strong>{item.label}</strong>, attempts: item.attempts })}
                        {item.lastError && <Typography variant="caption" display="block">{item.lastError}</Typography>}
                    </Alert>
                ))}
                <StepLog steps={run.steps || []} />
            </AccordionDetails>
        </Accordion>
    );
}

export default function WorkflowProcessesDialog({ open, onClose, tableName, recordId, onRecordChanged }) {
    const dialogs = useDialogs();
    const isAdmin = Boolean(useCurrentUser()?.is_admin);
    const [runs, setRuns] = useState(null);
    const [error, setError] = useState('');
    const [tab, setTab] = useState('inProgress');
    const activeIds = useRef(null);

    const load = useCallback(async () => {
        try {
            const loaded = await fetchRecordWorkflowRuns(tableName, recordId);
            // A process that finished while the dialog is open may have changed the record
            const nowActive = new Set(loaded.inProgress.map((run) => run.id));
            // First load: opens on the finished tab when nothing is in progress
            if (activeIds.current === null) setTab(loaded.inProgress.length || !loaded.finished.length ? 'inProgress' : 'finished');
            if (activeIds.current && [...activeIds.current].some((id) => !nowActive.has(id))) onRecordChanged?.();
            activeIds.current = nowActive;
            setRuns(loaded);
            setError('');
        } catch (err) {
            setError(err.response?.data?.message || t('Failed to load the workflow processes.'));
        }
    }, [tableName, recordId, onRecordChanged]);

    useEffect(() => {
        if (!open) return;
        setRuns(null);
        activeIds.current = null;
        load();
    }, [open, load]);

    // Refreshes while something is in progress
    const hasActive = Boolean(runs?.inProgress.length);
    useEffect(() => {
        if (!open || !hasActive) return undefined;
        const timer = setInterval(load, REFRESH_MS);
        return () => clearInterval(timer);
    }, [open, hasActive, load]);

    const handleQueueAction = async (action, item) => {
        try {
            if (action === 'cancel') {
                if (!(await dialogs.confirm({
                    title: t('Cancel this process?'),
                    message: t('"{label}" and the steps after it won\'t run for this record.', { label: item.label }),
                    confirmText: t('Cancel process'),
                    cancelText: t('Keep'),
                    tone: 'danger'
                }))) return;
                await cancelQueueItem(item.id);
                dialogs.notify(t('Process cancelled.'));
            } else {
                await runQueueItemNow(item.id);
                dialogs.notify(t('It runs at the next queue check (within a few seconds).'), 'info');
            }
            load();
        } catch (err) {
            dialogs.alert({ title: t('Couldn\'t change the process'), message: err.response?.data?.message || t('Failed.'), tone: 'error' });
            load();
        }
    };

    const list = runs ? runs[tab] : [];

    return (
        <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pb: 0 }}>
                <Box sx={{ flex: 1 }}>{t('Workflow Processes')}</Box>
                <Tooltip title={t('Refresh')}><IconButton onClick={load}><RefreshIcon /></IconButton></Tooltip>
            </DialogTitle>
            <Box sx={{ px: 3, borderBottom: 1, borderColor: 'divider' }}>
                <Tabs value={tab} onChange={(e, value) => setTab(value)}>
                    <Tab value="inProgress" label={runs ? t('In progress ({count})', { count: runs.inProgress.length }) : t('In progress')} sx={{ textTransform: 'none' }} />
                    <Tab value="finished" label={runs ? t('Finished ({count})', { count: runs.finished.length }) : t('Finished')} sx={{ textTransform: 'none' }} />
                </Tabs>
            </Box>
            <DialogContent sx={{ minHeight: 280 }}>
                {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
                {!runs && !error && <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress size={28} /></Box>}
                {runs && list.length === 0 && (
                    <Typography color="text.secondary" sx={{ textAlign: 'center', py: 6 }}>
                        {tab === 'inProgress'
                            ? t('No workflow is running or waiting for this record.')
                            : t('No workflow has run for this record yet (history is kept for 90 days).')}
                    </Typography>
                )}
                {runs && list.map((run, index) => (
                    <RunCard
                        key={run.id}
                        run={run}
                        isAdmin={isAdmin}
                        onQueueAction={handleQueueAction}
                        defaultExpanded={tab === 'inProgress' || index === 0}
                    />
                ))}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>{t('Close')}</Button>
            </DialogActions>
        </Dialog>
    );
}

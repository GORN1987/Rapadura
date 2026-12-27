import React, { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
    Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Link, Table, TableBody,
    TableCell, TableHead, TableRow, Tooltip, Typography
} from '@mui/material';
import CancelOutlinedIcon from '@mui/icons-material/CancelOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import RefreshIcon from '@mui/icons-material/Refresh';
import { cancelQueueItem, fetchWorkflowQueue, runQueueItemNow } from '../api/workflowsApi';
import { formatDateTime } from '../../dynamic-modules/utils/fieldTypes';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import { NODE_TYPES } from '../utils/nodeTypes';
import { t } from '../../../i18n';

const SYSTEM_MODULE_PATHS = { users: '/users', teams: '/admin/teams' };
const STATUS_COLORS = { pending: 'info', running: 'warning', failed: 'error' };

// "in 2h 5m" / "due now"
const relative = (date) => {
    const ms = new Date(date).getTime() - Date.now();
    if (Number.isNaN(ms)) return '';
    if (ms <= 0) return t('due now');
    const minutes = Math.round(ms / 60000);
    if (minutes < 60) return t('in {minutes} min', { minutes: Math.max(1, minutes) });
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return t('in {hours}h {minutes}m', { hours, minutes: minutes % 60 });
    return t('in {days} days', { days: Math.round(hours / 24) });
};

// The records of a workflow waiting on its timers, with Run now / Cancel
export default function WorkflowQueueDialog({ open, workflow, nodes, onClose, onChanged }) {
    const dialogs = useDialogs();
    const [items, setItems] = useState(null);

    const load = useCallback(async () => {
        try {
            const loaded = await fetchWorkflowQueue(workflow.id);
            setItems(loaded);
            onChanged?.(loaded.filter((item) => item.status !== 'failed').length);
        } catch (err) {
            setItems([]);
            dialogs.notify(err.response?.data?.message || t('Failed to load the queue.'), 'error');
        }
    }, [workflow?.id, dialogs, onChanged]);

    useEffect(() => {
        if (open) {
            setItems(null);
            load();
        }
    }, [open, load]);

    const act = async (action, item) => {
        try {
            if (action === 'cancel') {
                if (!(await dialogs.confirm({
                    title: t('Cancel this item?'),
                    message: t('This step and the ones after it won\'t run for record #{recordId}.', { recordId: item.recordId }),
                    confirmText: t('Cancel item'),
                    cancelText: t('Keep'),
                    tone: 'danger'
                }))) return;
                await cancelQueueItem(item.id);
                dialogs.notify(t('Item cancelled.'));
            } else {
                await runQueueItemNow(item.id);
                dialogs.notify(t('The item runs at the next queue check (within a few seconds).'), 'info');
            }
            load();
        } catch (err) {
            dialogs.alert({ title: t('Couldn\'t change the item'), message: err.response?.data?.message || t('Failed.'), tone: 'error' });
            load();
        }
    };

    const stepName = (nodeId) => {
        const node = nodes.find((item) => item.id === nodeId);
        return node ? (node.label || NODE_TYPES[node.type]?.label || t('Step')) : t('Removed step');
    };
    const recordPath = (recordId) => `${SYSTEM_MODULE_PATHS[workflow.module_name] || `/modules/${workflow.module_name}`}/${recordId}`;

    return (
        <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
            <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Box sx={{ flex: 1 }}>{t('Waiting in the queue')}</Box>
                <Tooltip title={t('Refresh')}><IconButton onClick={load}><RefreshIcon /></IconButton></Tooltip>
            </DialogTitle>
            <DialogContent>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    {t('Records whose workflow is paused at a timer or waiting for an AI job. When an item is due, the server picks it up from the shared queue, runs it, then runs the steps after it. Failed items were tried 3 times.')}
                </Typography>
                {items === null ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress size={28} /></Box>
                ) : items.length === 0 ? (
                    <Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{t('Nothing is waiting.')}</Typography>
                ) : (
                    <Table size="small">
                        <TableHead>
                            <TableRow>
                                <TableCell>{t('Record')}</TableCell>
                                <TableCell>{t('Step')}</TableCell>
                                <TableCell>{t('Due')}</TableCell>
                                <TableCell>{t('Status')}</TableCell>
                                <TableCell align="right">{t('Actions')}</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {items.map((item) => (
                                <TableRow key={item.id}>
                                    <TableCell>
                                        <Link component={RouterLink} to={recordPath(item.recordId)}>#{item.recordId}</Link>
                                    </TableCell>
                                    <TableCell>{stepName(item.nodeId)}</TableCell>
                                    <TableCell>
                                        {formatDateTime(item.runAt)}
                                        {item.status === 'pending' && <Typography variant="caption" color="text.secondary" display="block">{relative(item.runAt)}</Typography>}
                                    </TableCell>
                                    <TableCell>
                                        <Chip size="small" color={STATUS_COLORS[item.status] || 'default'} label={item.status} />
                                        {item.lastError && (
                                            <Typography variant="caption" color="error" display="block" sx={{ maxWidth: 260, wordBreak: 'break-word' }}>
                                                {item.lastError}
                                            </Typography>
                                        )}
                                    </TableCell>
                                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                                        <Tooltip title={t('Run now')}>
                                            <span>
                                                <IconButton size="small" color="primary" disabled={item.status === 'running'} onClick={() => act('run', item)}>
                                                    <PlayArrowIcon fontSize="small" />
                                                </IconButton>
                                            </span>
                                        </Tooltip>
                                        <Tooltip title={t('Cancel')}>
                                            <span>
                                                <IconButton size="small" color="error" disabled={item.status === 'running'} onClick={() => act('cancel', item)}>
                                                    <CancelOutlinedIcon fontSize="small" />
                                                </IconButton>
                                            </span>
                                        </Tooltip>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>{t('Close')}</Button>
            </DialogActions>
        </Dialog>
    );
}

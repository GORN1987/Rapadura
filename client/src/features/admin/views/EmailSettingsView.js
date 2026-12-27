// src/features/admin/views/EmailSettingsView.js
import React, { useEffect, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import BugReportIcon from '@mui/icons-material/BugReport';
import {
    Alert, Box, Button, Chip, CircularProgress, IconButton, Paper, Table, TableBody, TableCell, TableHead, TableRow, Tooltip, Typography
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import SendIcon from '@mui/icons-material/Send';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import SyncIcon from '@mui/icons-material/Sync';
import EmailAccountDialog from '../components/EmailAccountDialog';
import {
    deleteEmailAccount, fetchEmailAccounts, sendTestEmail, setDefaultEmailAccount, syncEmailAccount
} from '../api/emailAccountsApi';
import { useCurrentUser } from '../../auth/CurrentUserContext';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import { isValidEmail } from '../../dynamic-modules/utils/fieldTypes';
import { t } from '../../../i18n';

const TYPE_LABELS = { smtp: 'SMTP', exchange: 'Exchange', imap: 'IMAP' };

const errorMessage = (err, fallback) => err.response?.data?.message || fallback;

// Where an account connects to, for the list
const describeServer = (account) => {
    const { settings } = account;
    if (account.type === 'exchange') {
        return settings.connected ? t('Signed in as {account}', { account: settings.account || t('Microsoft account') }) : t('Not signed in');
    }
    return `${settings.host}:${settings.port}${settings.username ? ` · ${settings.username}` : ''}`;
};

const SECTIONS = [
    {
        direction: 'outbound',
        get title() { return t('Outbound Accounts'); },
        get subtitle() { return t('Accounts the application sends mail through (SMTP or Microsoft Exchange). The default one is used unless another is picked.'); },
        get empty() { return t('No outbound accounts yet. Click "Add Account" to send mail through SMTP or Exchange.'); }
    },
    {
        direction: 'inbound',
        get title() { return t('Inbound Accounts'); },
        get subtitle() { return t('IMAP mailboxes whose unread mail is imported into Emails. The default one is used by the inbox sync.'); },
        get empty() { return t('No inbound accounts yet. Click "Add Account" to add an IMAP mailbox.'); }
    }
];

// Admin page of the mail accounts: outbound (SMTP / Exchange) and inbound (IMAP), one default per direction
export default function EmailSettingsView() {
    const navigate = useNavigate();
    const location = useLocation();
    const currentUser = useCurrentUser();
    const dialogs = useDialogs();

    const [accounts, setAccounts] = useState([]);
    const [redirectUri, setRedirectUri] = useState('');
    const [loaded, setLoaded] = useState(false);
    // Account open in the editor: { direction, id } (id null = new account)
    const [editing, setEditing] = useState(null);
    // Row action in progress: `${action}-${id}`
    const [busy, setBusy] = useState(null);
    // Result message: { severity, text }
    const [status, setStatus] = useState(null);

    const loadAccounts = async () => {
        try {
            const data = await fetchEmailAccounts();
            setAccounts(data.accounts);
            setRedirectUri(data.exchangeRedirectUri);
        } catch (err) {
            setStatus({ severity: 'error', text: errorMessage(err, t('Failed to load the email accounts.')) });
        } finally {
            setLoaded(true);
        }
    };

    useEffect(() => { loadAccounts(); }, []);

    // Result of a Microsoft sign-in (the server redirects back here with ?exchange=connected|error)
    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const result = params.get('exchange');
        if (!result) return;
        setStatus(result === 'connected'
            ? { severity: 'success', text: params.get('account') ? t('"{params}" is signed in as {params2}.', { params: params.get('name') || t('Exchange account'), params2: params.get('account') }) : t('"{params}" is signed in.', { params: params.get('name') || t('Exchange account') }) }
            : { severity: 'error', text: params.get('message') || t('Microsoft sign-in failed.') });
        navigate(location.pathname, { replace: true });
    }, [location.search, location.pathname, navigate]);

    const run = async (key, task) => {
        setBusy(key);
        setStatus(null);
        try {
            await task();
        } catch (err) {
            setStatus({ severity: 'error', text: errorMessage(err, t('Something went wrong.')) });
        } finally {
            setBusy(null);
        }
    };

    const handleSetDefault = (account) => run(`default-${account.id}`, async () => {
        await setDefaultEmailAccount(account.id);
        await loadAccounts();
    });

    const handleDelete = async (account) => {
        const confirmed = await dialogs.confirm({
            title: t('Delete email account?'),
            message: account.isDefault ? t('"{name}" and its saved credentials will be deleted.\nAnother account will become the default.', { name: account.name }) : t('"{name}" and its saved credentials will be deleted.', { name: account.name }),
            confirmText: t('Delete'),
            tone: 'danger'
        });
        if (!confirmed) return;
        run(`delete-${account.id}`, async () => {
            await deleteEmailAccount(account.id);
            dialogs.notify(t('"{name}" deleted.', { name: account.name }));
            await loadAccounts();
        });
    };

    const handleTest = async (account) => {
        const to = await dialogs.prompt({
            title: t('Send a test email'),
            message: t('A short test message is sent with "{name}".', { name: account.name }),
            label: t('Send to'),
            inputType: 'email',
            defaultValue: (currentUser?.email || '').split(',')[0].trim(),
            confirmText: t('Send Test'),
            tone: 'info',
            required: true,
            validate: (value) => (isValidEmail(value) ? '' : t('Enter a valid email address.'))
        });
        if (!to) return;
        run(`test-${account.id}`, async () => {
            const result = await sendTestEmail(account.id, to);
            setStatus({ severity: 'success', text: result?.from ? t('Test email sent to {to} from {from}.', { to, from: result.from }) : t('Test email sent to {to}.', { to }) });
        });
    };

    const handleSync = (account) => run(`sync-${account.id}`, async () => {
        const result = await syncEmailAccount(account.id);
        setStatus({ severity: 'success', text: result?.message || t('Sync complete.') });
    });

    const actionIcon = (key, icon) => (busy === key ? <CircularProgress size={18} /> : icon);

    const renderSection = (section) => {
        const rows = accounts.filter((account) => account.direction === section.direction);
        return (
            <Box key={section.direction} sx={{ mb: 4 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 1.5, flexWrap: 'wrap' }}>
                    <Box>
                        <Typography variant="h6" fontWeight="700">{section.title}</Typography>
                        <Typography variant="body2" color="text.secondary">{section.subtitle}</Typography>
                    </Box>
                    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({ direction: section.direction, id: null })}>
                        {t('Add Account')}
                    </Button>
                </Box>

                <Paper sx={{ width: '100%', overflowX: 'auto' }}>
                    <Table>
                        <TableHead>
                            <TableRow sx={{ bgcolor: 'surface.subtle' }}>
                                <TableCell padding="checkbox"><strong>{t('Default')}</strong></TableCell>
                                <TableCell><strong>{t('Name')}</strong></TableCell>
                                <TableCell><strong>{t('Type')}</strong></TableCell>
                                {section.direction === 'outbound' && <TableCell><strong>{t('From')}</strong></TableCell>}
                                <TableCell><strong>{t('Connection')}</strong></TableCell>
                                <TableCell align="right"><strong>{t('Actions')}</strong></TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {rows.length === 0 ? (
                                <TableRow>
                                    <TableCell colSpan={section.direction === 'outbound' ? 6 : 5} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                                        {loaded ? section.empty : <CircularProgress size={24} />}
                                    </TableCell>
                                </TableRow>
                            ) : rows.map((account) => (
                                <TableRow
                                    key={account.id}
                                    hover
                                    sx={{ cursor: 'pointer' }}
                                    onClick={() => setEditing({ direction: account.direction, id: account.id })}
                                >
                                    <TableCell padding="checkbox" onClick={(e) => e.stopPropagation()}>
                                        {account.isDefault ? (
                                            <Tooltip title={t('Default account')}>
                                                <StarIcon color="warning" sx={{ ml: 1.5, verticalAlign: 'middle' }} />
                                            </Tooltip>
                                        ) : (
                                            <Tooltip title={t('Make default')}>
                                                <span>
                                                    <IconButton onClick={() => handleSetDefault(account)} disabled={Boolean(busy)}>
                                                        {actionIcon(`default-${account.id}`, <StarBorderIcon />)}
                                                    </IconButton>
                                                </span>
                                            </Tooltip>
                                        )}
                                    </TableCell>
                                    <TableCell>{account.name}</TableCell>
                                    <TableCell><Chip size="small" label={TYPE_LABELS[account.type] || account.type} /></TableCell>
                                    {section.direction === 'outbound' && (
                                        <TableCell>
                                            {account.settings.fromAddress || account.settings.account || (
                                                <Typography variant="body2" color="text.disabled">{t('Signed-in mailbox')}</Typography>
                                            )}
                                        </TableCell>
                                    )}
                                    <TableCell>
                                        <Typography
                                            variant="body2"
                                            color={account.type === 'exchange' && !account.settings.connected ? 'error' : 'text.primary'}
                                        >
                                            {describeServer(account)}
                                        </Typography>
                                    </TableCell>
                                    <TableCell align="right" onClick={(e) => e.stopPropagation()} sx={{ whiteSpace: 'nowrap' }}>
                                        {section.direction === 'outbound' ? (
                                            <IconButton color="primary" onClick={() => handleTest(account)} disabled={Boolean(busy)} title={t('Send Test Email')}>
                                                {actionIcon(`test-${account.id}`, <SendIcon fontSize="small" />)}
                                            </IconButton>
                                        ) : (
                                            <IconButton color="primary" onClick={() => handleSync(account)} disabled={Boolean(busy)} title={t('Sync Now')}>
                                                {actionIcon(`sync-${account.id}`, <SyncIcon fontSize="small" />)}
                                            </IconButton>
                                        )}
                                        <IconButton color="primary" onClick={() => setEditing({ direction: account.direction, id: account.id })} title={t('Edit Account')}>
                                            <EditIcon fontSize="small" />
                                        </IconButton>
                                        <IconButton color="error" onClick={() => handleDelete(account)} disabled={Boolean(busy)} title={t('Delete Account')}>
                                            {actionIcon(`delete-${account.id}`, <DeleteIcon fontSize="small" />)}
                                        </IconButton>
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </Paper>
            </Box>
        );
    };

    return (
        <Box sx={{ p: { xs: 0, sm: 3 } }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 3, flexWrap: 'wrap' }}>
                <Box>
                    <Typography variant="h5" fontWeight="700">{t('Email Settings')}</Typography>
                    <Typography variant="body2" color="text.secondary">
                        {t('The mail accounts the application sends through and syncs the inbox from.')}
                    </Typography>
                </Box>
                <Button component={RouterLink} to="/admin/email-logs" variant="outlined" startIcon={<BugReportIcon />}>
                    {t('Email Logs')}
                </Button>
            </Box>

            {status && <Alert severity={status.severity} sx={{ mb: 3 }} onClose={() => setStatus(null)}>{status.text}</Alert>}

            {SECTIONS.map(renderSection)}

            <EmailAccountDialog
                open={Boolean(editing)}
                direction={editing?.direction || 'outbound'}
                accountId={editing?.id ?? null}
                redirectUri={redirectUri}
                onSaved={() => { setEditing(null); loadAccounts(); }}
                onClose={() => { setEditing(null); loadAccounts(); }}
            />
        </Box>
    );
}

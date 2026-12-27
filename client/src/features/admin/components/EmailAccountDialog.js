import React, { useEffect, useState } from 'react';
import {
    Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
    FormControlLabel, Grid, IconButton, MenuItem, Switch, TextField, ToggleButton, ToggleButtonGroup, Tooltip
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import LoginIcon from '@mui/icons-material/Login';
import { disconnectExchange, fetchEmailAccount, saveEmailAccount, startExchangeSignIn } from '../api/emailAccountsApi';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import { rich, t } from '../../../i18n';

const SMTP_SECURITY_OPTIONS = [
    { value: 'starttls', label: 'STARTTLS', port: 587 },
    { value: 'ssl', get label() { return t('SSL/TLS'); }, port: 465 },
    { value: 'none', get label() { return t('None'); }, port: 25 }
];

// Settings of each type, including the secret inputs (always sent blank unless retyped)
const EMPTY_SETTINGS = {
    smtp: { fromName: '', fromAddress: '', host: '', port: 587, security: 'starttls', username: '', password: '', allowSelfSigned: false },
    exchange: { fromName: '', fromAddress: '', tenantId: '', clientId: '', clientSecret: '' },
    imap: { host: '', port: 993, tls: true, username: '', password: '' }
};

// Password input that shows whether a secret is already saved (left blank, the saved one is kept)
const SecretField = ({ label, value, saved, onChange }) => (
    <TextField
        label={label}
        type="password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={saved ? t('•••••••• (saved)') : ''}
        helperText={saved ? t('Leave blank to keep the saved value.') : ' '}
        autoComplete="new-password"
        fullWidth
        slotProps={{ inputLabel: { shrink: saved || Boolean(value) || undefined } }}
    />
);

/**
 * Creates (`accountId` empty) or edits an email account of `direction` ('outbound': SMTP or
 * Exchange; 'inbound': IMAP). Exchange accounts are signed in with Microsoft from here: the account
 * is saved first, then the browser goes to the Microsoft sign-in and comes back to Email Settings.
 */
export default function EmailAccountDialog({ open, direction, accountId = null, redirectUri, onSaved, onClose }) {
    const [name, setName] = useState('');
    const [type, setType] = useState(direction === 'inbound' ? 'imap' : 'smtp');
    const [isDefault, setIsDefault] = useState(false);
    const [wasDefault, setWasDefault] = useState(false);
    const [settingsByType, setSettingsByType] = useState(EMPTY_SETTINGS);
    // Saved state: { hasPassword, hasClientSecret, connected, account } of the loaded type
    const [saved, setSaved] = useState({});
    // Id of an account created by this dialog (a failed sign-in after saving mustn't create it twice)
    const [createdId, setCreatedId] = useState(null);
    const [loading, setLoading] = useState(false);
    // 'save' | 'signin' | 'disconnect'
    const [busy, setBusy] = useState(null);
    const [error, setError] = useState('');
    const dialogs = useDialogs();

    useEffect(() => {
        if (!open) return undefined;
        setError('');
        setSettingsByType(EMPTY_SETTINGS);
        setSaved({});
        setCreatedId(null);
        if (!accountId) {
            setName('');
            setType(direction === 'inbound' ? 'imap' : 'smtp');
            setIsDefault(false);
            setWasDefault(false);
            return undefined;
        }

        let active = true;
        setLoading(true);
        fetchEmailAccount(accountId)
            .then((account) => {
                if (!active) return;
                if (!account) return setError(t('This account no longer exists.'));
                const { hasPassword, hasClientSecret, connected, account: mailbox, connectedAt, ...settings } = account.settings;
                setName(account.name);
                setType(account.type);
                setIsDefault(account.isDefault);
                setWasDefault(account.isDefault);
                setSettingsByType((prev) => ({ ...prev, [account.type]: { ...prev[account.type], ...settings } }));
                setSaved({ type: account.type, hasPassword, hasClientSecret, connected, account: mailbox });
                return undefined;
            })
            .catch((err) => { if (active) setError(err.response?.data?.message || t('Failed to load the account.')); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [open, accountId, direction]);

    const settings = settingsByType[type];
    // Secrets saved for another type don't apply once the type is switched
    const savedForType = saved.type === type ? saved : {};
    const setSettings = (changes) => setSettingsByType((prev) => ({ ...prev, [type]: { ...prev[type], ...changes } }));

    const handleSecurityChange = (security) => {
        // Moves the port along when it is still the previous option's standard port
        const previous = SMTP_SECURITY_OPTIONS.find((option) => option.value === settings.security);
        const next = SMTP_SECURITY_OPTIONS.find((option) => option.value === security);
        const keepPort = String(settings.port) !== String(previous?.port);
        setSettings({ security, port: keepPort ? settings.port : next.port });
    };

    const handleTlsChange = (tls) => {
        const standardPort = String(settings.port) === (tls ? '143' : '993');
        setSettings({ tls, port: standardPort ? (tls ? 993 : 143) : settings.port });
    };

    const save = async () => {
        const id = await saveEmailAccount(accountId || createdId, { direction, name, type, isDefault, settings });
        if (!accountId) setCreatedId(id);
        return id;
    };

    const run = async (action, task) => {
        setBusy(action);
        setError('');
        try {
            await task();
        } catch (err) {
            setError(err.response?.data?.message || t('Something went wrong.'));
        } finally {
            setBusy(null);
        }
    };

    const handleSave = () => run('save', async () => {
        const id = await save();
        onSaved(id);
    });

    const handleSignIn = () => run('signin', async () => {
        const id = await save();
        const url = await startExchangeSignIn(id);
        if (url) window.location.assign(url);
    });

    const handleDisconnect = async () => {
        const confirmed = await dialogs.confirm({
            title: t('Disconnect the Microsoft account?'),
            message: t('{account} will be signed out. "{name}" can\'t send mail until someone signs in again.', { account: saved.account || t('The Microsoft account'), name }),
            confirmText: t('Disconnect'),
            tone: 'warning'
        });
        if (!confirmed) return;
        run('disconnect', async () => {
            await disconnectExchange(accountId);
            setSaved((prev) => ({ ...prev, connected: false, account: '' }));
        });
    };

    const spinner = (action, icon) => (busy === action ? <CircularProgress size={18} color="inherit" /> : icon);
    const title = direction === 'inbound'
        ? (accountId ? t('Edit Inbound Account') : t('Add Inbound Account'))
        : (accountId ? t('Edit Outbound Account') : t('Add Outbound Account'));

    return (
        <Dialog open={open} onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
            <DialogTitle>{title}</DialogTitle>
            <DialogContent dividers>
                {loading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>
                ) : (
                    <Grid container spacing={2}>
                        <Grid size={{ xs: 12, sm: direction === 'outbound' ? 7 : 12 }}>
                            <TextField
                                label={t('Account Name')}
                                placeholder={direction === 'inbound' ? t('Support inbox') : t('Notifications')}
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                required
                                fullWidth
                                autoFocus={!accountId}
                            />
                        </Grid>
                        {direction === 'outbound' && (
                            <Grid size={{ xs: 12, sm: 5 }} sx={{ display: 'flex', alignItems: 'center' }}>
                                <ToggleButtonGroup
                                    size="small"
                                    exclusive
                                    color="primary"
                                    value={type}
                                    onChange={(e, value) => value && setType(value)}
                                >
                                    <ToggleButton value="smtp">{t('SMTP')}</ToggleButton>
                                    <ToggleButton value="exchange">{t('Microsoft Exchange')}</ToggleButton>
                                </ToggleButtonGroup>
                            </Grid>
                        )}

                        {direction === 'outbound' && (
                            <>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <TextField
                                        label={t('From Name')}
                                        value={settings.fromName}
                                        onChange={(e) => setSettings({ fromName: e.target.value })}
                                        fullWidth
                                    />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <TextField
                                        label={t('From Address')}
                                        type="email"
                                        value={settings.fromAddress}
                                        onChange={(e) => setSettings({ fromAddress: e.target.value })}
                                        required={type === 'smtp'}
                                        helperText={type === 'exchange' ? t('Optional: defaults to the signed-in mailbox (another address needs Send As rights).') : ' '}
                                        fullWidth
                                    />
                                </Grid>
                            </>
                        )}

                        <Grid size={12}><Divider /></Grid>

                        {type === 'smtp' && (
                            <>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <TextField
                                        label={t('SMTP Server')}
                                        placeholder="smtp.example.com"
                                        value={settings.host}
                                        onChange={(e) => setSettings({ host: e.target.value })}
                                        required
                                        fullWidth
                                    />
                                </Grid>
                                <Grid size={{ xs: 6, sm: 3 }}>
                                    <TextField select label={t('Security')} value={settings.security} onChange={(e) => handleSecurityChange(e.target.value)} fullWidth>
                                        {SMTP_SECURITY_OPTIONS.map((option) => (
                                            <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>
                                        ))}
                                    </TextField>
                                </Grid>
                                <Grid size={{ xs: 6, sm: 3 }}>
                                    <TextField label={t('Port')} type="number" value={settings.port} onChange={(e) => setSettings({ port: e.target.value })} fullWidth />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <TextField
                                        label={t('Username')}
                                        value={settings.username}
                                        onChange={(e) => setSettings({ username: e.target.value })}
                                        helperText={t('Leave blank if the server doesn\'t require authentication.')}
                                        autoComplete="off"
                                        fullWidth
                                    />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <SecretField label={t('Password')} value={settings.password} saved={savedForType.hasPassword} onChange={(password) => setSettings({ password })} />
                                </Grid>
                                <Grid size={12}>
                                    <FormControlLabel
                                        control={<Checkbox checked={Boolean(settings.allowSelfSigned)} onChange={(e) => setSettings({ allowSelfSigned: e.target.checked })} />}
                                        label={t('Accept self-signed certificates')}
                                    />
                                </Grid>
                            </>
                        )}

                        {type === 'exchange' && (
                            <>
                                <Grid size={12}>
                                    <Alert severity="info">
                                        {rich('Register an app in Microsoft Entra ID (Azure) with the delegated Microsoft Graph permissions {permission1}, {permission2} and {permission3}, a client secret, and this Web redirect URI:', {
                                            permission1: <strong>Mail.Send</strong>,
                                            permission2: <strong>User.Read</strong>,
                                            permission3: <strong>offline_access</strong>
                                        })}
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1 }}>
                                            <Box component="code" sx={{ wordBreak: 'break-all' }}>{redirectUri}</Box>
                                            <Tooltip title={t('Copy')}>
                                                <IconButton size="small" onClick={() => navigator.clipboard?.writeText(redirectUri)}>
                                                    <ContentCopyIcon fontSize="small" />
                                                </IconButton>
                                            </Tooltip>
                                        </Box>
                                    </Alert>
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <TextField
                                        label={t('Directory (Tenant) ID')}
                                        value={settings.tenantId}
                                        onChange={(e) => setSettings({ tenantId: e.target.value.trim() })}
                                        required
                                        fullWidth
                                    />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <TextField
                                        label={t('Application (Client) ID')}
                                        value={settings.clientId}
                                        onChange={(e) => setSettings({ clientId: e.target.value.trim() })}
                                        required
                                        fullWidth
                                    />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <SecretField
                                        label={t('Client Secret')}
                                        value={settings.clientSecret}
                                        saved={savedForType.hasClientSecret}
                                        onChange={(clientSecret) => setSettings({ clientSecret })}
                                    />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }} sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, flexWrap: 'wrap', pt: 1 }}>
                                    {savedForType.connected ? (
                                        <>
                                            <Chip color="success" label={t('Signed in as {account}', { account: savedForType.account || t('Microsoft account') })} />
                                            <Button size="small" color="error" startIcon={spinner('disconnect', <LinkOffIcon />)} onClick={handleDisconnect} disabled={Boolean(busy)}>
                                                {t('Disconnect')}
                                            </Button>
                                        </>
                                    ) : (
                                        <Button
                                            variant="outlined"
                                            startIcon={spinner('signin', <LoginIcon />)}
                                            onClick={handleSignIn}
                                            disabled={Boolean(busy)}
                                            title={t('Saves the account, then opens the Microsoft sign-in')}
                                        >
                                            {t('Save & Sign in with Microsoft')}
                                        </Button>
                                    )}
                                </Grid>
                            </>
                        )}

                        {type === 'imap' && (
                            <>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <TextField
                                        label={t('IMAP Server')}
                                        placeholder="imap.gmail.com"
                                        value={settings.host}
                                        onChange={(e) => setSettings({ host: e.target.value })}
                                        required
                                        fullWidth
                                    />
                                </Grid>
                                <Grid size={{ xs: 6, sm: 3 }}>
                                    <TextField label={t('Port')} type="number" value={settings.port} onChange={(e) => setSettings({ port: e.target.value })} fullWidth />
                                </Grid>
                                <Grid size={{ xs: 6, sm: 3 }} sx={{ display: 'flex', alignItems: 'center' }}>
                                    <FormControlLabel
                                        control={<Switch checked={Boolean(settings.tls)} onChange={(e) => handleTlsChange(e.target.checked)} />}
                                        label={t('Use TLS')}
                                    />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <TextField
                                        label={t('Username')}
                                        value={settings.username}
                                        onChange={(e) => setSettings({ username: e.target.value })}
                                        autoComplete="off"
                                        required
                                        fullWidth
                                    />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <SecretField label={t('Password')} value={settings.password} saved={savedForType.hasPassword} onChange={(password) => setSettings({ password })} />
                                </Grid>
                            </>
                        )}

                        <Grid size={12}>
                            <FormControlLabel
                                control={<Checkbox checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} disabled={wasDefault} />}
                                label={wasDefault
                                    ? (direction === 'inbound'
                                        ? t('Default inbound account (make another account default to change it)')
                                        : t('Default outbound account (make another account default to change it)'))
                                    : (direction === 'inbound' ? t('Make this the default inbound account') : t('Make this the default outbound account'))}
                            />
                        </Grid>
                    </Grid>
                )}

                {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} disabled={Boolean(busy)}>{t('Cancel')}</Button>
                <Button variant="contained" onClick={handleSave} disabled={Boolean(busy) || loading} startIcon={spinner('save', null)}>
                    {t('Save')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

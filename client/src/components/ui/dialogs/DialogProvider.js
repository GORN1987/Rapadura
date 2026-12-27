import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert, Box, Button, Dialog, DialogActions, DialogContent, Grow, Snackbar, TextField, Typography
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutlined';
import HelpOutlineIcon from '@mui/icons-material/HelpOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import { t } from '../../../i18n';

/*
 * The app's message boxes, in place of the browser's alert / confirm / prompt:
 *
 *     const { confirm, alert, prompt, notify } = useDialogs();
 *
 *     if (!(await confirm({ title: 'Delete record?', message: '…', confirmText: 'Delete', tone: 'danger' }))) return;
 *     await alert({ title: 'Save failed', message: err.message, tone: 'error' });
 *     const url = await prompt({ title: 'Insert link', label: 'URL', defaultValue: 'https://' }); // null if cancelled
 *     notify('Layout saved.');                     // short toast; second argument: severity
 *
 * Each accepts a plain message string too. Tones: danger, warning, error, success, info, question.
 * Requests made while a box is open are shown one after another.
 */

const TONES = {
    danger: { color: 'error', icon: DeleteOutlineIcon },
    error: { color: 'error', icon: ErrorOutlineIcon },
    warning: { color: 'warning', icon: WarningAmberIcon },
    success: { color: 'success', icon: CheckCircleOutlineIcon },
    info: { color: 'info', icon: InfoOutlinedIcon },
    question: { color: 'primary', icon: HelpOutlineIcon }
};

const DEFAULTS = {
    confirm: { get title() { return t('Are you sure?'); }, get confirmText() { return t('Confirm'); }, get cancelText() { return t('Cancel'); }, tone: 'question' },
    alert: { get title() { return t('Notice'); }, confirmText: 'OK', tone: 'info' },
    prompt: { get title() { return t('Enter a value'); }, confirmText: 'OK', get cancelText() { return t('Cancel'); }, tone: 'question', defaultValue: '' }
};

const DialogContext = createContext(null);

const GrowTransition = React.forwardRef((props, ref) => <Grow ref={ref} {...props} />);

function MessageDialog({ request, onClose }) {
    const { kind, options } = request;
    const tone = TONES[options.tone] || TONES.info;
    const Icon = tone.icon;
    const [value, setValue] = useState(options.defaultValue ?? '');
    const [error, setError] = useState('');
    const inputRef = useRef(null);

    // Selects the default value so typing replaces it
    useEffect(() => {
        if (kind === 'prompt') setTimeout(() => inputRef.current?.select(), 50);
    }, [kind]);

    const cancel = () => onClose(kind === 'confirm' ? false : kind === 'prompt' ? null : undefined);

    const accept = () => {
        if (kind === 'confirm') return onClose(true);
        if (kind === 'alert') return onClose(undefined);
        const problem = options.required && !value.trim() ? t('Enter {label}.', { label: String(options.label || t('a value')).toLowerCase() }) : options.validate?.(value);
        if (problem) {
            setError(problem);
            return undefined;
        }
        return onClose(value);
    };

    // Risky confirmations start on Cancel, so Enter doesn't delete by accident
    const focusCancel = kind === 'confirm' && options.tone === 'danger';

    return (
        <Dialog
            open
            onClose={cancel}
            maxWidth="xs"
            fullWidth
            slots={{ transition: GrowTransition }}
            slotProps={{
                paper: {
                    sx: (theme) => ({
                        borderRadius: 3,
                        overflow: 'hidden',
                        borderTop: `4px solid ${theme.palette[tone.color].main}`,
                        backgroundImage: 'none',
                        boxShadow: theme.palette.mode === 'dark' ? '0 24px 48px rgba(0,0,0,0.55)' : '0 24px 48px rgba(15,23,42,0.18)'
                    })
                },
                backdrop: { sx: { backdropFilter: 'blur(3px)' } }
            }}
            aria-labelledby="message-dialog-title"
        >
            <DialogContent sx={{ pt: 3, pb: 1 }}>
                <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start' }}>
                    <Box
                        sx={(theme) => ({
                            flexShrink: 0,
                            width: 48,
                            height: 48,
                            borderRadius: '50%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: theme.palette[tone.color].main,
                            bgcolor: alpha(theme.palette[tone.color].main, theme.palette.mode === 'dark' ? 0.2 : 0.12)
                        })}
                    >
                        <Icon />
                    </Box>
                    <Box sx={{ flex: 1, minWidth: 0, pt: 0.5 }}>
                        <Typography id="message-dialog-title" variant="h6" fontWeight="700" sx={{ lineHeight: 1.3, mb: options.message ? 0.75 : 0 }}>
                            {options.title}
                        </Typography>
                        {options.message && (
                            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-line', wordBreak: 'break-word' }}>
                                {options.message}
                            </Typography>
                        )}
                        {kind === 'prompt' && (
                            <TextField
                                inputRef={inputRef}
                                autoFocus
                                fullWidth
                                size="small"
                                margin="normal"
                                type={options.inputType || 'text'}
                                label={options.label}
                                placeholder={options.placeholder}
                                value={value}
                                error={Boolean(error)}
                                helperText={error || options.helperText || ' '}
                                onChange={(e) => { setValue(e.target.value); setError(''); }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        accept();
                                    }
                                }}
                                sx={{ mb: 0 }}
                            />
                        )}
                    </Box>
                </Box>
            </DialogContent>
            <DialogActions sx={{ px: 3, pb: 2.5, pt: 1.5, gap: 1 }}>
                {kind !== 'alert' && (
                    <Button onClick={cancel} color="inherit" autoFocus={focusCancel} sx={{ textTransform: 'none', fontWeight: 600 }}>
                        {options.cancelText}
                    </Button>
                )}
                <Button
                    onClick={accept}
                    variant="contained"
                    color={tone.color}
                    autoFocus={!focusCancel && kind !== 'prompt'}
                    disableElevation
                    sx={{ textTransform: 'none', fontWeight: 600, px: 2.5, borderRadius: 2 }}
                >
                    {options.confirmText}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

export function DialogProvider({ children }) {
    const [queue, setQueue] = useState([]);
    const [toast, setToast] = useState(null);
    const nextId = useRef(0);

    const open = useCallback((kind, options) => new Promise((resolve) => {
        const normalized = typeof options === 'string' ? { message: options } : options || {};
        nextId.current += 1;
        setQueue((prev) => [...prev, { id: nextId.current, kind, options: { ...DEFAULTS[kind], ...normalized }, resolve }]);
    }), []);

    const close = useCallback((request, result) => {
        request.resolve(result);
        setQueue((prev) => prev.filter((item) => item.id !== request.id));
    }, []);

    const api = useMemo(() => ({
        confirm: (options) => open('confirm', options),
        alert: (options) => open('alert', options),
        prompt: (options) => open('prompt', options),
        notify: (message, severity = 'success') => setToast({ key: Date.now(), message, severity })
    }), [open]);

    const current = queue[0];

    return (
        <DialogContext.Provider value={api}>
            {children}
            {current && <MessageDialog key={current.id} request={current} onClose={(result) => close(current, result)} />}
            <Snackbar
                key={toast?.key}
                open={Boolean(toast)}
                autoHideDuration={4000}
                onClose={(e, reason) => { if (reason !== 'clickaway') setToast(null); }}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            >
                {toast ? (
                    <Alert
                        onClose={() => setToast(null)}
                        severity={toast.severity}
                        variant="filled"
                        sx={{ borderRadius: 2, boxShadow: 6, alignItems: 'center', minWidth: 280, whiteSpace: 'pre-line' }}
                    >
                        {toast.message}
                    </Alert>
                ) : <span />}
            </Snackbar>
        </DialogContext.Provider>
    );
}

export const useDialogs = () => {
    const context = useContext(DialogContext);
    if (!context) throw new Error('useDialogs must be used inside <DialogProvider>.');
    return context;
};

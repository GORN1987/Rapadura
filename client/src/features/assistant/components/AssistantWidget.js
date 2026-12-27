import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
    Alert, Box, Button, ButtonBase, Chip, CircularProgress, Fade, IconButton, Link, Paper, Stack, TextField,
    Tooltip, Typography, useMediaQuery
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import SendIcon from '@mui/icons-material/Send';
import StopIcon from '@mui/icons-material/Stop';
import CheckIcon from '@mui/icons-material/Check';
import BlockIcon from '@mui/icons-material/Block';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import AssistantAvatar from './AssistantAvatar';
import { fetchAssistant, sendAssistantTurn } from '../api/assistantApi';
import { useCurrentUser } from '../../auth/CurrentUserContext';
import useVisualViewport from '../../../hooks/useVisualViewport';
import { t } from '../../../i18n';

// Phones, upright or on their side: the chat takes the whole screen
const FULL_SCREEN_QUERY = '(max-width:599.95px), (max-height:500px)';

const getExamples = () => [
    t('Which modules can I use?'),
    t('Find the contacts whose name contains "Silva"'),
    t('Create an account named Acme Ltd')
];

// The conversation survives page changes and reloads in this tab, per user
const storageKey = (userId) => `assistant:${userId || 'me'}`;
const loadConversation = (userId) => {
    try {
        const saved = JSON.parse(sessionStorage.getItem(storageKey(userId)) || 'null');
        if (saved && Array.isArray(saved.messages) && Array.isArray(saved.log)) return saved;
    } catch (e) { /* start over */ }
    return { messages: [], log: [], pending: null };
};

let nextId = 1;
const entry = (kind, text, extra = {}) => ({ id: `${Date.now()}-${nextId++}`, kind, text, ...extra });

// One line of the conversation. `linkPages` also links the pages the assistant opened (the full-screen
// chat covers them)
function LogEntry({ item, name, avatar, onNavigate, linkPages }) {
    if (item.kind === 'user') {
        return (
            <Box sx={{ alignSelf: 'flex-end', maxWidth: '85%', px: 1.5, py: 1, borderRadius: 2, borderBottomRightRadius: 4, bgcolor: 'primary.main', color: 'primary.contrastText' }}>
                <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.text}</Typography>
            </Box>
        );
    }
    if (item.kind === 'assistant') {
        return (
            <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-end', maxWidth: '92%' }}>
                <AssistantAvatar value={avatar} name={name} size={26} />
                <Box sx={{ px: 1.5, py: 1, borderRadius: 2, borderBottomLeftRadius: 4, bgcolor: 'action.hover' }}>
                    <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.text}</Typography>
                </Box>
            </Stack>
        );
    }
    if (item.kind === 'error') {
        return <Alert severity="error" sx={{ py: 0 }}>{item.text}</Alert>;
    }
    // Actions: a change that was made, a page that was opened, a change that was cancelled
    const Icon = item.kind === 'done' ? CheckCircleIcon : item.kind === 'navigate' ? OpenInNewIcon : BlockIcon;
    const color = item.kind === 'done' ? 'success.main' : 'text.secondary';
    return (
        <Stack direction="row" spacing={1} alignItems="flex-start" sx={{ pl: 4.5 }}>
            <Icon sx={{ fontSize: 16, mt: '2px', color }} />
            <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                {item.text}
                {item.path && (item.kind === 'done' || linkPages) && (
                    <>
                        {' · '}
                        <Link component={RouterLink} to={item.path} onClick={onNavigate} sx={linkPages ? { display: 'inline-block', py: 0.5 } : undefined}>{t('open')}</Link>
                    </>
                )}
            </Typography>
        </Stack>
    );
}

/**
 * The assistant: a floating avatar at the bottom right that opens a chat with the AI agent, which
 * can do in the app whatever the signed-in user may do. Changes wait for the user to confirm.
 * Renders nothing while the assistant isn't available (AI not set up, or turned off).
 */
export default function AssistantWidget() {
    const user = useCurrentUser();
    const navigate = useNavigate();
    const [info, setInfo] = useState(null);
    const [open, setOpen] = useState(false);
    const [conversation, setConversation] = useState(() => loadConversation(user?.id));
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [elapsed, setElapsed] = useState(0);
    const abortRef = useRef(null);
    const endRef = useRef(null);
    const inputRef = useRef(null);
    const fullScreen = useMediaQuery(FULL_SCREEN_QUERY, { noSsr: true });
    const viewport = useVisualViewport(open && fullScreen);

    useEffect(() => {
        fetchAssistant().then(setInfo).catch(() => setInfo(null));
    }, []);

    useEffect(() => {
        sessionStorage.setItem(storageKey(user?.id), JSON.stringify(conversation));
    }, [conversation, user]);

    useEffect(() => {
        if (open) endRef.current?.scrollIntoView({ block: 'end' });
    }, [open, conversation.log, status, conversation.pending, viewport.height]);

    useEffect(() => {
        // Not on phones: focusing would bring up the keyboard over the conversation
        if (open && !busy && !fullScreen) inputRef.current?.focus();
    }, [open, busy, fullScreen]);

    // The page behind the full-screen chat doesn't scroll
    useEffect(() => {
        if (!open || !fullScreen) return undefined;
        const { overflow } = document.body.style;
        document.body.style.overflow = 'hidden';
        return () => { document.body.style.overflow = overflow; };
    }, [open, fullScreen]);

    // Seconds the current request has been running (the model can take a while on slow hardware)
    useEffect(() => {
        if (!busy) return undefined;
        setElapsed(0);
        const started = Date.now();
        const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
        return () => clearInterval(timer);
    }, [busy]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const addLog = (...items) => setConversation((c) => ({ ...c, log: [...c.log, ...items] }));

    const run = useCallback(async (body, firstLog) => {
        const controller = new AbortController();
        abortRef.current = controller;
        setBusy(true);
        setStatus(t('Thinking…'));
        setConversation((c) => ({ ...c, pending: null, log: firstLog ? [...c.log, firstLog] : c.log }));
        try {
            await sendAssistantTurn(body, (event) => {
                if (event.type === 'status') setStatus(event.text);
                if (event.type === 'action') {
                    const { kind, text, path } = event.action;
                    if (kind === 'navigate') navigate(path);
                    addLog(entry(kind, text, path ? { path } : {}));
                }
                if (event.type === 'error') addLog(entry('error', event.message));
                if (event.type === 'result') {
                    setConversation((c) => ({
                        messages: event.messages,
                        pending: event.pending,
                        log: event.reply ? [...c.log, entry('assistant', event.reply)] : c.log
                    }));
                }
            }, controller.signal);
        } catch (err) {
            if (!controller.signal.aborted) addLog(entry('error', err.message || t('Could not reach the assistant.')));
            else addLog(entry('declined', t('Stopped')));
        } finally {
            setBusy(false);
            setStatus('');
            abortRef.current = null;
        }
    }, [navigate]);

    const send = (text) => {
        const message = String(text ?? input).trim();
        if (!message || busy) return;
        setInput('');
        run({ messages: conversation.messages, message }, entry('user', message));
    };

    const decide = (decision) => {
        if (busy) return;
        run({ messages: conversation.messages, decision }, decision === 'decline' ? entry('declined', t('Cancelled: {text}', { text: conversation.pending?.text })) : null);
    };

    const reset = () => {
        abortRef.current?.abort();
        setConversation({ messages: [], log: [], pending: null });
    };

    if (!info?.available) return null;

    const { name, avatar } = info;
    const { log, pending } = conversation;
    // Comfortable to tap with a finger
    const buttonSize = fullScreen ? { width: 44, height: 44 } : undefined;

    return (
        <>
            <Fade in={open} unmountOnExit>
                <Paper
                    elevation={12}
                    role="dialog"
                    aria-label={name}
                    aria-modal={fullScreen || undefined}
                    square={fullScreen}
                    // Follows the visible area, so the message box stays above the on-screen keyboard
                    style={fullScreen ? { top: viewport.top, height: viewport.height } : undefined}
                    sx={{
                        position: 'fixed',
                        zIndex: (theme) => theme.zIndex.modal - 1,
                        ...(fullScreen
                            ? { left: 0, right: 0 }
                            : { right: 24, bottom: 100, width: 400, height: 'min(620px, calc(100vh - 130px))', borderRadius: 3 }),
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden'
                    }}
                >
                    <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center', px: 2, py: fullScreen ? 0.75 : 1.25, borderBottom: 1, borderColor: 'divider' }}>
                        <AssistantAvatar value={avatar} name={name} size={34} />
                        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                            <Typography variant="subtitle1" fontWeight={700} noWrap>{name}</Typography>
                            <Typography variant="caption" color="text.secondary" noWrap component="div">
                                {t('Acts in the app with your permissions')}
                            </Typography>
                        </Box>
                        <Tooltip title={t('New conversation')}>
                            <span><IconButton size="small" aria-label={t('New conversation')} sx={buttonSize} onClick={reset} disabled={!log.length && !busy}><RestartAltIcon /></IconButton></span>
                        </Tooltip>
                        <IconButton size="small" aria-label={t('Close')} sx={buttonSize} onClick={() => setOpen(false)}><CloseIcon /></IconButton>
                    </Stack>

                    <Stack spacing={1.25} sx={{ flexGrow: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', p: { xs: 1.5, sm: 2 } }}>
                        {!log.length && (
                            <Box sx={{ textAlign: 'center', py: 2 }}>
                                <AssistantAvatar value={avatar} name={name} size={64} sx={{ mx: 'auto', mb: 1.5 }} />
                                <Typography variant="subtitle1" fontWeight={700}>{t('Hi! I\'m {name}.', { name })}</Typography>
                                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                                    {t('Ask me to find, create, change or link records. I can do whatever you are allowed to do, and I ask before changing anything.')}
                                </Typography>
                                <Stack spacing={1} sx={{ alignItems: 'center' }}>
                                    {getExamples().map((example) => (
                                        <Chip key={example} label={example} variant="outlined" onClick={() => send(example)}
                                            sx={{ maxWidth: '100%', height: 'auto', minHeight: fullScreen ? 40 : 32, borderRadius: 5, '& .MuiChip-label': { whiteSpace: 'normal', py: 0.5 } }}
                                        />
                                    ))}
                                </Stack>
                            </Box>
                        )}

                        {log.map((item) => (
                            <LogEntry key={item.id} item={item} name={name} avatar={avatar} linkPages={fullScreen} onNavigate={() => setOpen(!fullScreen)} />
                        ))}

                        {pending && !busy && (
                            <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, borderColor: 'warning.main', ml: { xs: 0, sm: 4.5 } }}>
                                <Stack direction="row" spacing={1} alignItems="flex-start">
                                    <WarningAmberIcon color="warning" fontSize="small" sx={{ mt: '2px' }} />
                                    <Box>
                                        <Typography variant="body2" fontWeight={700}>{t('Confirm this change?')}</Typography>
                                        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{pending.text}</Typography>
                                    </Box>
                                </Stack>
                                <Stack direction="row" spacing={1} sx={{ mt: 1, justifyContent: 'flex-end' }}>
                                    <Button size={fullScreen ? 'medium' : 'small'} color="inherit" startIcon={<BlockIcon />} onClick={() => decide('decline')} sx={{ textTransform: 'none' }}>
                                        {t('Cancel')}
                                    </Button>
                                    <Button size={fullScreen ? 'medium' : 'small'} variant="contained" color="success" startIcon={<CheckIcon />} onClick={() => decide('approve')} sx={{ textTransform: 'none' }}>
                                        {t('Confirm')}
                                    </Button>
                                </Stack>
                            </Paper>
                        )}

                        {busy && (
                            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', pl: 4.5 }}>
                                <CircularProgress size={14} />
                                <Typography variant="caption" color="text.secondary" sx={{ flexGrow: 1, overflowWrap: 'anywhere' }}>
                                    {status}{elapsed >= 3 ? ` (${elapsed}s)` : ''}
                                </Typography>
                            </Stack>
                        )}
                        <div ref={endRef} />
                    </Stack>

                    <Box
                        component="form"
                        onSubmit={(e) => { e.preventDefault(); send(); }}
                        sx={{ p: { xs: 1, sm: 1.5 }, borderTop: 1, borderColor: 'divider', display: 'flex', gap: 1, alignItems: 'flex-end' }}
                    >
                        <TextField
                            inputRef={inputRef}
                            size="small"
                            fullWidth
                            multiline
                            maxRows={4}
                            placeholder={pending ? (fullScreen ? t('Or ask something else (cancels)') : t('Or ask something else (cancels the change)')) : t('Ask {name}…', { name })}
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
                            }}
                            disabled={busy}
                            inputProps={{ maxLength: 4000 }}
                            // iPhones zoom the page into inputs with text under 16px
                            sx={fullScreen ? { '& textarea': { fontSize: 16 } } : undefined}
                        />
                        {busy ? (
                            <Tooltip title={t('Stop')}>
                                <IconButton color="inherit" aria-label={t('Stop')} sx={buttonSize} onClick={() => abortRef.current?.abort()}><StopIcon /></IconButton>
                            </Tooltip>
                        ) : (
                            <IconButton type="submit" color="primary" sx={buttonSize} disabled={!input.trim()} aria-label={t('Send')}><SendIcon /></IconButton>
                        )}
                    </Box>
                </Paper>
            </Fade>

            {/* The full-screen chat has its own close button */}
            {!(open && fullScreen) && <Tooltip title={open ? '' : name} placement="left">
                <ButtonBase
                    onClick={() => setOpen((o) => !o)}
                    aria-label={open ? t('Close {name}', { name }) : t('Open {name}', { name })}
                    sx={{
                        position: 'fixed',
                        // Phones: under the slide-out menu
                        zIndex: (theme) => (fullScreen ? theme.zIndex.speedDial : theme.zIndex.modal - 1),
                        right: { xs: 16, sm: 24 },
                        bottom: { xs: 16, sm: 24 },
                        borderRadius: '50%',
                        boxShadow: 6,
                        transition: 'transform .15s',
                        '&:hover': { transform: 'scale(1.06)' }
                    }}
                >
                    <AssistantAvatar value={avatar} name={name} size={fullScreen ? 52 : 60} />
                    {(busy || (pending && !open)) && (
                        <Box sx={{ position: 'absolute', top: 2, right: 2, width: 14, height: 14, borderRadius: '50%', bgcolor: pending ? 'warning.main' : 'info.main', border: 2, borderColor: 'background.paper' }} />
                    )}
                </ButtonBase>
            </Tooltip>}
        </>
    );
}

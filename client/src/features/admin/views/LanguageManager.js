import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
    Alert, Box, Button, CircularProgress, FormControlLabel, IconButton, InputAdornment, MenuItem, Paper, Switch, Tab, Table,
    TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, Tabs, TextField, Tooltip, Typography
} from '@mui/material';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import SearchIcon from '@mui/icons-material/Search';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import { useLanguage } from '../../../i18n/LanguageProvider';
import { t } from '../../../i18n';
import { fetchCaptions, saveCaptions, saveSystemLanguage } from '../api/translationsApi';

const GROUPS = [
    { value: 'modules', get label() { return t('Modules'); } },
    { value: 'fields', get label() { return t('Fields'); } },
    { value: 'lists', get label() { return t('List options'); } },
    { value: 'tabs', get label() { return t('Tabs'); } },
    { value: 'interface', get label() { return t('Screen texts'); } }
];

const matches = (caption, search) => [caption.source, caption.standard, caption.custom, caption.context]
    .some((text) => String(text || '').toLowerCase().includes(search));

/*
 * Admin page of the system language and the captions of each language. The language and group shown
 * are kept in the address: saving captions of the language on screen loads the page again.
 */
export default function LanguageManager() {
    const { language: shownLanguage, systemLanguage, languages, refresh } = useLanguage();
    const dialogs = useDialogs();
    const [params, setParams] = useSearchParams();
    const language = languages.some(({ code }) => code === params.get('language')) ? params.get('language') : shownLanguage;
    const group = GROUPS.some(({ value }) => value === params.get('group')) ? params.get('group') : 'modules';

    const [captions, setCaptions] = useState(null);
    // Unsaved texts by caption key
    const [drafts, setDrafts] = useState({});
    const [search, setSearch] = useState('');
    const [onlyChanged, setOnlyChanged] = useState(false);
    const [page, setPage] = useState(0);
    const [rowsPerPage, setRowsPerPage] = useState(25);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let current = true;
        setCaptions(null);
        setDrafts({});
        setError('');
        fetchCaptions(language)
            .then((rows) => current && setCaptions(rows))
            .catch((err) => {
                if (!current) return;
                setCaptions([]);
                setError(err.response?.data?.message || t('Failed to load the captions.'));
            });
        return () => { current = false; };
    }, [language]);

    const rows = useMemo(() => {
        const text = search.trim().toLowerCase();
        return (captions || []).filter((caption) => (
            // A search looks everywhere, not only in the group on screen
            (text ? matches(caption, text) : caption.group === group) && (!onlyChanged || caption.custom)
        ));
    }, [captions, group, search, onlyChanged]);

    const changedCount = Object.keys(drafts).length;
    const lastPage = Math.max(0, Math.ceil(rows.length / rowsPerPage) - 1);
    const shownPage = Math.min(page, lastPage);

    const setParam = (name, value) => {
        setPage(0);
        setParams((previous) => {
            const next = new URLSearchParams(previous);
            next.set(name, value);
            return next;
        }, { replace: true });
    };

    const handleLanguage = async (event, nextLanguage) => {
        if (nextLanguage === language) return;
        if (changedCount) {
            const confirmed = await dialogs.confirm({
                title: t('Discard changes?'),
                message: t('The captions you changed are not saved yet.'),
                confirmText: t('Discard'),
                tone: 'danger'
            });
            if (!confirmed) return;
        }
        setParam('language', nextLanguage);
    };

    const handleDraft = (caption, value) => setDrafts((previous) => {
        const { [caption.key]: dropped, ...others } = previous;
        return value === caption.custom ? others : { ...others, [caption.key]: value };
    });

    const handleSystemLanguage = async (event) => {
        setError('');
        setSaving(true);
        try {
            await saveSystemLanguage(event.target.value);
            dialogs.notify(t('System language saved.'));
            await refresh();
        } catch (err) {
            setError(err.response?.data?.message || t('Failed to save the system language.'));
        } finally {
            setSaving(false);
        }
    };

    const handleSave = async () => {
        setError('');
        setSaving(true);
        try {
            await saveCaptions(language, drafts);
            dialogs.notify(t('Captions saved.'));
            if (language === shownLanguage) {
                await refresh();
            } else {
                setCaptions(await fetchCaptions(language));
                setDrafts({});
            }
        } catch (err) {
            setError(err.response?.data?.message || t('Failed to save the captions.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Box sx={{ p: { xs: 0, sm: 3 } }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, mb: 3, flexWrap: 'wrap' }}>
                <Box sx={{ flex: '1 1 320px' }}>
                    <Typography variant="h5" fontWeight="700">{t('Languages & Captions')}</Typography>
                    <Typography variant="body2" color="text.secondary">
                        {t('The system language applies to everyone who hasn\'t chosen a language in the Preferences tab of their profile.')}
                    </Typography>
                </Box>
                <TextField
                    select
                    size="small"
                    label={t('System language')}
                    value={systemLanguage}
                    onChange={handleSystemLanguage}
                    disabled={saving || changedCount > 0}
                    helperText={changedCount > 0 ? t('Save your captions first.') : undefined}
                    sx={{ minWidth: 200 }}
                >
                    {languages.map(({ code, name }) => <MenuItem key={code} value={code}>{name}</MenuItem>)}
                </TextField>
            </Box>

            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

            <Paper>
                <Tabs value={language} onChange={handleLanguage} sx={{ borderBottom: 1, borderColor: 'divider' }}>
                    {languages.map(({ code, name }) => <Tab key={code} value={code} label={name} disabled={saving} />)}
                </Tabs>

                <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, p: 2, flexWrap: 'wrap' }}>
                    <TextField
                        select
                        size="small"
                        label={t('Show')}
                        value={group}
                        onChange={(event) => setParam('group', event.target.value)}
                        disabled={Boolean(search.trim())}
                        sx={{ minWidth: 160 }}
                    >
                        {GROUPS.map(({ value, label }) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
                    </TextField>
                    <TextField
                        size="small"
                        placeholder={t('Search all captions')}
                        value={search}
                        onChange={(event) => { setSearch(event.target.value); setPage(0); }}
                        slotProps={{
                            input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> },
                            htmlInput: { 'aria-label': t('Search all captions') }
                        }}
                        sx={{ flex: '1 1 220px' }}
                    />
                    <FormControlLabel
                        control={<Switch checked={onlyChanged} onChange={(event) => { setOnlyChanged(event.target.checked); setPage(0); }} />}
                        label={t('Only changed')}
                    />
                    <Button variant="contained" onClick={handleSave} disabled={saving || !changedCount}>
                        {changedCount ? t('Save ({count})', { count: changedCount }) : t('Save')}
                    </Button>
                </Box>

                {!captions ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>
                ) : (
                    <>
                        <TableContainer>
                            <Table size="small" sx={{ minWidth: 640 }}>
                                <TableHead>
                                    <TableRow sx={{ bgcolor: 'surface.subtle' }}>
                                        <TableCell sx={{ width: '30%' }}><strong>{t('Original text')}</strong></TableCell>
                                        <TableCell sx={{ width: '30%' }}><strong>{t('Standard caption')}</strong></TableCell>
                                        <TableCell><strong>{t('Your caption')}</strong></TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {rows.length === 0 && (
                                        <TableRow>
                                            <TableCell colSpan={3} align="center" sx={{ py: 3, color: 'text.secondary' }}>
                                                {t('No captions found.')}
                                            </TableCell>
                                        </TableRow>
                                    )}
                                    {rows.slice(shownPage * rowsPerPage, (shownPage + 1) * rowsPerPage).map((caption) => {
                                        const value = drafts[caption.key] ?? caption.custom;
                                        return (
                                            <TableRow key={caption.key}>
                                                <TableCell sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>
                                                    {caption.source}
                                                    {caption.context && (
                                                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{caption.context}</Typography>
                                                    )}
                                                </TableCell>
                                                <TableCell sx={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{caption.standard}</TableCell>
                                                <TableCell>
                                                    <TextField
                                                        fullWidth
                                                        multiline
                                                        size="small"
                                                        value={value}
                                                        placeholder={caption.standard}
                                                        onChange={(event) => handleDraft(caption, event.target.value)}
                                                        disabled={saving}
                                                        slotProps={{
                                                            htmlInput: { 'aria-label': t('Caption of "{text}"', { text: caption.source }) },
                                                            input: value ? {
                                                                endAdornment: (
                                                                    <Tooltip title={t('Use the standard caption')}>
                                                                        <IconButton
                                                                            size="small"
                                                                            aria-label={t('Use the standard caption')}
                                                                            onClick={() => handleDraft(caption, '')}
                                                                        >
                                                                            <RestartAltIcon fontSize="small" />
                                                                        </IconButton>
                                                                    </Tooltip>
                                                                )
                                                            } : undefined
                                                        }}
                                                    />
                                                </TableCell>
                                            </TableRow>
                                        );
                                    })}
                                </TableBody>
                            </Table>
                        </TableContainer>
                        <TablePagination
                            component="div"
                            count={rows.length}
                            page={shownPage}
                            onPageChange={(event, nextPage) => setPage(nextPage)}
                            rowsPerPage={rowsPerPage}
                            onRowsPerPageChange={(event) => { setRowsPerPage(Number(event.target.value)); setPage(0); }}
                            rowsPerPageOptions={[25, 50, 100]}
                        />
                    </>
                )}
            </Paper>
        </Box>
    );
}

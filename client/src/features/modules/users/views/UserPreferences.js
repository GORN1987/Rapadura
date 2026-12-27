import React, { useState } from 'react';
import { Alert, Box, MenuItem, Paper, TextField, Typography } from '@mui/material';
import DarkModeIcon from '@mui/icons-material/DarkMode';
import LightModeIcon from '@mui/icons-material/LightMode';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { useLanguage } from '../../../../i18n/LanguageProvider';
import { useThemeMode } from '../../../../theme/ThemeModeProvider';
import { useCurrentUser } from '../../../auth/CurrentUserContext';
import api from '../../../../api';
import { rich, t } from '../../../../i18n';

const THEME_OPTIONS = [
    {
        mode: 'dark',
        get label() { return t('Dark'); },
        get description() { return t('Dark navigation and pages. Easier on the eyes in low light.'); },
        Icon: DarkModeIcon,
        preview: { nav: '#111827', page: '#0f172a', card: '#1e293b', line: '#334155' }
    },
    {
        mode: 'light',
        get label() { return t('Light'); },
        get description() { return t('Light navigation and pages.'); },
        Icon: LightModeIcon,
        preview: { nav: '#ffffff', page: '#f9fafb', card: '#ffffff', line: '#e2e8f0' }
    }
];

// Small picture of the app in a theme: navigation bar on the left, a card on the page
const ThemePreview = ({ colors }) => (
    <Box sx={{ display: 'flex', height: 72, borderRadius: '6px', overflow: 'hidden', border: 1, borderColor: 'divider' }}>
        <Box sx={{ width: '24%', bgcolor: colors.nav, borderRight: `1px solid ${colors.line}` }} />
        <Box sx={{ flex: 1, bgcolor: colors.page, p: 1 }}>
            <Box sx={{ height: '100%', bgcolor: colors.card, border: `1px solid ${colors.line}`, borderRadius: '4px', p: 0.75 }}>
                <Box sx={{ height: 6, width: '60%', bgcolor: '#0284c7', borderRadius: 1, mb: 0.75 }} />
                <Box sx={{ height: 4, width: '80%', bgcolor: colors.line, borderRadius: 1, mb: 0.5 }} />
                <Box sx={{ height: 4, width: '45%', bgcolor: colors.line, borderRadius: 1 }} />
            </Box>
        </Box>
    </Box>
);

const getUserName = (user) => user?.display_name || user?.email || (user?.id ? t('user #{id}', { id: user.id }) : t('another account'));

/**
 * "Preferences" tab of a user record: the language and colour theme of the app.
 * Users change their own (applied straight away). Admins can also set another user's preferences,
 * which are saved for that user without changing the admin's own screen. Everyone else sees it read-only.
 */
export default function UserPreferences({ record, recordId }) {
    const currentUser = useCurrentUser();
    const { mode, saveMode } = useThemeMode();
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const { languages, systemLanguage, userLanguage, saveLanguage } = useLanguage();
    const [savedOtherLanguage, setSavedOtherLanguage] = useState(null);
    const [savedOtherMode, setSavedOtherMode] = useState(null);

    const isOwnProfile = currentUser?.id !== undefined && currentUser?.id !== null && String(currentUser.id) === String(recordId);
    const isAdmin = Boolean(currentUser?.is_admin);
    const canChange = isOwnProfile || isAdmin;
    const selectedMode = isOwnProfile ? mode : (savedOtherMode || record?.theme_mode || 'dark');

    const selectedLanguage = isOwnProfile ? userLanguage : (savedOtherLanguage ?? record?.language ?? '');
    const systemLanguageName = languages.find(({ code }) => code === systemLanguage)?.name || systemLanguage;

    const handleLanguage = async (event) => {
        const nextLanguage = event.target.value;
        setError('');
        setSaving(true);
        try {
            if (isOwnProfile) {
                await saveLanguage(nextLanguage);
            } else {
                await api.put('/auth/preferences', { language: nextLanguage || null, userId: recordId });
                setSavedOtherLanguage(nextLanguage);
            }
        } catch (err) {
            setError(err.response?.data?.message || t('Could not save the language. Please try again.'));
        } finally {
            setSaving(false);
        }
    };

    const handleSelect = async (nextMode) => {
        if (!canChange || saving || nextMode === selectedMode) return;
        setError('');
        setSaving(true);
        try {
            if (isOwnProfile) {
                await saveMode(nextMode);
            } else {
                await api.put('/auth/preferences', { themeMode: nextMode, userId: recordId });
                setSavedOtherMode(nextMode);
            }
        } catch (err) {
            setError(err.response?.data?.message || t('Could not save the theme. Please try again.'));
        } finally {
            setSaving(false);
        }
    };

    const recordName = getUserName(record);

    return (
        <Box sx={{ maxWidth: 640 }}>
            {!isOwnProfile && (
                <Alert severity="info" sx={{ mb: 2 }}>
                    {isAdmin
                        ? rich('You are signed in as {name}, so this is someone else\'s profile. As an admin you can set {recordName}\'s preferences; it won\'t change your own screen. To change your own, open your profile from your photo at the top right.', { name: <strong>{getUserName(currentUser)}</strong>, recordName })
                        : rich('You are signed in as {name}, so this is someone else\'s profile. Only they (or an admin) can change it. To change your own preferences, open your profile from your photo at the top right.', { name: <strong>{getUserName(currentUser)}</strong> })}
                </Alert>
            )}

            {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

            <Typography variant="subtitle1" fontWeight={600}>{t('Language')}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {isOwnProfile
                    ? t('Language of the menus, labels and list options for you.')
                    : t('Language used by {recordName}.', { recordName })}
            </Typography>
            <TextField
                select
                size="small"
                value={selectedLanguage}
                onChange={handleLanguage}
                disabled={!canChange || saving}
                slotProps={{ select: { displayEmpty: true }, htmlInput: { 'aria-label': t('Language') } }}
                sx={{ minWidth: 260, mb: 4 }}
            >
                <MenuItem value="">{t('System language ({language})', { language: systemLanguageName })}</MenuItem>
                {languages.map(({ code, name }) => <MenuItem key={code} value={code}>{name}</MenuItem>)}
            </TextField>

            <Typography variant="subtitle1" fontWeight={600}>{t('Colour theme')}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {isOwnProfile
                    ? t('Choose how Rapadura CRM looks for you. The change applies straight away and is saved to your profile.')
                    : t('Theme used by {recordName}.', { recordName })}
            </Typography>

            <Box role="radiogroup" aria-label={t('Colour theme')} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                {THEME_OPTIONS.map(({ mode: optionMode, label, description, Icon, preview }) => {
                    const isSelected = selectedMode === optionMode;
                    return (
                        <Paper
                            key={optionMode}
                            variant="outlined"
                            role="radio"
                            aria-checked={isSelected}
                            aria-disabled={!canChange}
                            tabIndex={canChange ? 0 : -1}
                            onClick={() => handleSelect(optionMode)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    handleSelect(optionMode);
                                }
                            }}
                            sx={{
                                p: 1.5,
                                borderRadius: '10px',
                                borderWidth: 2,
                                borderColor: isSelected ? 'primary.main' : 'divider',
                                cursor: canChange ? 'pointer' : 'default',
                                opacity: !canChange && !isSelected ? 0.55 : 1,
                                '&:hover': canChange && !isSelected ? { borderColor: 'text.secondary' } : {},
                                '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 }
                            }}
                        >
                            <ThemePreview colors={preview} />
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.25 }}>
                                <Icon fontSize="small" sx={{ color: 'text.secondary' }} />
                                <Typography fontWeight={600} sx={{ flex: 1 }}>{label}</Typography>
                                {isSelected && <CheckCircleIcon fontSize="small" color="primary" />}
                            </Box>
                            <Typography variant="caption" color="text.secondary">{description}</Typography>
                        </Paper>
                    );
                })}
            </Box>
        </Box>
    );
}

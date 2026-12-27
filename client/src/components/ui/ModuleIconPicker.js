import React, { useMemo, useState } from 'react';
import {
    Box, Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField,
    IconButton, Tooltip, Typography, InputAdornment
} from '@mui/material';
import { Search as SearchIcon } from '@mui/icons-material';
import { MODULE_ICONS, DEFAULT_MODULE_ICON, getModuleIcon, getModuleIconLabel } from './moduleIcons';
import { t } from '../../i18n';

/**
 * Button showing the module's current icon; opens a searchable grid of the standard icons.
 * `value` / `onChange` work with icon keys (see moduleIcons.js).
 */
function ModuleIconPicker({ value, onChange, disabled = false }) {
    const [open, setOpen] = useState(false);
    const [search, setSearch] = useState('');
    const selectedKey = value || DEFAULT_MODULE_ICON;
    const SelectedIcon = getModuleIcon(selectedKey);

    const visibleIcons = useMemo(() => {
        const term = search.trim().toLowerCase();
        if (!term) return MODULE_ICONS;
        return MODULE_ICONS.filter(({ key, label }) => key.toLowerCase().includes(term) || label.toLowerCase().includes(term));
    }, [search]);

    const handleClose = () => {
        setOpen(false);
        setSearch('');
    };

    const handleSelect = (key) => {
        onChange(key);
        handleClose();
    };

    return (
        <>
            <Button
                variant="outlined"
                fullWidth
                onClick={() => setOpen(true)}
                disabled={disabled}
                startIcon={<SelectedIcon />}
                sx={{ height: 56, justifyContent: 'flex-start', textTransform: 'none', color: 'text.primary', borderColor: 'divider' }}
            >
                <Box sx={{ textAlign: 'left' }}>
                    <Typography variant="caption" color="text.secondary" display="block" lineHeight={1.2}>{t('Module Icon')}</Typography>
                    <Typography variant="body2">{getModuleIconLabel(selectedKey)}</Typography>
                </Box>
            </Button>

            <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
                <DialogTitle sx={{ fontWeight: 700 }}>{t('Choose a Module Icon')}</DialogTitle>
                <DialogContent dividers>
                    <TextField
                        autoFocus
                        fullWidth
                        size="small"
                        placeholder={t('Search icons (e.g. account, case, invoice)')}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        sx={{ mb: 2 }}
                        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
                    />
                    {visibleIcons.length === 0 ? (
                        <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>
                            {t('No icons match "{search}".', { search })}
                        </Typography>
                    ) : (
                        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(52px, 1fr))', gap: 1 }}>
                            {visibleIcons.map(({ key, label, Icon }) => {
                                const isSelected = key === selectedKey;
                                return (
                                    <Tooltip key={key} title={label} arrow>
                                        <IconButton
                                            onClick={() => handleSelect(key)}
                                            aria-label={label}
                                            aria-pressed={isSelected}
                                            sx={{
                                                borderRadius: '8px',
                                                border: '1px solid',
                                                borderColor: isSelected ? 'primary.main' : 'divider',
                                                bgcolor: isSelected ? 'accent.soft' : 'transparent',
                                                color: isSelected ? 'primary.main' : 'text.secondary',
                                                height: 48
                                            }}
                                        >
                                            <Icon />
                                        </IconButton>
                                    </Tooltip>
                                );
                            })}
                        </Box>
                    )}
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 2 }}>
                        {t('Icons from the open-source Material Icons set (Apache 2.0).')}
                    </Typography>
                </DialogContent>
                <DialogActions>
                    <Button onClick={handleClose}>{t('Cancel')}</Button>
                </DialogActions>
            </Dialog>
        </>
    );
}

export default ModuleIconPicker;

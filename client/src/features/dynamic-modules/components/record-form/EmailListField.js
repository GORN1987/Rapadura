import React, { useState } from 'react';
import { Box, Chip, FormHelperText, IconButton, InputAdornment, Link, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import { formatEmailList, getFieldLabel, isValidEmail, parseEmailList } from '../../utils/fieldTypes';
import { t } from '../../../../i18n';

/**
 * Read-only list of an EMAIL value's addresses, the primary (first) one marked when there are several.
 */
export function EmailListDisplay({ value }) {
    const addresses = parseEmailList(value);
    return (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75 }}>
            {addresses.map((address, index) => (
                <Box key={address} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                    <Link href={`mailto:${address}`} onClick={(e) => e.stopPropagation()} underline="hover" variant="body2">
                        {address}
                    </Link>
                    {index === 0 && addresses.length > 1 && (
                        <Chip label={t('Primary')} size="small" color="primary" variant="outlined" sx={{ height: 18, fontSize: '0.65rem' }} />
                    )}
                    {index < addresses.length - 1 && <Typography variant="body2" color="text.disabled">·</Typography>}
                </Box>
            ))}
        </Box>
    );
}

/**
 * Editor of an EMAIL field: several addresses, one of them (starred) the primary. The value is
 * stored as "primary@x.com, other@y.com", the primary first.
 * `compact` (inline list editing) edits the list as text: the first address is the primary.
 */
export default function EmailListField({ col, value, error, compact = false, onChange, onBlur }) {
    const [draft, setDraft] = useState('');
    const [draftError, setDraftError] = useState('');
    const label = getFieldLabel(col);
    const addresses = parseEmailList(value);

    if (compact) {
        return (
            <TextField
                fullWidth
                size="small"
                error={Boolean(error)}
                helperText={error || ''}
                placeholder={t('primary@example.com, other@example.com')}
                inputProps={{ 'aria-label': label }}
                value={value ?? ''}
                onChange={(e) => onChange(e.target.value)}
                onBlur={onBlur}
            />
        );
    }

    const commit = (list) => onChange(formatEmailList(list));

    // Adds what was typed (one or more addresses); false when an address is invalid
    const addDraft = () => {
        const typed = parseEmailList(draft);
        if (!typed.length) return true;
        const invalid = typed.find((address) => !isValidEmail(address));
        if (invalid) {
            setDraftError(t('"{invalid}" is not a valid email address.', { invalid }));
            return false;
        }
        commit([...addresses, ...typed]);
        setDraft('');
        setDraftError('');
        return true;
    };

    const makePrimary = (address) => commit([address, ...addresses.filter((other) => other !== address)]);
    const remove = (address) => commit(addresses.filter((other) => other !== address));

    const handleKeyDown = (e) => {
        if (['Enter', ',', ';', 'Tab'].includes(e.key) && draft.trim()) {
            if (e.key !== 'Tab') e.preventDefault();
            addDraft();
        } else if (e.key === 'Backspace' && !draft && addresses.length) {
            remove(addresses[addresses.length - 1]);
        }
    };

    // An address typed but not added yet is kept when leaving the field
    const handleBlur = () => {
        addDraft();
        onBlur?.();
    };

    return (
        <Box>
            <Typography variant="caption" color={error ? 'error' : 'text.secondary'}>
                {label}{col.isRequired ? ' *' : ''}
            </Typography>
            {addresses.length > 0 && (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, my: 0.75 }}>
                    {addresses.map((address, index) => {
                        const isPrimary = index === 0;
                        return (
                            <Chip
                                key={address}
                                size="small"
                                variant={isPrimary ? 'filled' : 'outlined'}
                                color={isPrimary ? 'primary' : 'default'}
                                label={address}
                                onDelete={() => remove(address)}
                                icon={isPrimary ? <StarIcon /> : <StarBorderIcon />}
                                onClick={isPrimary ? undefined : () => makePrimary(address)}
                                title={isPrimary ? t('Primary address') : t('Make this the primary address')}
                            />
                        );
                    })}
                </Box>
            )}
            <TextField
                fullWidth
                size="small"
                type="email"
                placeholder={addresses.length ? t('Add another email address') : t('Add an email address')}
                error={Boolean(draftError || error)}
                inputProps={{ 'aria-label': t('Add {label}', { label }) }}
                value={draft}
                onChange={(e) => { setDraft(e.target.value); setDraftError(''); }}
                onKeyDown={handleKeyDown}
                onBlur={handleBlur}
                slotProps={{
                    input: {
                        endAdornment: (
                            <InputAdornment position="end">
                                <IconButton size="small" onClick={addDraft} disabled={!draft.trim()} title={t('Add address')}>
                                    <AddIcon fontSize="small" />
                                </IconButton>
                            </InputAdornment>
                        )
                    }
                }}
            />
            <FormHelperText error={Boolean(draftError || error)}>
                {draftError || error || (addresses.length > 1 ? t('The starred address is the primary one: click another star to change it.') : ' ')}
            </FormHelperText>
        </Box>
    );
}

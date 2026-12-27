import React, { useState } from 'react';
import useOpenRelatedRecord from '../../hooks/useOpenRelatedRecord';
import { Box, ButtonBase, Chip, FormHelperText, IconButton, Tooltip, Typography } from '@mui/material';
import LinkIcon from '@mui/icons-material/Link';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import RelationshipPickerModal from '../../../../components/ui/RelationshipPickerModal';
import useRelatedRecordLabel from '../../hooks/useRelatedRecordLabel';
import { cacheRecordLabel } from '../../utils/relatedRecordLabels';
import { formatTableName, getFieldLabel, isEmptyValue } from '../../utils/fieldTypes';
import { t } from '../../../../i18n';

const ACCENT = 'primary.main';

const actionPillSx = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 0.5,
    px: 1.25,
    py: 0.5,
    borderRadius: '6px',
    bgcolor: ACCENT,
    color: 'primary.contrastText',
    fontSize: 13,
    fontWeight: 600,
    flexShrink: 0
};

const boxButtonSx = (compact) => ({
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: compact ? 1 : 1.5,
    px: compact ? 1 : 1.5,
    py: compact ? 0.5 : 1.25,
    textAlign: 'left',
    borderRadius: '8px'
});

/**
 * Editable relationship field: a clickable picker box that opens the related-record picker,
 * styled so it is clearly distinct from a regular text input.
 * `compact` renders only the picker box (no label row or hints) so it fits in a table cell.
 */
export default function RelationshipField({ col, value, error, onChange, compact = false }) {
    const [pickerOpen, setPickerOpen] = useState(false);
    const openRelatedRecord = useOpenRelatedRecord();
    const relatedTable = col.relatedTable;
    const tableLabel = formatTableName(relatedTable || '');
    const hasValue = !isEmptyValue(value);
    const recordLabel = useRelatedRecordLabel(relatedTable, value);
    const fieldLabel = getFieldLabel(col);

    const openPicker = (e) => {
        e.stopPropagation();
        if (relatedTable) setPickerOpen(true);
    };

    const openRecord = (e) => {
        e.stopPropagation();
        if (relatedTable) openRelatedRecord(relatedTable, value);
    };

    const handleSelect = (record) => {
        if (record) {
            cacheRecordLabel(relatedTable, record);
            onChange(record.id);
        }
        setPickerOpen(false);
    };

    const handleClear = (e) => {
        e.stopPropagation();
        onChange(null);
    };

    const helperText = error
        || (compact ? '' : (!relatedTable
            ? t('No related table is configured for this field.')
            : col.description || t('Click the box to pick a record from {tableLabel}.', { tableLabel })));

    return (
        <Box sx={{ width: '100%' }}>
            {/* Label row with a "linked record" badge so the field type is obvious */}
            {!compact && <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1, gap: 1 }}>
                <Typography
                    variant="body2"
                    sx={{ fontWeight: 600, color: error ? 'error.main' : 'text.primary' }}
                >
                    {fieldLabel}{col.isRequired && ' *'}
                </Typography>
                {relatedTable && (
                    <Chip
                        icon={<LinkIcon sx={{ fontSize: 16 }} />}
                        label={t('Linked to {tableLabel}', { tableLabel })}
                        size="small"
                        sx={{ bgcolor: 'accent.soft', color: ACCENT, fontWeight: 600, '& .MuiChip-icon': { color: ACCENT } }}
                    />
                )}
            </Box>}

            <Box
                sx={{
                    display: 'flex',
                    alignItems: 'center',
                    width: '100%',
                    borderRadius: '8px',
                    borderWidth: '1.5px',
                    borderStyle: hasValue ? 'solid' : 'dashed',
                    borderColor: error ? 'error.main' : ACCENT,
                    bgcolor: hasValue ? 'background.paper' : 'accent.softer',
                    transition: 'all 0.2s ease',
                    opacity: relatedTable ? 1 : 0.6,
                    '&:hover': relatedTable ? { bgcolor: 'accent.soft' } : {}
                }}
            >
                {hasValue ? (
                    <>
                        {/* The chosen record: clicking it opens the related record */}
                        <Tooltip title={relatedTable ? t('Open {tableLabel} record', { tableLabel }) : ''}>
                            <ButtonBase
                                onClick={openRecord}
                                disabled={!relatedTable}
                                aria-label={t('Open {fieldLabel} record', { fieldLabel })}
                                sx={{ ...boxButtonSx(compact), flex: 1, minWidth: 0 }}
                            >
                                <LinkIcon sx={{ color: ACCENT }} />
                                <Box sx={{ flex: 1, minWidth: 0 }}>
                                    <Typography
                                        variant="body2"
                                        noWrap
                                        sx={{ fontWeight: 600, color: ACCENT, '.MuiButtonBase-root:hover &': { textDecoration: 'underline' } }}
                                    >
                                        {recordLabel || t('Record #{value}', { value })}
                                    </Typography>
                                    {!compact && (
                                        <Typography variant="caption" color="text.secondary">
                                            {t('ID #{value}', { value })}
                                        </Typography>
                                    )}
                                </Box>
                            </ButtonBase>
                        </Tooltip>

                        {/* The search button keeps opening the picker to change the record */}
                        {compact ? (
                            <Tooltip title={t('Change linked record')}>
                                <span>
                                    <IconButton size="small" aria-label={t('Change {fieldLabel}', { fieldLabel })} onClick={openPicker} disabled={!relatedTable}>
                                        <SearchIcon fontSize="small" sx={{ color: ACCENT }} />
                                    </IconButton>
                                </span>
                            </Tooltip>
                        ) : (
                            <ButtonBase
                                onClick={openPicker}
                                disabled={!relatedTable}
                                aria-label={t('Change {fieldLabel}', { fieldLabel })}
                                sx={{ ...actionPillSx, bgcolor: 'transparent', color: ACCENT, border: 1, borderColor: ACCENT, ml: 1 }}
                            >
                                <SearchIcon sx={{ fontSize: 16 }} />{' '}{t('Change')}
                            </ButtonBase>
                        )}
                    </>
                ) : (
                    <ButtonBase
                        onClick={openPicker}
                        disabled={!relatedTable}
                        aria-label={t('Choose {fieldLabel}', { fieldLabel })}
                        sx={{ ...boxButtonSx(compact), flex: 1 }}
                    >
                        <SearchIcon sx={{ color: ACCENT }} />
                        <Typography variant="body2" sx={{ flex: 1, color: 'text.secondary', textTransform: 'none' }}>
                            {relatedTable
                                ? (compact ? t('Choose…') : t('Click to choose a {tableLabel} record', { tableLabel }))
                                : t('Picker unavailable')}
                        </Typography>
                        {relatedTable && !compact && (
                            <Box component="span" sx={actionPillSx}>
                                <SearchIcon sx={{ fontSize: 16 }} />{' '}{t('Browse')}
                            </Box>
                        )}
                    </ButtonBase>
                )}

                {hasValue && (
                    <Tooltip title={t('Remove link')}>
                        <IconButton size="small" aria-label={t('Clear {fieldLabel}', { fieldLabel })} onClick={handleClear} sx={{ mr: 1 }}>
                            <CloseIcon fontSize="small" />
                        </IconButton>
                    </Tooltip>
                )}
            </Box>

            {helperText && (
                <FormHelperText error={Boolean(error)} sx={{ mx: 0.5 }}>
                    {helperText}
                </FormHelperText>
            )}

            {pickerOpen && (
                <RelationshipPickerModal
                    open
                    tableName={relatedTable}
                    onClose={() => setPickerOpen(false)}
                    onSelectRecord={handleSelect}
                />
            )}
        </Box>
    );
}

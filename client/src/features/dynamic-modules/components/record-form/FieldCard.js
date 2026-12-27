import React from 'react';
import { Box, Paper, Tooltip, Typography } from '@mui/material';
import EditIcon from '@mui/icons-material/Edit';
import LinkIcon from '@mui/icons-material/Link';
import FieldInput from './FieldInput';
import FieldDisplayValue from './FieldDisplayValue';
import { isRelationshipField } from '../../utils/fieldTypes';
import { t } from '../../../../i18n';

/**
 * Card wrapping a single field. Shows the value in view mode and the input in edit mode.
 */
export default function FieldCard({
    tableName,
    col,
    value,
    error,
    isEditable,
    canClickToEdit,
    onActivate,
    onChange,
    onBlur
}) {
    if (!col || col.hidden) return null;

    const isRelationship = isRelationshipField(col);
    const hasError = Boolean(error);

    return (
        <Paper
            variant="outlined"
            onClick={canClickToEdit ? onActivate : undefined}
            sx={{
                p: 2,
                mb: 2,
                width: '100%',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                borderRadius: '8px',
                transition: 'all 0.2s ease',
                bgcolor: isEditable ? 'background.paper' : 'surface.subtle',
                borderColor: hasError ? 'error.main' : isEditable ? 'primary.main' : 'divider',
                cursor: canClickToEdit ? 'pointer' : 'default',
                '&:hover': canClickToEdit ? {
                    borderColor: 'primary.main',
                    bgcolor: 'accent.softer'
                } : {}
            }}
        >
            {isEditable ? (
                <FieldInput tableName={tableName} col={col} value={value} error={error} onChange={onChange} onBlur={onBlur} />
            ) : (
                <Box sx={{ width: '100%' }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}>
                        <Typography
                            variant="caption"
                            sx={{ color: 'text.secondary', fontWeight: 600, textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: 0.5 }}
                        >
                            {isRelationship && <LinkIcon sx={{ fontSize: 14, color: 'primary.main' }} />}
                            {col.label || col.name.replace(/_/g, ' ')}
                        </Typography>
                        {canClickToEdit && (
                            <Tooltip title={isRelationship ? t('Click to choose a linked record') : t('Click to edit field')}>
                                <EditIcon sx={{ fontSize: 14, color: 'action.active', opacity: 0.6 }} />
                            </Tooltip>
                        )}
                    </Box>

                    <Box sx={{ pt: 0.5 }}>
                        <FieldDisplayValue col={col} value={value} />
                    </Box>
                </Box>
            )}
        </Paper>
    );
}

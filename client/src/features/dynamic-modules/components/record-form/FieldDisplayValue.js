import React from 'react';
import useOpenRelatedRecord from '../../hooks/useOpenRelatedRecord';
import { Box, Chip, Typography } from '@mui/material';
import LinkIcon from '@mui/icons-material/Link';
import GroupsIcon from '@mui/icons-material/Groups';
import useRelatedRecordLabel from '../../hooks/useRelatedRecordLabel';
import { FileLink } from './FileField';
import { EmailListDisplay } from './EmailListField';
import {
    formatDateTime, getListOptionLabel, isBooleanField, isDateField, isEmailField, isEmptyValue, isFileField, isListField,
    isPasswordField, isRelationshipField, isTeamsField
} from '../../utils/fieldTypes';
import { t } from '../../../../i18n';

export const TeamChips = ({ teams }) => (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
        {(Array.isArray(teams) ? teams : []).map((team) => (
            <Chip key={team.id} icon={<GroupsIcon />} label={team.name} size="small" variant="outlined" />
        ))}
    </Box>
);

const RelationshipValue = ({ col, value }) => {
    const recordLabel = useRelatedRecordLabel(col.relatedTable, value);
    const openRelatedRecord = useOpenRelatedRecord();

    // Stop propagation so opening the record doesn't also trigger the card's click-to-edit
    const openRecord = (e) => {
        e.stopPropagation();
        openRelatedRecord(col.relatedTable, value);
    };

    return (
        <Chip
            icon={<LinkIcon sx={{ fontSize: 16 }} />}
            label={`${recordLabel || t('Record')} · #${value}`}
            size="small"
            variant="outlined"
            onClick={col.relatedTable ? openRecord : undefined}
            title={col.relatedTable ? t('Open linked record') : undefined}
            sx={{ color: 'primary.main', borderColor: 'primary.main', fontWeight: 600, '& .MuiChip-icon': { color: 'primary.main' } }}
        />
    );
};

/**
 * Read-only presentation of a field value (used when the field is not in edit mode).
 */
export default function FieldDisplayValue({ col, value }) {
    if (isTeamsField(col) && Array.isArray(value) && value.length > 0) {
        return <TeamChips teams={value} />;
    }

    // Password values are never sent to the client
    if (isPasswordField(col)) {
        return (
            <Typography variant="body2" sx={{ color: 'text.disabled', fontStyle: 'italic' }}>
                {t('Hidden')}
            </Typography>
        );
    }

    if (isEmptyValue(value)) {
        return (
            <Typography variant="body2" sx={{ color: 'text.disabled', fontStyle: 'italic' }}>
                {isRelationshipField(col) ? t('No linked record') : isFileField(col) ? t('No file') : t('N/A')}
            </Typography>
        );
    }

    if (isRelationshipField(col)) {
        return <RelationshipValue col={col} value={value} />;
    }

    if (isBooleanField(col)) {
        const isTrue = value === true || value === 1 || value === '1' || value === 'true';
        return <Chip label={isTrue ? t('Yes') : t('No')} size="small" color={isTrue ? 'success' : 'default'} />;
    }

    if (isFileField(col)) return <FileLink value={value} />;

    if (isEmailField(col)) return <EmailListDisplay value={value} />;

    if (isDateField(col)) return formatDateTime(value);

    if (isListField(col)) return getListOptionLabel(col, value);

    return String(value);
}

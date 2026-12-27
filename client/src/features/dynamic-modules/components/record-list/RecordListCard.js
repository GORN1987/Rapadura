import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Card, CardActionArea, IconButton, Tooltip, Typography } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import { CellValue } from './RecordListRow';
import { getFileName, isEmptyValue, isFileField } from '../../utils/fieldTypes';
import { t } from '../../../../i18n';

// Columns shown under the record name on a card; the rest stay in the record itself
const MAX_CARD_FIELDS = 4;

/**
 * A record in the module list on phones: the record name as the title and the first
 * list columns as label/value pairs. Tapping the card opens the record.
 */
export default function RecordListCard({ columns, row, nameColumns = [], recordPath, hasDeletePermission, onDelete }) {
    const rowId = row?.id ?? row?._id;
    const nameKeys = new Set(nameColumns.map((col) => col.name));

    const title = nameColumns
        .map((col) => row[col.name])
        .filter((value) => !isEmptyValue(value))
        .join(' ') || t('Record #{rowId}', { rowId });

    const detailColumns = columns.filter((col) => !nameKeys.has(col.name)).slice(0, MAX_CARD_FIELDS);

    return (
        <Card variant="outlined" sx={{ display: 'flex', alignItems: 'stretch' }}>
            <CardActionArea component={RouterLink} to={recordPath} sx={{ flex: 1, minWidth: 0, p: 1.5 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 600, color: 'primary.main', overflowWrap: 'anywhere', lineHeight: 1.3 }}>
                    {String(title)}
                </Typography>

                {detailColumns.length > 0 && (
                    <Box
                        component="dl"
                        sx={{
                            m: 0,
                            mt: 1,
                            display: 'grid',
                            gridTemplateColumns: 'minmax(80px, 38%) 1fr',
                            columnGap: 1.5,
                            rowGap: 0.5
                        }}
                    >
                        {detailColumns.map((col) => (
                            <React.Fragment key={col.name}>
                                <Typography component="dt" variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere', pt: '2px' }}>
                                    {col.label || col.name}
                                </Typography>
                                <Typography component="dd" variant="body2" sx={{ m: 0, minWidth: 0, overflowWrap: 'anywhere' }}>
                                    {/* The whole card is a link, so files show their name instead of a nested link */}
                                    {isFileField(col) && !isEmptyValue(row[col.name])
                                        ? getFileName(row[col.name])
                                        : <CellValue col={col} value={row[col.name]} />}
                                </Typography>
                            </React.Fragment>
                        ))}
                    </Box>
                )}
            </CardActionArea>

            {hasDeletePermission && (
                <Box sx={{ display: 'flex', alignItems: 'flex-start', p: 0.5, borderLeft: 1, borderColor: 'divider' }}>
                    <Tooltip title={t('Delete Record')}>
                        <IconButton color="error" onClick={onDelete} aria-label={t('Delete {title}', { title })}>
                            <DeleteIcon fontSize="small" />
                        </IconButton>
                    </Tooltip>
                </Box>
            )}
        </Card>
    );
}

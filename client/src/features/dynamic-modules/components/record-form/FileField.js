import React, { useRef, useState } from 'react';
import { Box, Button, CircularProgress, FormHelperText, IconButton, Link, Tooltip, Typography } from '@mui/material';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import CloseIcon from '@mui/icons-material/Close';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { getUploadedFileUrl, uploadFieldFile } from '../../api/moduleRecordsApi';
import { getFileName, getFieldLabel, isEmptyValue } from '../../utils/fieldTypes';
import { t } from '../../../../i18n';

/**
 * Link to the file of a FILE field; opens (or downloads) it in a new tab.
 */
export const FileLink = ({ value }) => (
    <Link
        href={getUploadedFileUrl(value)}
        target="_blank"
        rel="noopener noreferrer"
        underline="hover"
        onClick={(e) => e.stopPropagation()}
        sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, fontWeight: 600, wordBreak: 'break-all' }}
    >
        <AttachFileIcon sx={{ fontSize: 16 }} />
        {getFileName(value)}
    </Link>
);

/**
 * Upload control of a FILE field: the chosen file is stored on the server right away and the field
 * value becomes its path (saved with the record). `compact` drops the label and hints for table cells.
 */
export default function FileField({ tableName, col, value, error, onChange, compact = false }) {
    const inputRef = useRef(null);
    const [uploading, setUploading] = useState(false);
    const [uploadError, setUploadError] = useState('');
    const label = getFieldLabel(col);
    const hasFile = !isEmptyValue(value);
    const message = uploadError || error;

    const handleFileChosen = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        setUploading(true);
        setUploadError('');
        try {
            onChange(await uploadFieldFile(tableName, file), { touch: true });
        } catch (err) {
            console.error('Error uploading file:', err);
            setUploadError(err.response?.data?.message || t('Failed to upload the file.'));
        } finally {
            setUploading(false);
        }
    };

    return (
        <Box onClick={(e) => e.stopPropagation()} sx={{ width: '100%' }}>
            {!compact && (
                <Typography variant="caption" sx={{ display: 'block', mb: 0.5, color: message ? 'error.main' : 'text.secondary' }}>
                    {label}{col.isRequired ? ' *' : ''}
                </Typography>
            )}

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                {hasFile && <FileLink value={value} />}
                {hasFile && !col.isRequired && (
                    <Tooltip title={t('Remove file')}>
                        <IconButton size="small" aria-label={t('Remove file')} onClick={() => onChange('', { touch: true })} disabled={uploading}>
                            <CloseIcon fontSize="small" />
                        </IconButton>
                    </Tooltip>
                )}
                <Button
                    size="small"
                    variant="outlined"
                    color={message ? 'error' : 'primary'}
                    startIcon={uploading ? <CircularProgress size={14} /> : <UploadFileIcon />}
                    onClick={() => inputRef.current?.click()}
                    disabled={uploading}
                >
                    {hasFile ? t('Replace') : t('Upload file')}
                </Button>
                <input ref={inputRef} type="file" hidden aria-label={label} onChange={handleFileChosen} />
            </Box>

            {message && <FormHelperText error>{message}</FormHelperText>}
            {!message && !compact && col.description && <FormHelperText>{col.description}</FormHelperText>}
        </Box>
    );
}

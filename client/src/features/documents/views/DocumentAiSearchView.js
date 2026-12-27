import React from 'react';
import { Box, Typography } from '@mui/material';
import DocumentAiSearch from '../components/DocumentAiSearch';
import { t } from '../../../i18n';

// Document AI Search page: searches the documents of every module (or the one picked)
export default function DocumentAiSearchView() {
    return (
        <Box sx={{ maxWidth: 1200 }}>
            <Typography variant="h4" fontWeight={700} gutterBottom>{t('Document AI Search')}</Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
                {t('Describe what you are looking for: the AI reads every file attached to the records you can see (PDFs, scanned documents and images) and flags the pertinent ones for you to review.')}
            </Typography>
            <DocumentAiSearch />
        </Box>
    );
}

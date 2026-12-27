// src/features/admin/views/AdminHubView.js
import React from 'react';
import { Link } from 'react-router-dom';
import { Box, Typography, Grid, Card, CardActionArea, CardContent } from '@mui/material';
import { t } from '../../../i18n';

export default function AdminHubView({ options }) {
    return (
        <Box>
            <Typography variant="h4" gutterBottom fontWeight="700" sx={{ color: 'text.primary', mb: 1 }}>
                {t('Admin Configuration Control')}
            </Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mb: 4 }}>
                {t('Select an advanced administrative tool to manage metadata architecture styles or IMAP pipelines.')}
            </Typography>
            <Grid container spacing={3}>
                {options.map((option) => (
                    <Grid size={{ xs: 12, sm: 6 }} key={option.id}>
                        <Card sx={{ height: '100%', borderRadius: '12px', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.05)' }}>
                            <CardActionArea component={Link} to={option.path} sx={{ height: '100%', p: 2 }}>
                                <CardContent>
                                    <Box sx={{ mb: 2 }}>{option.icon}</Box>
                                    <Typography variant="h6" fontWeight="600" gutterBottom>{option.text}</Typography>
                                    <Typography variant="body2" color="text.secondary">{option.desc}</Typography>
                                </CardContent>
                            </CardActionArea>
                        </Card>
                    </Grid>
                ))}
            </Grid>
        </Box>
    );
}
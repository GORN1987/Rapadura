import React from 'react';
import {
    Box, TextField, FormControl, InputLabel, Select, MenuItem, Typography, Card, CardActionArea, CardContent, Alert
} from '@mui/material';
import TableRowsIcon from '@mui/icons-material/TableRows';
import FunctionsIcon from '@mui/icons-material/Functions';
import { REPORT_TYPES, collectConditions } from '../../utils/reportDefinition';
import { t } from '../../../../i18n';

const TYPE_ICONS = { list: TableRowsIcon, aggregate: FunctionsIcon };

export default function ModuleStep({ definition, modules, onNameChange, onModuleChange, onTypeChange }) {
    const hasConfiguration = definition.columns.length > 0 || collectConditions(definition.filters).length > 0;

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3, maxWidth: 720 }}>
            <TextField
                size="small"
                label={t('Report name')}
                value={definition.name}
                onChange={(e) => onNameChange(e.target.value)}
                required
            />

            <FormControl size="small" required>
                <InputLabel>{t('Module')}</InputLabel>
                <Select
                    value={modules.some((m) => m.table_name === definition.module) ? definition.module : ''}
                    label={t('Module')}
                    onChange={(e) => onModuleChange(e.target.value)}
                >
                    {modules.map((mod) => (
                        <MenuItem key={mod.table_name} value={mod.table_name}>
                            {mod.display_name || mod.table_name}
                        </MenuItem>
                    ))}
                </Select>
            </FormControl>
            {hasConfiguration && (
                <Alert severity="info" sx={{ mt: -2 }}>
                    {t('Changing the module clears the columns and filters chosen in the next steps.')}
                </Alert>
            )}

            <Box>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('Report type')}</Typography>
                <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
                    {REPORT_TYPES.map((type) => {
                        const Icon = TYPE_ICONS[type.value];
                        const selected = definition.type === type.value;
                        return (
                            <Card
                                key={type.value}
                                variant="outlined"
                                sx={{
                                    flex: '1 1 240px',
                                    borderColor: selected ? 'primary.main' : undefined,
                                    borderWidth: selected ? 2 : 1
                                }}
                            >
                                <CardActionArea onClick={() => onTypeChange(type.value)} sx={{ height: '100%' }}>
                                    <CardContent sx={{ display: 'flex', gap: 2, alignItems: 'flex-start' }}>
                                        <Icon color={selected ? 'primary' : 'action'} />
                                        <Box>
                                            <Typography fontWeight={600}>{type.label}</Typography>
                                            <Typography variant="body2" color="text.secondary">{type.description}</Typography>
                                        </Box>
                                    </CardContent>
                                </CardActionArea>
                            </Card>
                        );
                    })}
                </Box>
            </Box>
        </Box>
    );
}

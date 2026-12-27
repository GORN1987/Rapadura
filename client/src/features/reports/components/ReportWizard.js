import React, { useEffect, useMemo, useState } from 'react';
import {
    Box, Paper, Typography, Stepper, Step, StepButton, Button, Alert, CircularProgress, Divider
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import VisibilityIcon from '@mui/icons-material/Visibility';
import ModuleStep from './steps/ModuleStep';
import ColumnsStep from './steps/ColumnsStep';
import FiltersStep from './steps/FiltersStep';
import { ReportChart, ReportTable } from './ReportResults';
import {
    adaptColumnsToType, buildSources, collectConditions, emptyDefinition, emptyFilterGroup, findField, isGrouping,
    pruneFilterGroup, toFilterGroup
} from '../utils/reportDefinition';
import api from '../../../api';
import useIsMobile from '../../../hooks/useIsMobile';
import { t } from '../../../i18n';

const getSteps = () => [t('Module & type'), t('Columns'), t('Filters')];

const errorMessage = (err, fallback) => err?.response?.data?.message || fallback;

// Returns the reason a step is incomplete, or null when it is valid
const validateStep = (step, definition, sources) => {
    if (step === 0) {
        if (!definition.name.trim()) return t('Enter a report name.');
        if (!definition.module) return t('Select a module.');
        return null;
    }
    if (step === 1) {
        if (!definition.columns.length) return t('Add at least one column.');
        if (definition.columns.some((col) => !findField(sources, col.source, col.field).field)) {
            return t('Some columns are no longer available: remove them to continue.');
        }
        if (definition.type === 'aggregate' && !definition.columns.some((col) => !isGrouping(col.aggregate))) {
            return t('Add at least one column with a calculation (Count, Sum, ...).');
        }
        return null;
    }
    if (collectConditions(definition.filters).some((f) => !findField(sources, f.source, f.field).field)) {
        return t('Some filters are no longer available: remove them to save.');
    }
    return null;
};

const toPayload = (definition) => ({
    name: definition.name.trim(),
    config: {
        type: definition.type,
        module: definition.module,
        columns: definition.columns,
        filters: pruneFilterGroup(definition.filters),
        chart: definition.type === 'aggregate' ? definition.chart : 'none'
    }
});

export default function ReportWizard({ report, modules, onCancel, onSaved }) {
    const steps = getSteps();
    const isMobile = useIsMobile();
    const isEdit = Boolean(report);
    const [definition, setDefinition] = useState(() => (
        report
            ? { ...emptyDefinition(), ...report.config, filters: toFilterGroup(report.config?.filters), name: report.name || '' }
            : emptyDefinition()
    ));
    const [activeStep, setActiveStep] = useState(0);
    const [schema, setSchema] = useState(null);
    const [schemaLoading, setSchemaLoading] = useState(false);
    const [schemaError, setSchemaError] = useState('');
    const [preview, setPreview] = useState(null);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');

    useEffect(() => {
        if (!definition.module) {
            setSchema(null);
            return undefined;
        }
        let cancelled = false;
        setSchemaLoading(true);
        setSchemaError('');
        api.get(`/reports/schema/${definition.module}`)
            .then((res) => { if (!cancelled) setSchema(res.data); })
            .catch((err) => {
                if (!cancelled) {
                    setSchema(null);
                    setSchemaError(errorMessage(err, t('Failed to load the fields of this module.')));
                }
            })
            .finally(() => { if (!cancelled) setSchemaLoading(false); });
        return () => { cancelled = true; };
    }, [definition.module]);

    const sources = useMemo(() => buildSources(schema), [schema]);
    const schemaReady = Boolean(schema) && !schemaLoading;
    const stepError = validateStep(activeStep, definition, sources);
    const canContinue = !stepError && (activeStep === 0 || schemaReady);

    const update = (patch) => {
        setDefinition((prev) => ({ ...prev, ...patch }));
        setPreview(null);
        setSaveError('');
    };

    const handleModuleChange = (module) => {
        if (module === definition.module) return;
        update({ module, columns: [], filters: emptyFilterGroup() });
    };

    const handleTypeChange = (type) => {
        if (type === definition.type) return;
        update({
            type,
            columns: adaptColumnsToType(definition.columns, type),
            chart: type === 'aggregate' ? 'bar' : 'none'
        });
    };

    // A step can be opened once every step before it is complete
    const canOpenStep = (step) => {
        for (let i = 0; i < step; i += 1) {
            if (validateStep(i, definition, sources)) return false;
        }
        return step === 0 || schemaReady;
    };

    const handlePreview = async () => {
        setPreviewLoading(true);
        try {
            const res = await api.post('/reports/preview', toPayload(definition));
            setPreview({ columns: res.data.columns || [], rows: res.data.rows || [] });
        } catch (err) {
            setPreview({ error: errorMessage(err, t('Failed to run the preview.')) });
        } finally {
            setPreviewLoading(false);
        }
    };

    const handleSave = async () => {
        setSaving(true);
        setSaveError('');
        try {
            if (isEdit) {
                await api.put(`/reports/${report.id}`, toPayload(definition));
            } else {
                await api.post('/reports', toPayload(definition));
            }
            onSaved();
        } catch (err) {
            setSaveError(errorMessage(err, t('Failed to save the report.')));
        } finally {
            setSaving(false);
        }
    };

    const renderStep = () => {
        if (activeStep === 0) {
            return (
                <ModuleStep
                    definition={definition}
                    modules={modules}
                    onNameChange={(name) => update({ name })}
                    onModuleChange={handleModuleChange}
                    onTypeChange={handleTypeChange}
                />
            );
        }
        if (schemaLoading) {
            return <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}><CircularProgress /></Box>;
        }
        if (activeStep === 1) {
            return (
                <ColumnsStep
                    definition={definition}
                    sources={sources}
                    onColumnsChange={(columns) => update({ columns })}
                    onChartChange={(chart) => update({ chart })}
                />
            );
        }
        return (
            <FiltersStep
                definition={definition}
                sources={sources}
                onFiltersChange={(filters) => update({ filters })}
            />
        );
    };

    const isLastStep = activeStep === steps.length - 1;

    return (
        <Box sx={{ p: { xs: 0, sm: 3 } }}>
            <Button startIcon={<ArrowBackIcon />} onClick={onCancel} sx={{ mb: 2 }}>
                {t('Back to Reports List')}
            </Button>

            <Paper sx={{ p: { xs: 2, sm: 3 } }}>
                <Typography variant="h6" fontWeight="700" sx={{ mb: 3 }}>
                    {isEdit ? t('Edit Report') : t('Create New Report')}
                </Typography>

                {/* Labels go under the step numbers on phones so all steps fit across */}
                <Stepper nonLinear alternativeLabel={isMobile} activeStep={activeStep} sx={{ mb: 4 }}>
                    {steps.map((label, index) => (
                        <Step key={label} completed={index < activeStep && !validateStep(index, definition, sources)}>
                            <StepButton onClick={() => setActiveStep(index)} disabled={!canOpenStep(index)}>
                                {label}
                            </StepButton>
                        </Step>
                    ))}
                </Stepper>

                {schemaError && activeStep > 0 && <Alert severity="error" sx={{ mb: 2 }}>{schemaError}</Alert>}

                {renderStep()}

                {isLastStep && preview && (
                    <Box sx={{ mt: 4 }}>
                        <Divider sx={{ mb: 2 }} />
                        <Typography variant="subtitle1" fontWeight={600} sx={{ mb: 2 }}>
                            {preview.rows ? t('Preview (first {count} rows)', { count: preview.rows.length }) : t('Preview')}
                        </Typography>
                        {preview.error ? (
                            <Alert severity="error">{preview.error}</Alert>
                        ) : (
                            <>
                                <ReportChart chart={definition.chart} columns={preview.columns} rows={preview.rows} />
                                <ReportTable columns={preview.columns} rows={preview.rows} />
                            </>
                        )}
                    </Box>
                )}

                {saveError && <Alert severity="error" sx={{ mt: 3 }}>{saveError}</Alert>}

                <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 1, sm: 2 }, flexWrap: 'wrap', mt: 4 }}>
                    <Button variant="outlined" onClick={onCancel}>{t('Cancel')}</Button>
                    <Box sx={{ flex: { xs: '1 1 100%', sm: 1 }, order: { xs: -1, sm: 0 } }}>
                        {stepError && (activeStep > 0 || definition.name || definition.module) && (
                            <Typography variant="body2" color="text.secondary">{stepError}</Typography>
                        )}
                    </Box>
                    {activeStep > 0 && (
                        <Button onClick={() => setActiveStep((step) => step - 1)}>{t('Back')}</Button>
                    )}
                    {isLastStep ? (
                        <>
                            <Button
                                variant="outlined"
                                startIcon={previewLoading ? <CircularProgress size={16} /> : <VisibilityIcon />}
                                onClick={handlePreview}
                                disabled={!canContinue || previewLoading}
                            >
                                {t('Preview')}
                            </Button>
                            <Button variant="contained" onClick={handleSave} disabled={!canContinue || saving}>
                                {isEdit ? t('Update Report') : t('Save Report')}
                            </Button>
                        </>
                    ) : (
                        <Button variant="contained" onClick={() => setActiveStep((step) => step + 1)} disabled={!canContinue}>
                            {t('Next')}
                        </Button>
                    )}
                </Box>
            </Paper>
        </Box>
    );
}

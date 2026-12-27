import React, { useEffect, useMemo, useState } from 'react';
import {
    Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, List, ListItem,
    ListItemIcon, ListItemText, Paper, Step, StepLabel, Stepper, Typography
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import InfoIcon from '@mui/icons-material/Info';
import ErrorIcon from '@mui/icons-material/Error';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import ConfigFieldInput from '../../../../components/ui/forms/ConfigFieldInput';
import RelationshipField from '../record-form/RelationshipField';
import useOpenRelatedRecord from '../../hooks/useOpenRelatedRecord';
import { previewModuleAction, runModuleAction } from '../../api/moduleActionsApi';
import { t } from '../../../../i18n';

const RESULT_ICONS = {
    success: <CheckCircleIcon color="success" fontSize="small" />,
    warning: <InfoIcon color="warning" fontSize="small" />,
    error: <ErrorIcon color="error" fontSize="small" />
};

// How the review step labels each section (server preview `status`)
const SECTION_STATUS = {
    create: { get label() { return t('Create'); }, color: 'success' },
    link: { get label() { return t('Link'); }, color: 'info' },
    update: { get label() { return t('Update'); }, color: 'primary' },
    skip: { get label() { return t('Skip'); }, color: 'default' }
};

const isEmpty = (value) => value === undefined || value === null || String(value).trim() === ''
    || (Array.isArray(value) && value.length === 0);

const emptyValue = (field) => {
    if (field.type === 'multiselect') return [];
    if (field.type === 'boolean') return false;
    return '';
};

const initialValues = (fields) => Object.fromEntries(fields.map((field) => [field.key, field.default ?? emptyValue(field)]));

// A field with `showWhen: { field, equals | in }` only applies while that other input matches (same rule as the server)
const isFieldVisible = (field, values) => {
    const rule = field.showWhen;
    if (!rule?.field) return true;
    const current = String(values[rule.field] ?? '');
    if (Array.isArray(rule.in)) return rule.in.map(String).includes(current);
    return current === String(rule.equals ?? '');
};

// The action's form as steps; actions without steps have a single one
const getSteps = (action) => (action?.steps?.length
    ? action.steps
    : [{ key: 'main', title: action?.name || '', description: '', fields: action?.fields || [] }]);

const ReviewSection = ({ section }) => {
    const status = SECTION_STATUS[section.status] || null;
    const skipped = section.status === 'skip';
    return (
        <Paper variant="outlined" sx={{ p: 2, opacity: skipped ? 0.65 : 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: section.subtitle ? 0.5 : 0 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{section.title}</Typography>
                {status && <Chip label={status.label} color={status.color} size="small" variant={skipped ? 'outlined' : 'filled'} />}
            </Box>
            {section.subtitle && (
                <Typography variant="body2" color="text.secondary">{section.subtitle}</Typography>
            )}
            {section.items?.length > 0 && (
                <Box
                    component="dl"
                    sx={{
                        display: 'grid',
                        gridTemplateColumns: { xs: '1fr', sm: 'minmax(140px, max-content) 1fr' },
                        columnGap: 2,
                        rowGap: { xs: 0, sm: 0.75 },
                        mt: 1.5,
                        mb: 0
                    }}
                >
                    {section.items.map((item, idx) => (
                        <React.Fragment key={`${item.label}-${idx}`}>
                            <Typography component="dt" variant="body2" color="text.secondary">{item.label}</Typography>
                            <Typography component="dd" variant="body2" sx={{ m: 0, mb: { xs: 1, sm: 0 }, overflowWrap: 'anywhere', whiteSpace: 'pre-line' }}>
                                {item.value}
                            </Typography>
                        </React.Fragment>
                    ))}
                </Box>
            )}
        </Paper>
    );
};

/**
 * Form of one module action (fields defined by the server), its Run button, and the outcome:
 * a summary message plus one line per processed item when the action reports them.
 * Actions with several steps are shown as a wizard; actions with a preview end with a review step
 * showing what will happen before anything is saved. Record actions pass the record's `recordId`.
 */
export default function ModuleActionDialog({ open, tableName, action, recordId = null, onClose, onCompleted }) {
    const steps = useMemo(() => getSteps(action), [action]);
    const allFields = useMemo(() => steps.flatMap((step) => step.fields || []), [steps]);
    const hasReview = Boolean(action?.hasPreview);
    const isWizard = steps.length > 1 || hasReview;
    const reviewIndex = hasReview ? steps.length : -1;
    const lastIndex = hasReview ? reviewIndex : steps.length - 1;

    const openRelatedRecord = useOpenRelatedRecord();
    const [values, setValues] = useState({});
    const [activeStep, setActiveStep] = useState(0);
    const [review, setReview] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [outcome, setOutcome] = useState(null);

    const reset = () => {
        setValues(initialValues(allFields));
        setActiveStep(0);
        setReview(null);
        setError('');
        setOutcome(null);
    };

    useEffect(() => {
        if (open && action) reset();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, action]);

    const isReviewStep = activeStep === reviewIndex;
    const currentFields = isReviewStep ? [] : (steps[activeStep]?.fields || []).filter((field) => isFieldVisible(field, values));
    const missingRequired = currentFields.some((field) => field.required && isEmpty(values[field.key]));

    // Only the inputs that apply are sent (hidden ones would be dropped by the server anyway)
    const submittedValues = () => Object.fromEntries(
        allFields.filter((field) => isFieldVisible(field, values)).map((field) => [field.key, values[field.key]])
    );

    const errorMessage = (err, fallback) => err.response?.data?.message || fallback;

    const handleNext = async () => {
        setError('');
        const next = activeStep + 1;
        if (next === reviewIndex) {
            setBusy(true);
            try {
                setReview(await previewModuleAction(tableName, action.key, submittedValues(), recordId));
                setActiveStep(next);
            } catch (err) {
                setError(errorMessage(err, t('The review could not be prepared.')));
            } finally {
                setBusy(false);
            }
            return;
        }
        setActiveStep(next);
    };

    const handleBack = () => {
        setError('');
        setActiveStep((step) => Math.max(0, step - 1));
    };

    const handleRun = async () => {
        setBusy(true);
        setError('');
        try {
            const result = await runModuleAction(tableName, action.key, submittedValues(), recordId);
            setOutcome(result);
            onCompleted?.(result);
        } catch (err) {
            setError(errorMessage(err, t('The action failed.')));
        } finally {
            setBusy(false);
        }
    };

    const handleClose = () => {
        if (!busy) onClose(outcome);
    };

    const handleOpenRecord = (record) => {
        onClose(outcome);
        openRelatedRecord(record.tableName, record.id);
    };

    const renderField = (field) => {
        const onChange = (value) => setValues((prev) => ({ ...prev, [field.key]: value }));
        if (field.type === 'record') {
            return (
                <RelationshipField
                    key={field.key}
                    col={{ name: field.key, label: field.label, relatedTable: field.relatedTable, isRequired: field.required, description: field.helperText }}
                    value={values[field.key]}
                    onChange={(value) => onChange(value ?? '')}
                />
            );
        }
        return <ConfigFieldInput key={field.key} field={field} value={values[field.key]} disabled={busy} onChange={onChange} />;
    };

    const hasErrors = outcome?.results?.some((result) => result.status === 'error');
    const step = steps[activeStep];
    const description = isReviewStep
        ? t('Check what will be saved. Nothing has been changed yet: go back to adjust any step.')
        : (isWizard ? step?.description : action?.description);

    return (
        <Dialog open={open} onClose={handleClose} maxWidth={isWizard ? 'md' : 'sm'} fullWidth>
            <DialogTitle>{action?.name}</DialogTitle>
            <DialogContent dividers>
                {isWizard && !outcome && (
                    <Stepper activeStep={activeStep} alternativeLabel sx={{ mb: 3 }}>
                        {steps.map((item) => (
                            <Step key={item.key}><StepLabel>{item.title}</StepLabel></Step>
                        ))}
                        {hasReview && <Step key="__review"><StepLabel>{t('Review')}</StepLabel></Step>}
                    </Stepper>
                )}

                {outcome ? (
                    <>
                        <Alert severity={hasErrors ? 'warning' : 'success'} sx={{ mb: outcome.results?.length ? 1 : 0 }}>
                            {outcome.message}
                        </Alert>
                        {outcome.results?.length > 0 && (
                            <List dense disablePadding>
                                {outcome.results.map((result, idx) => (
                                    <ListItem
                                        key={`${result.label}-${idx}`}
                                        disableGutters
                                        alignItems="flex-start"
                                        secondaryAction={result.record ? (
                                            <Button
                                                size="small"
                                                endIcon={<OpenInNewIcon fontSize="small" />}
                                                onClick={() => handleOpenRecord(result.record)}
                                                sx={{ textTransform: 'none' }}
                                            >
                                                {t('Open')}
                                            </Button>
                                        ) : null}
                                    >
                                        <ListItemIcon sx={{ minWidth: 32, mt: 0.5 }}>
                                            {RESULT_ICONS[result.status] || RESULT_ICONS.success}
                                        </ListItemIcon>
                                        <ListItemText
                                            primary={result.label}
                                            secondary={result.detail}
                                            slotProps={{ primary: { sx: { overflowWrap: 'anywhere', fontWeight: 500 } } }}
                                        />
                                    </ListItem>
                                ))}
                            </List>
                        )}
                    </>
                ) : (
                    <>
                        {description && (
                            <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                                {description}
                            </Typography>
                        )}

                        {isReviewStep ? (
                            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                                {review?.warnings?.map((warning) => (
                                    <Alert key={warning} severity="warning">{warning}</Alert>
                                ))}
                                {review?.sections?.map((section, idx) => (
                                    <ReviewSection key={`${section.title}-${idx}`} section={section} />
                                ))}
                            </Box>
                        ) : (
                            <Box
                                sx={{
                                    display: 'grid',
                                    gridTemplateColumns: { xs: '1fr', sm: isWizard ? '1fr 1fr' : '1fr' },
                                    gap: 2,
                                    // Wide inputs (choices, pickers, long text) take the whole row
                                    '& > .wide': { gridColumn: '1 / -1' }
                                }}
                            >
                                {currentFields.map((field) => (
                                    <Box
                                        key={field.key}
                                        className={field.wide || ['record', 'textarea'].includes(field.type) ? 'wide' : undefined}
                                    >
                                        {renderField(field)}
                                    </Box>
                                ))}
                            </Box>
                        )}
                    </>
                )}

                {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
            </DialogContent>
            <DialogActions>
                {outcome ? (
                    <>
                        {!recordId && <Button onClick={reset}>{t('Run Again')}</Button>}
                        <Button variant="contained" onClick={() => onClose(outcome)}>{t('Done')}</Button>
                    </>
                ) : (
                    <>
                        <Button onClick={handleClose} disabled={busy}>{t('Cancel')}</Button>
                        {isWizard && activeStep > 0 && <Button onClick={handleBack} disabled={busy}>{t('Back')}</Button>}
                        {activeStep < lastIndex ? (
                            <Button
                                variant="contained"
                                onClick={handleNext}
                                disabled={busy || missingRequired}
                                startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
                            >
                                {activeStep + 1 === reviewIndex ? t('Review') : t('Next')}
                            </Button>
                        ) : (
                            <Button
                                variant="contained"
                                onClick={handleRun}
                                disabled={busy || missingRequired}
                                startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
                            >
                                {action?.submitLabel || t('Run')}
                            </Button>
                        )}
                    </>
                )}
            </DialogActions>
        </Dialog>
    );
}

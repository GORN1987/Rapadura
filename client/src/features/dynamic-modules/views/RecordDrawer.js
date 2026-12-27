import React, { useState, useEffect, useRef } from 'react';
import { Box, Button, CircularProgress, Drawer, Typography } from '@mui/material';
import { keyframes } from '@mui/material/styles';
import { COLLAPSED_DRAWER_WIDTH } from '../../dashboard/layouts/DashboardLayout';
import SaveIcon from '@mui/icons-material/Save';
import useRecordLayout from '../hooks/useRecordLayout';
import useRecordForm from '../hooks/useRecordForm';
import { fetchModuleTemplates, saveModuleRecord } from '../api/moduleRecordsApi';
import RecordDrawerHeader from '../components/record-form/RecordDrawerHeader';
import RecordLayoutGrid from '../components/record-form/RecordLayoutGrid';
import FieldCard from '../components/record-form/FieldCard';
import RelatedRecordsSection from '../components/record-form/RelatedRecordsSection';
import RecordCaptureBar from '../components/record-capture/RecordCaptureBar';
import AuditLogDialog from '../components/record-form/AuditLogDialog';
import WorkflowProcessesDialog from '../components/record-form/WorkflowProcessesDialog';
import TemplateViewerDialog from '../components/record-form/TemplateViewerDialog';
import ModuleActionDialog from '../components/module-actions/ModuleActionDialog';
import { fetchModuleActions } from '../api/moduleActionsApi';
import { getModuleViewComponent } from '../utils/moduleViews';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import { showWorkflowMessages } from '../../../utils/workflowMessages';
import {
    clearDrawerTransition, peekDrawerTransition, prefersReducedMotion, registerOpenDrawer, setDrawerTransition
} from '../utils/drawerTransitions';
import { t } from '../../../i18n';

const panelPushIn = keyframes`
    from { transform: translateX(100%); }
    to { transform: translateX(0); }
`;

const panelPopIn = keyframes`
    from { transform: translateX(-32px); opacity: 0; }
    to { transform: translateX(0); opacity: 1; }
`;

const panelExit = keyframes`
    from { transform: translateX(0); }
    to { transform: translateX(100%); }
`;

const PANEL_ANIMATIONS = {
    push: `${panelPushIn} 280ms cubic-bezier(0.2, 0, 0, 1)`,
    pop: `${panelPopIn} 220ms ease-out`,
    exit: `${panelExit} 220ms cubic-bezier(0.4, 0, 1, 1) forwards`
};

// Covers the whole page except the collapsed app sidebar, which stays visible and clickable.
// On phones there is no sidebar rail, so it covers the full screen.
const DrawerShell = ({ open, instant, onExited, children }) => (
    <Drawer
        anchor="right"
        variant="persistent"
        open={open}
        transitionDuration={instant ? 0 : undefined}
        slotProps={{
            transition: { onExited },
            paper: {
                sx: {
                    width: { xs: '100%', sm: `calc(100% - ${COLLAPSED_DRAWER_WIDTH}px)` },
                    display: 'flex',
                    flexDirection: 'column',
                    // Clips the record panel while it slides
                    overflow: 'hidden',
                    boxShadow: '-4px 0 16px rgb(0 0 0 / 0.08)',
                    // Below the app sidebar and its backdrop, so expanding the sidebar overlays this drawer
                    zIndex: (theme) => theme.zIndex.drawer - 2
                }
            }
        }}
    >
        {children}
    </Drawer>
);

/**
 * The content for one record. Slides in over the previous record when opened from a related field,
 * and slides out when a stacked record is closed.
 */
const RecordPanel = ({ exiting, onExited, children }) => {
    const [entrance] = useState(peekDrawerTransition);
    useEffect(() => { clearDrawerTransition(); }, []);

    const animation = exiting ? 'exit' : entrance;

    // Ignore animations bubbling up from children (e.g. spinners)
    const handleAnimationEnd = (e) => {
        if (exiting && e.target === e.currentTarget) onExited();
    };

    return (
        <Box
            onAnimationEnd={handleAnimationEnd}
            sx={{
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                bgcolor: 'background.paper',
                animation: animation ? PANEL_ANIMATIONS[animation] : 'none',
                '@media (prefers-reduced-motion: reduce)': { animation: 'none' }
            }}
        >
            {children}
        </Box>
    );
};

const CenteredContent = ({ children }) => (
    <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', flex: 1, p: 4 }}>
        {children}
    </Box>
);

const RecordForm = ({ tableName, columns: rawColumns, record, onClose, onSave, onRecordChanged, hasEditPermission }) => {
    const recordId = record?.id ?? null;
    const isEditingRecord = Boolean(record);

    const { tabs, fields, loading } = useRecordLayout(tableName, rawColumns);
    const { formData, handleFieldChange, handleBlur, validateAll, getFieldError } = useRecordForm(rawColumns, record);
    const dialogs = useDialogs();

    const [activeTab, setActiveTab] = useState(0);
    // The layout switches between desktop and mobile when the screen is resized; keep the tab in range
    const safeActiveTab = activeTab < tabs.length ? activeTab : 0;

    // Global & Inline Edit Mode state
    const [isFormInEditMode, setIsFormInEditMode] = useState(hasEditPermission && !record);
    const [inlineEditFields, setInlineEditFields] = useState({});
    const [isAuditLogOpen, setIsAuditLogOpen] = useState(false);
    const [isWorkflowRunsOpen, setIsWorkflowRunsOpen] = useState(false);
    const [templates, setTemplates] = useState([]);
    const [openTemplate, setOpenTemplate] = useState(null);
    const [recordActions, setRecordActions] = useState([]);
    const [openRecordAction, setOpenRecordAction] = useState(null);

    // Templates configured for the module are offered in the Actions menu of saved records
    useEffect(() => {
        if (!isEditingRecord) return undefined;
        let active = true;
        fetchModuleTemplates(tableName)
            .then((rows) => { if (active) setTemplates(rows); })
            .catch((err) => console.error('Failed to load module templates:', err));
        return () => { active = false; };
    }, [tableName, isEditingRecord]);

    // Record actions of the module (server/moduleActions, scope "record"), with forms prefilled for this record
    const loadRecordActions = () => fetchModuleActions(tableName, recordId);

    useEffect(() => {
        if (!isEditingRecord) return undefined;
        let active = true;
        fetchModuleActions(tableName, recordId)
            .then((actions) => { if (active) setRecordActions(actions); })
            .catch((err) => console.error('Failed to load record actions:', err));
        return () => { active = false; };
    }, [tableName, recordId, isEditingRecord]);

    // The forms are prefilled from the record, so they are reloaded each time an action opens
    const handleOpenRecordAction = async (action) => {
        try {
            const fresh = (await loadRecordActions()).find((item) => item.key === action.key);
            setOpenRecordAction(fresh || action);
        } catch (err) {
            setOpenRecordAction(action);
        }
    };

    // A completed action may have changed the record (e.g. a converted lead), so it is reloaded
    const handleCloseRecordAction = (outcome) => {
        setOpenRecordAction(null);
        if (outcome) onRecordChanged?.();
    };

    const handleToggleGlobalEditMode = () => {
        setIsFormInEditMode((prev) => !prev);
        setInlineEditFields({});
    };

    // Values taken from a picture or PDF: the form opens for editing, so they can be checked before saving
    const handleFillFromDocument = (entries) => {
        entries.forEach(({ col, value }) => handleFieldChange(col, value, { touch: true }));
        setIsFormInEditMode(true);
    };

    const isFieldEditable = (col) => {
        if (col.isReadOnly || !hasEditPermission) return false;
        return isFormInEditMode || Boolean(inlineEditFields[col.name]);
    };

    const handleSubmit = async (e) => {
        e?.preventDefault();
        if (!validateAll(fields)) return;

        try {
            const response = await saveModuleRecord(tableName, isEditingRecord ? recordId : null, formData);
            onSave();
            // Messages of the module's workflows (Admin › Workflows)
            showWorkflowMessages(dialogs, response?.data?.workflowMessages);
        } catch (error) {
            console.error('Error saving record:', error);
            await dialogs.alert({
                title: t('Couldn\'t save the record'),
                message: error.response?.data?.message || t('Failed to save record.'),
                tone: 'error'
            });
        }
    };

    const renderField = (col) => {
        const isEditable = isFieldEditable(col);

        return (
            <FieldCard
                key={col.name}
                tableName={tableName}
                col={col}
                value={formData[col.name]}
                error={getFieldError(col)}
                isEditable={isEditable}
                canClickToEdit={hasEditPermission && !col.isReadOnly && !isEditable}
                onActivate={() => setInlineEditFields((prev) => ({ ...prev, [col.name]: true }))}
                onChange={(value, options) => handleFieldChange(col, value, options)}
                onBlur={() => handleBlur(col)}
            />
        );
    };

    // Programmatic layout tabs render a view from src/features/modules/{tableName}/views
    const renderCustomTab = (tab) => {
        const ViewComponent = getModuleViewComponent(tableName, tab.componentName);
        if (!ViewComponent) {
            return (
                <Typography color="text.secondary" sx={{ p: 2 }}>
                    {t('View "{componentName}" was not found for this module.', { componentName: tab.componentName || 'none' })}
                </Typography>
            );
        }
        return <ViewComponent tableName={tableName} record={record} recordId={recordId} hasEditPermission={hasEditPermission} />;
    };

    return (
        <>
            <RecordDrawerHeader
                tableName={tableName}
                recordId={recordId}
                hasEditPermission={hasEditPermission}
                isFormInEditMode={isFormInEditMode}
                onToggleEditMode={handleToggleGlobalEditMode}
                onOpenAuditLog={() => setIsAuditLogOpen(true)}
                onOpenWorkflowRuns={() => setIsWorkflowRunsOpen(true)}
                templates={templates}
                onOpenTemplate={setOpenTemplate}
                recordActions={recordActions}
                onOpenRecordAction={handleOpenRecordAction}
                onClose={onClose}
            />

            <Box sx={{ p: { xs: 2, sm: 3 }, flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                {/* Upload or take a picture (or PDF) to fill the fields, when the module has it on */}
                {!loading && hasEditPermission && (
                    <RecordCaptureBar
                        tableName={tableName}
                        fields={fields}
                        formData={formData}
                        isExisting={isEditingRecord}
                        onFill={handleFillFromDocument}
                    />
                )}
                {loading ? (
                    <CenteredContent>
                        <CircularProgress size={32} color="primary" />
                    </CenteredContent>
                ) : (
                    <RecordLayoutGrid
                        tabs={tabs}
                        activeTab={safeActiveTab}
                        onTabChange={setActiveTab}
                        renderField={renderField}
                        renderCustomTab={renderCustomTab}
                    />
                )}

                {isEditingRecord && (
                    <RelatedRecordsSection
                        tableName={tableName}
                        recordId={recordId}
                        hasEditPermission={hasEditPermission}
                    />
                )}
            </Box>

            {isEditingRecord && (
                <AuditLogDialog
                    open={isAuditLogOpen}
                    onClose={() => setIsAuditLogOpen(false)}
                    tableName={tableName}
                    recordId={recordId}
                    columns={rawColumns}
                />
            )}

            {isEditingRecord && (
                <WorkflowProcessesDialog
                    open={isWorkflowRunsOpen}
                    onClose={() => setIsWorkflowRunsOpen(false)}
                    tableName={tableName}
                    recordId={recordId}
                    onRecordChanged={onRecordChanged}
                />
            )}

            {isEditingRecord && (
                <TemplateViewerDialog
                    open={Boolean(openTemplate)}
                    tableName={tableName}
                    recordId={recordId}
                    template={openTemplate}
                    onClose={() => setOpenTemplate(null)}
                />
            )}

            {isEditingRecord && (
                <ModuleActionDialog
                    open={Boolean(openRecordAction)}
                    tableName={tableName}
                    recordId={recordId}
                    action={openRecordAction}
                    onClose={handleCloseRecordAction}
                />
            )}

            <Box sx={{ p: { xs: 1.5, sm: 2 }, display: 'flex', justifyContent: 'flex-end', gap: 1, borderTop: 1, borderColor: 'divider' }}>
                <Button onClick={onClose} color="inherit" sx={{ textTransform: 'none' }}>
                    {t('Cancel')}
                </Button>
                {hasEditPermission && (
                    <Button
                        onClick={handleSubmit}
                        variant="contained"
                        startIcon={<SaveIcon />}
                        sx={{ bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' }, textTransform: 'none', fontWeight: 600 }}
                    >
                        {t('Save Changes')}
                    </Button>
                )}
            </Box>
        </>
    );
};

/**
 * Side drawer that creates (record = null) or views/edits an existing record.
 * Pass `loading` while the record is being resolved from the URL, and `notFound` if it doesn't exist.
 * `stacked` means the record was opened from another record: closing slides only this record away,
 * and `onClose` is expected to go back to the previous one.
 */
const RecordDrawer = ({ loading = false, notFound = false, recordId, stacked = false, onClose, onSave, ...formProps }) => {
    // When replacing another drawer the shell is already on screen, so it appears without sliding in
    const [replacesDrawer] = useState(() => Boolean(peekDrawerTransition()));
    const [open, setOpen] = useState(replacesDrawer);
    const [exitingPanel, setExitingPanel] = useState(null);
    const afterCloseRef = useRef(null);

    const panelKey = recordId ?? 'new';
    const isPanelExiting = exitingPanel === panelKey;

    useEffect(() => registerOpenDrawer(), []);
    useEffect(() => { setOpen(true); }, []);

    const finishClose = () => {
        const afterClose = afterCloseRef.current;
        if (!afterClose) return;
        afterCloseRef.current = null;
        if (stacked) setDrawerTransition('pop');
        afterClose();
    };

    // Animates the drawer (or just this record, when stacked) out before running `afterClose`
    const requestClose = (afterClose = onClose) => {
        if (!open || isPanelExiting) return;
        afterCloseRef.current = afterClose;

        if (prefersReducedMotion()) finishClose();
        else if (stacked) setExitingPanel(panelKey);
        else setOpen(false);
    };

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') requestClose();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    });

    const handleClose = () => requestClose();

    return (
        <DrawerShell open={open} instant={prefersReducedMotion()} onExited={finishClose}>
            <RecordPanel key={panelKey} exiting={isPanelExiting} onExited={finishClose}>
                {loading ? (
                    <CenteredContent>
                        <CircularProgress size={32} color="primary" />
                    </CenteredContent>
                ) : notFound ? (
                    <CenteredContent>
                        <Box sx={{ textAlign: 'center' }}>
                            <Typography variant="h6" sx={{ mb: 1 }}>{t('Record not found')}</Typography>
                            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                                {t('No record with ID "{recordId}" exists in this module.', { recordId })}
                            </Typography>
                            <Button variant="outlined" onClick={handleClose} sx={{ textTransform: 'none' }}>
                                {stacked ? t('Back') : t('Back to list')}
                            </Button>
                        </Box>
                    </CenteredContent>
                ) : (
                    <RecordForm
                        key={formProps.record?.id ?? 'new'}
                        onClose={handleClose}
                        onSave={() => requestClose(onSave)}
                        {...formProps}
                    />
                )}
            </RecordPanel>
        </DrawerShell>
    );
};

export default RecordDrawer;

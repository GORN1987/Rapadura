import React, { useState } from 'react';
import { Box, Button, Chip, Divider, IconButton, ListItemIcon, ListItemText, ListSubheader, Menu, MenuItem, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import EditIcon from '@mui/icons-material/Edit';
import VisibilityIcon from '@mui/icons-material/Visibility';
import HistoryIcon from '@mui/icons-material/History';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import DescriptionIcon from '@mui/icons-material/Description';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import { formatTableName } from '../../utils/fieldTypes';
import { getModuleActionIcon } from '../module-actions/moduleActionIcons';
import { t } from '../../../../i18n';

export default function RecordDrawerHeader({
    tableName,
    recordId,
    hasEditPermission,
    isFormInEditMode,
    onToggleEditMode,
    onOpenAuditLog,
    onOpenWorkflowRuns,
    templates = [],
    onOpenTemplate,
    recordActions = [],
    onOpenRecordAction,
    onClose
}) {
    const [menuAnchor, setMenuAnchor] = useState(null);
    const displayName = formatTableName(tableName);
    const isEditingRecord = recordId !== null && recordId !== undefined;

    // Record actions: edit mode toggle (with edit rights) and the audit log (saved records only)
    const actions = [
        hasEditPermission && {
            key: 'edit-mode',
            label: isFormInEditMode ? t('Switch to View Mode') : t('Edit All Fields'),
            icon: isFormInEditMode ? <VisibilityIcon fontSize="small" /> : <EditIcon fontSize="small" />,
            onClick: onToggleEditMode
        },
        isEditingRecord && onOpenAuditLog && {
            key: 'audit-log',
            label: t('View Audit Log'),
            icon: <HistoryIcon fontSize="small" />,
            onClick: onOpenAuditLog
        },
        isEditingRecord && onOpenWorkflowRuns && {
            key: 'workflow-runs',
            label: t('Workflow Processes'),
            icon: <AccountTreeIcon fontSize="small" />,
            onClick: onOpenWorkflowRuns
        }
    ].filter(Boolean);

    // Record templates of the module (saved records only), listed under the actions
    const templateActions = isEditingRecord && onOpenTemplate
        ? templates.map((template) => ({
            key: `template-${template.id}`,
            label: template.name,
            icon: <DescriptionIcon fontSize="small" />,
            onClick: () => onOpenTemplate(template)
        }))
        : [];

    // Special features of the module for this record (server/moduleActions, scope "record"), e.g. Convert Lead
    const specialActions = isEditingRecord && onOpenRecordAction
        ? recordActions.map((recordAction) => {
            const Icon = getModuleActionIcon(recordAction.icon);
            return {
                key: `record-action-${recordAction.key}`,
                label: recordAction.name,
                icon: <Icon fontSize="small" />,
                onClick: () => onOpenRecordAction(recordAction)
            };
        })
        : [];

    const renderItem = (action) => (
        <MenuItem key={action.key} onClick={() => handleAction(action)}>
            <ListItemIcon>{action.icon}</ListItemIcon>
            <ListItemText>{action.label}</ListItemText>
        </MenuItem>
    );

    const handleAction = (action) => {
        setMenuAnchor(null);
        action.onClick();
    };

    return (
        <Box
            sx={{
                p: { xs: 1.5, sm: 2 },
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: { xs: 1, sm: 2 },
                borderBottom: 1,
                borderColor: 'divider'
            }}
        >
            <Box sx={{ minWidth: 0 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                    <Typography variant="h6" component="div" noWrap sx={{ fontWeight: 'bold', minWidth: 0 }}>
                        {isEditingRecord
                            ? <>{t('Record Details')}<Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}> ({displayName})</Box></>
                            : t('New {displayName}', { displayName })}
                    </Typography>
                    {isEditingRecord && (
                        <Chip label={t('ID: {recordId}', { recordId })} size="small" variant="outlined" sx={{ fontFamily: 'monospace', flexShrink: 0 }} />
                    )}
                </Box>
                <Typography variant="caption" color="text.secondary" noWrap component="div">
                    {hasEditPermission
                        ? (isFormInEditMode ? t('Edit mode enabled for all fields') : t('Click any field to edit directly'))
                        : t('Read-only mode')}
                </Typography>
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                {(actions.length > 0 || templateActions.length > 0 || specialActions.length > 0) && (
                    <>
                        <Button
                            variant="contained"
                            color="primary"
                            size="small"
                            endIcon={<KeyboardArrowDownIcon />}
                            onClick={(e) => setMenuAnchor(e.currentTarget)}
                            aria-haspopup="menu"
                            aria-expanded={Boolean(menuAnchor)}
                            aria-controls={menuAnchor ? 'record-actions-menu' : undefined}
                            sx={{ textTransform: 'none', fontWeight: 600 }}
                        >
                            {t('Actions')}
                        </Button>
                        <Menu
                            id="record-actions-menu"
                            anchorEl={menuAnchor}
                            open={Boolean(menuAnchor)}
                            onClose={() => setMenuAnchor(null)}
                            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                        >
                            {specialActions.map(renderItem)}
                            {specialActions.length > 0 && actions.length > 0 && <Divider />}
                            {actions.map(renderItem)}
                            {templateActions.length > 0 && (actions.length > 0 || specialActions.length > 0) && <Divider />}
                            {templateActions.length > 0 && (
                                <ListSubheader sx={{ lineHeight: '32px', bgcolor: 'transparent' }}>{t('Templates')}</ListSubheader>
                            )}
                            {templateActions.map(renderItem)}
                        </Menu>
                    </>
                )}

                <IconButton aria-label="close" onClick={onClose} sx={{ color: (theme) => theme.palette.grey[500] }}>
                    <CloseIcon />
                </IconButton>
            </Box>
        </Box>
    );
}

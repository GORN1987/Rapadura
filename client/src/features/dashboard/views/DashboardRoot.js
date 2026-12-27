// src/features/dashboard/views/DashboardRoot.js
import React, { useState, useEffect } from 'react';
import { Routes, Route, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Box, CircularProgress, Typography } from '@mui/material';
import ModuleMgmtIcon from '@mui/icons-material/Build';
import SyncIcon from '@mui/icons-material/Sync';
import AssessmentIcon from '@mui/icons-material/Assessment';
import GroupsIcon from '@mui/icons-material/Groups';
import DescriptionIcon from '@mui/icons-material/Description';
import ListAltIcon from '@mui/icons-material/ListAlt';
import TranslateIcon from '@mui/icons-material/Translate';
import BugReportIcon from '@mui/icons-material/BugReport';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import DashboardLayout from '../layouts/DashboardLayout';
import DashboardHomeView from './DashboardHomeView';
import AdminHubView from '../../admin/views/AdminHubView';
import EmailSettingsView from '../../admin/views/EmailSettingsView';
import EmailLogsView from '../../admin/views/EmailLogsView';
import AiSettingsView from '../../admin/views/AiSettingsView';
import ModuleBuilderDashboard from '../../admin/views/ModuleBuilderDashboard';
import TemplateManager from '../../admin/views/TemplateManager';
import ValueListManager from '../../admin/views/ValueListManager';
import LanguageManager from '../../admin/views/LanguageManager';
import EmailListManager from '../../emails/views/EmailListManager';
import DocumentAiSearchView from '../../documents/views/DocumentAiSearchView';
import AssistantWidget from '../../assistant/components/AssistantWidget';
import DynamicModuleManager from '../../dynamic-modules/views/DynamicModuleManager';
import ReportBuilderView from '../../reports/views/ReportBuilderView';
import WorkflowListView from '../../workflows/views/WorkflowListView';
import WorkflowDesignerView from '../../workflows/views/WorkflowDesignerView';
import api from '../../../api';
import { moduleLabel, t } from '../../../i18n';

const adminHubOptions = [
    {
        id: 'module_builder',
        path: '/admin/modules',
        get text() { return t('Module Builder'); },
        get desc() { return t('View custom modules list, add new ones, or modify structural database tables schemas.'); },
        icon: <ModuleMgmtIcon sx={{ fontSize: 40, color: '#ec4899' }} />
    },
    {
        id: 'teams',
        path: '/admin/teams',
        get text() { return t('Teams'); },
        get desc() { return t('Manage teams and their members. Records are only visible to users of the teams assigned to them.'); },
        icon: <GroupsIcon sx={{ fontSize: 40, color: '#0ea5e9' }} />
    },
    {
        id: 'templates',
        path: '/admin/templates',
        get text() { return t('Templates'); },
        get desc() { return t('Design HTML documents for a module, filled with the values of the record they are opened from.'); },
        icon: <DescriptionIcon sx={{ fontSize: 40, color: '#10b981' }} />
    },
    {
        id: 'workflows',
        path: '/admin/workflows',
        get text() { return t('Workflows'); },
        get desc() { return t('Draw automations for a module: when a record is saved, change field values, send emails and show messages.'); },
        icon: <AccountTreeIcon sx={{ fontSize: 40, color: '#f97316' }} />
    },
    {
        id: 'value_lists',
        path: '/admin/lists',
        get text() { return t('List Values'); },
        get desc() { return t('Manage the ID → value lists that List fields let users pick from.'); },
        icon: <ListAltIcon sx={{ fontSize: 40, color: '#8b5cf6' }} />
    },
    {
        id: 'languages',
        path: '/admin/languages',
        get text() { return t('Languages & Captions'); },
        get desc() { return t('Choose the system language and change the captions shown in each language.'); },
        icon: <TranslateIcon sx={{ fontSize: 40, color: '#14b8a6' }} />
    },
    {
        id: 'sync_settings',
        path: '/admin/settings',
        get text() { return t('Email Settings'); },
        get desc() { return t('Configure outbound email (SMTP or Microsoft Exchange) and the IMAP mailbox the inbox sync reads.'); },
        icon: <SyncIcon sx={{ fontSize: 40, color: '#f59e0b' }} />
    },
    {
        id: 'email_logs',
        path: '/admin/email-logs',
        get text() { return t('Email Logs'); },
        get desc() { return t('Diagnose why emails are not sent or synced: setup checks, connection tests and the log of every email error.'); },
        icon: <BugReportIcon sx={{ fontSize: 40, color: '#ef4444' }} />
    },
    {
        id: 'ai_settings',
        path: '/admin/ai-settings',
        get text() { return t('AI Search Settings'); },
        get desc() { return t('Set the Ollama server and models of the email and document AI searches, and the name, avatar and model of the assistant.'); },
        icon: <AutoAwesomeIcon sx={{ fontSize: 40, color: '#14b8a6' }} />
    },
    {
        id: 'reports',
        path: '/reports',
        get text() { return t('Report Builder'); },
        get desc() { return t('Generate custom dataset queries, filter columns, group data, and export to CSV or PDF.'); },
        icon: <AssessmentIcon sx={{ fontSize: 40, color: '#6366f1' }} />
    },
];

const CenteredMessage = ({ children }) => (
    <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', py: 8 }}>
        {children}
    </Box>
);

// Resolves /modules/:tableName/* against the registered module list
function DynamicModuleRoute({ dynamicModules, modulesLoaded }) {
    const { tableName } = useParams();
    const currentModule = dynamicModules.find(m => m.table_name === tableName);

    if (!modulesLoaded) {
        return <CenteredMessage><CircularProgress /></CenteredMessage>;
    }

    if (!currentModule) {
        return (
            <CenteredMessage>
                <Typography color="text.secondary">{t('Module "{tableName}" was not found.', { tableName })}</Typography>
            </CenteredMessage>
        );
    }

    return (
        <DynamicModuleManager
            key={tableName}
            tableName={tableName}
            displayName={currentModule.display_name}
            basePath={`/modules/${tableName}`}
        />
    );
}

function DashboardRoot({ user, onLogout }) {
    const navigate = useNavigate();
    const [dynamicModules, setDynamicModules] = useState([]);
    const [modulesLoaded, setModulesLoaded] = useState(false);

    const fetchDynamicModules = async (newTableName = null) => {
        try {
            const response = await api.get('modules');
            if (response.data?.success) {
                setDynamicModules(response.data.modules);
                if (newTableName) navigate(`/modules/${newTableName}`);
            }
        } catch (err) {
            console.error('Failed to update sidebar entries:', err);
        } finally {
            setModulesLoaded(true);
        }
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { fetchDynamicModules(); }, []);

    return (
        <DashboardLayout dynamicModules={dynamicModules} user={user} onLogout={onLogout}>
            <Routes>
                <Route index element={<Navigate to="/dashboard" replace />} />
                <Route path="login" element={<Navigate to="/dashboard" replace />} />
                <Route path="dashboard" element={<DashboardHomeView />} />
                <Route path="emails" element={<EmailListManager />} />
                <Route path="documents" element={<DocumentAiSearchView />} />
                <Route
                    path="users/*"
                    element={<DynamicModuleManager tableName="users" displayName={moduleLabel('users')} basePath="/users" />}
                />
                <Route path="reports/*" element={<ReportBuilderView dynamicModules={dynamicModules} />} />
                <Route path="admin" element={<AdminHubView options={adminHubOptions} />} />
                <Route
                    path="admin/modules/*"
                    element={<ModuleBuilderDashboard onModuleSidebarRefresh={fetchDynamicModules} />}
                />
                <Route path="admin/templates/*" element={<TemplateManager dynamicModules={dynamicModules} />} />
                <Route path="admin/lists" element={<ValueListManager />} />
                <Route path="admin/languages" element={<LanguageManager />} />
                <Route path="admin/workflows" element={<WorkflowListView />} />
                <Route path="admin/workflows/:id" element={<WorkflowDesignerView />} />
                <Route path="admin/settings" element={<EmailSettingsView />} />
                <Route path="admin/email-logs" element={<EmailLogsView />} />
                <Route path="admin/ai-settings" element={<AiSettingsView />} />
                <Route
                    path="admin/teams/*"
                    element={<DynamicModuleManager tableName="teams" displayName={moduleLabel('teams')} basePath="/admin/teams" />}
                />
                <Route
                    path="modules/:tableName/*"
                    element={<DynamicModuleRoute dynamicModules={dynamicModules} modulesLoaded={modulesLoaded} />}
                />
                <Route
                    path="*"
                    element={
                        <CenteredMessage>
                            <Typography color="text.secondary">{t('Page not found.')}</Typography>
                        </CenteredMessage>
                    }
                />
            </Routes>
            {/* The AI assistant, at the bottom right of every page */}
            <AssistantWidget />
        </DashboardLayout>
    );
}

export default DashboardRoot;

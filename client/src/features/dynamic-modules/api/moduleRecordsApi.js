import api from '../../../api';

export const fetchModuleLayout = async (tableName) => {
    const res = await api.get(`modules/${tableName}/layout`);
    return res.data || null;
};

export const searchModuleRecords = async (tableName, filters = []) => {
    const res = await api.post(`modules/${tableName}/search`, { filters });
    return res.data?.rows || res.data?.data || [];
};

// Relationship subpanels configured for records of `tableName`
export const fetchRecordSubpanels = async (tableName) => {
    const res = await api.get(`modules/${tableName}/relationships`);
    return res.data?.subpanels || [];
};

const subpanelLinksPath = (tableName, recordId, subpanel) =>
    `modules/${tableName}/record/${recordId}/links/${subpanel.relationshipId}/${subpanel.side}`;

// Records linked to `recordId` through a subpanel's relationship
export const fetchSubpanelRecords = async (tableName, recordId, subpanel) => {
    const res = await api.get(subpanelLinksPath(tableName, recordId, subpanel));
    return { columns: res.data?.columns || [], rows: res.data?.rows || [] };
};

export const linkSubpanelRecord = (tableName, recordId, subpanel, targetId) => (
    api.post(subpanelLinksPath(tableName, recordId, subpanel), { targetId })
);

export const unlinkSubpanelRecord = (tableName, recordId, subpanel, targetId) => (
    api.delete(`${subpanelLinksPath(tableName, recordId, subpanel)}/${targetId}`)
);

// Every team ({ id, name }), for the record "Teams" field
export const fetchTeamOptions = async () => {
    const res = await api.get('teams/options');
    return res.data?.teams || [];
};

export const saveModuleRecord = (tableName, recordId, data) => (
    recordId
        ? api.put(`modules/${tableName}/record/${recordId}`, data)
        : api.post(`modules/${tableName}/record`, data)
);

// Stores the file of a FILE field in the server's upload folder; resolves to the path to save on the record
export const uploadFieldFile = async (tableName, file) => {
    const res = await api.post(`modules/${tableName}/files`, file, {
        params: { name: file.name },
        headers: { 'Content-Type': file.type || 'application/octet-stream' }
    });
    return res.data.path;
};

// Absolute URL of an uploaded file (FILE field values are server paths such as /upload/<file>)
export const getUploadedFileUrl = (path) => new URL(path, api.defaults.baseURL).href;

// Changes to the record's audited fields (newest first) and the module's audited field names
export const fetchRecordAudit = async (tableName, recordId) => {
    const res = await api.get(`modules/${tableName}/record/${recordId}/audit`);
    return { entries: res.data?.entries || [], auditedFields: res.data?.auditedFields || [] };
};

// Workflow processes of the record: { inProgress, finished } (runs with their step log and what they wait for)
export const fetchRecordWorkflowRuns = async (tableName, recordId) => {
    const res = await api.get(`modules/${tableName}/record/${recordId}/workflow-runs`);
    return { inProgress: res.data?.inProgress || [], finished: res.data?.finished || [] };
};

// Templates configured for the module ({ id, name }), offered in the record's Actions menu
export const fetchModuleTemplates = async (tableName) => {
    const res = await api.get(`modules/${tableName}/templates`);
    return res.data?.templates || [];
};

// The template filled with the record's values: { id, name, html }
export const renderRecordTemplate = async (tableName, recordId, templateId) => {
    const res = await api.get(`modules/${tableName}/record/${recordId}/templates/${templateId}`);
    return res.data?.template || null;
};

// The signed-in user's list settings for a module; `stored` is false when they can't be kept on the server
export const fetchListPreferences = async (tableName) => {
    const res = await api.get(`modules/${tableName}/list-preferences`);
    return { stored: Boolean(res.data?.stored), visibleColumns: res.data?.preferences?.visibleColumns || [] };
};

// The columns the user shows, in order; an empty list goes back to the layout default
export const saveListVisibleColumns = async (tableName, visibleColumns) => {
    const res = await api.put(`modules/${tableName}/list-preferences`, { visibleColumns });
    return { stored: Boolean(res.data?.stored) };
};

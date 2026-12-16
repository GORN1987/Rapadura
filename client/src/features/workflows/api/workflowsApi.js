import api from '../../../api';

// Every workflow ({ id, name, module_name, moduleDisplayName, description, enabled, stepCount, date_modified }),
// or only the ones of `moduleName`
export const fetchWorkflows = async (moduleName = null) => {
    const res = await api.get('workflows', { params: moduleName ? { module: moduleName } : {} });
    return res.data?.workflows || [];
};

// { id, name, module_name, description, enabled, definition: { nodes, edges }, problems }
export const fetchWorkflow = async (id) => {
    const res = await api.get(`workflows/${id}`);
    return res.data?.workflow || null;
};

// What the designer needs about a module: { module, fields, emailAccounts, operators }
export const fetchWorkflowMeta = async (tableName) => {
    const res = await api.get(`workflows/meta/${tableName}`);
    return res.data;
};

// { name, module_name, description, enabled, definition }; resolves to { id, problems }
export const saveWorkflow = async (id, payload) => {
    if (id) {
        const res = await api.put(`workflows/${id}`, payload);
        return { id, problems: res.data?.problems || [] };
    }
    const res = await api.post('workflows', payload);
    return { id: res.data?.id, problems: res.data?.problems || [] };
};

export const deleteWorkflow = (id) => api.delete(`workflows/${id}`);

// Steps of the workflow waiting on timers: [{ id, recordId, nodeId, runAt, status, attempts, lastError, queuedAt }]
export const fetchWorkflowQueue = async (id) => {
    const res = await api.get(`workflows/${id}/queue`);
    return res.data?.items || [];
};

// Runs an AI step's settings on a record without saving: { prompt, answer, values, outcomes }
export const testAiStep = async (moduleName, recordId, config) => {
    const res = await api.post('workflows/ai-test', { module_name: moduleName, recordId, config });
    return res.data;
};

export const cancelQueueItem = (itemId) => api.delete(`workflows/queue/${itemId}`);

export const runQueueItemNow = (itemId) => api.post(`workflows/queue/${itemId}/run-now`);

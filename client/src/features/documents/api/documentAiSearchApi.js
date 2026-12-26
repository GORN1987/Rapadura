import api from '../../../api';

// { searches, modules: [{ tableName, displayName, documents }], configured, model, visionModel }
// moduleTable: only the searches and documents of that module
export const fetchDocumentAiSearches = async (moduleTable) => {
    const { data } = await api.get('document-ai-search', { params: moduleTable ? { module: moduleTable } : {} });
    return {
        searches: data?.searches || [],
        modules: data?.modules || [],
        configured: Boolean(data?.configured),
        model: data?.model || '',
        visionModel: data?.visionModel || ''
    };
};

// moduleTable: null searches the documents of every module
export const startDocumentAiSearch = async (query, moduleTable) => (
    await api.post('document-ai-search', { query, moduleTable: moduleTable || null })
).data.search;

// { search, flags: [{ id, reason, status, readAs, document: { moduleTable, moduleName, recordId, recordLabel, field, path, fileName } }] }
export const fetchDocumentAiSearch = async (id) => {
    const res = await api.get(`document-ai-search/${id}`);
    return { search: res.data.search, flags: res.data.flags || [] };
};

export const cancelDocumentAiSearch = async (id) => (await api.post(`document-ai-search/${id}/cancel`)).data.search;

export const deleteDocumentAiSearch = (id) => api.delete(`document-ai-search/${id}`);

// status: 'pending' | 'confirmed' | 'dismissed'
export const setDocumentAiFlagStatus = (flagId, status) => api.patch(`document-ai-search/flags/${flagId}`, { status });

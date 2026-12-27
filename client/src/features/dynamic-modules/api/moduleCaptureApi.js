import api from '../../../api';

/*
 * Filling a record from a picture or PDF (turned on per module in the Module Builder).
 * A suggestion is { field, text, value, issue, candidates: [{ id, label }] }: `text` is what the document
 * says and `value` what the field would hold, null when the text doesn't fit it (`issue` says why).
 */

// { enabled, aiReady, fileField }
export const fetchCaptureStatus = async (tableName) => (await api.get(`modules/${tableName}/capture`)).data;

// Reads the file; nothing is saved → { suggestions, other: [{ label, value, field }], missing: [field names] }
export const captureDocument = async (tableName, file, signal) => (
    await api.post(`modules/${tableName}/capture`, file, {
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        signal
    })
).data;

// The suggestion for `field` from a text of the document
export const resolveCaptureText = async (tableName, field, text) => (
    await api.post(`modules/${tableName}/capture/resolve`, { field, text })
).data.suggestion;

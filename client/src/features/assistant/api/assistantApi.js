import api from '../../../api';
import { getLanguage, t } from '../../../i18n';

// { available, name, avatar, model }
export const fetchAssistant = async () => {
    const { data } = await api.get('assistant');
    return { available: Boolean(data?.available), name: data?.name || 'Assistant', avatar: data?.avatar || '', model: data?.model || '' };
};

/**
 * Sends one turn to the assistant: { messages, message?, decision?: 'approve' | 'decline' }.
 * The server streams newline-delimited JSON events; `onEvent` receives each ({ type: 'status' | 'action'
 * | 'result' | 'error', ... }). Aborting `signal` stops the agent. Uses fetch, as axios can't stream.
 */
export const sendAssistantTurn = async (body, onEvent, signal) => {
    const token = localStorage.getItem('token');
    const res = await fetch(new URL('assistant/chat', `${api.defaults.baseURL.replace(/\/?$/, '/')}`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Language': getLanguage(), ...(token && { Authorization: `Bearer ${token}` }) },
        body: JSON.stringify(body),
        signal
    });
    if (!res.ok || !res.body) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload.message || t('The assistant answered {status}.', { status: res.status }));
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
        const { value, done } = await reader.read();
        buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        lines.filter((line) => line.trim()).forEach((line) => onEvent(JSON.parse(line)));
        if (done) break;
    }
    if (buffer.trim()) onEvent(JSON.parse(buffer));
};

// --- Admin: the avatar image ---

// Uploads an image; resolves to its path (the value of the agentAvatar setting)
export const uploadAssistantAvatar = async (file) => (
    await api.post('ai-settings/avatar', file, { headers: { 'Content-Type': file.type || 'application/octet-stream' } })
).data.path;

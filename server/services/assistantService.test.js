jest.mock('../db', () => ({
    executeQuery: jest.fn(async () => [{ display_name: 'Ann' }]),
    dialect: 'mysql',
    SQL: {}
}));
jest.mock('./aiSettingsService', () => ({
    getSettings: jest.fn(async () => ({
        configured: true, agentEnabled: true, ollamaUrl: 'http://ollama', model: 'm', agentModel: '', agentName: 'Robo'
    }))
}));
jest.mock('./ollamaService', () => ({
    getCapabilities: jest.fn(async () => ['completion', 'tools']),
    chatWithTools: jest.fn()
}));

const ollamaService = require('./ollamaService');
const assistantService = require('./assistantService');

// The REST API the MCP tools call, recording every request
const makeApi = () => {
    const calls = [];
    return {
        calls,
        request: async (method, path, body) => {
            calls.push({ method, path, body });
            if (method === 'GET' && path === '/modules') return { modules: [{ display_name: 'Contacts', table_name: 'contacts', is_system: 0 }] };
            if (method === 'POST' && path === '/modules/contacts/search') {
                return { columns: [{ name: 'name', type: 'VARCHAR(255)' }], rows: [{ id: 7, name: 'Bob' }] };
            }
            if (method === 'POST' && path === '/modules/contacts/records') return { id: 12, message: 'Created.' };
            throw new Error(`Unexpected ${method} ${path}`);
        }
    };
};

const call = (name, args) => ({ role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }] });
const say = (content) => ({ role: 'assistant', content });

const turn = async (api, input) => {
    const events = [];
    assistantService.createApi = () => api;
    const result = await assistantService.runTurn({
        user: { id: 1 }, token: 't', apiBaseUrl: 'http://api', input, emit: (e) => events.push(e)
    });
    return { result, events };
};

beforeEach(() => ollamaService.chatWithTools.mockReset());

test('lookups run at once and the answer comes back', async () => {
    const api = makeApi();
    ollamaService.chatWithTools
        .mockResolvedValueOnce(call('search_records', { module: 'contacts', filters: [{ field: 'name', operator: 'CONTAINS', value: 'Bob' }] }))
        .mockResolvedValueOnce(say('Bob is contact #7.'));

    const { result, events } = await turn(api, { messages: [], message: 'Find Bob' });

    expect(result.reply).toBe('Bob is contact #7.');
    expect(result.pending).toBeNull();
    expect(result.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect(result.messages[2].content).toContain('Bob');
    expect(events).toContainEqual({ type: 'status', text: 'Searching Contacts (name CONTAINS "Bob")…' });
    // The prompt tells the model who it is and which modules exist
    const system = ollamaService.chatWithTools.mock.calls[0][1].messages[0];
    expect(system.content).toContain('You are Robo');
    expect(system.content).toContain('- Contacts (contacts)');
});

test('a change waits for confirmation and runs once approved', async () => {
    const api = makeApi();
    ollamaService.chatWithTools.mockResolvedValueOnce(call('create_record', { module: 'contacts', data: { name: 'Ann' } }));

    const first = await turn(api, { messages: [], message: 'Add contact Ann' });
    expect(first.result.pending).toEqual({ text: 'Create a record in Contacts: name = Ann', tool: 'create_record' });
    expect(api.calls.some((c) => c.method === 'POST' && c.path === '/modules/contacts/records')).toBe(false);

    ollamaService.chatWithTools.mockResolvedValueOnce(say('Ann was added.'));
    const second = await turn(api, { messages: first.result.messages, decision: 'approve' });

    expect(api.calls).toContainEqual({ method: 'POST', path: '/modules/contacts/records', body: { name: 'Ann' } });
    expect(second.events).toContainEqual({
        type: 'action',
        action: { kind: 'done', text: 'Create a record in Contacts: name = Ann', path: '/modules/contacts/12' }
    });
    expect(second.result.reply).toBe('Ann was added.');
    expect(second.result.pending).toBeNull();
});

test('a declined change is not run and the model is told', async () => {
    const api = makeApi();
    ollamaService.chatWithTools.mockResolvedValueOnce(call('create_record', { module: 'contacts', data: { name: 'Ann' } }));
    const first = await turn(api, { messages: [], message: 'Add contact Ann' });

    ollamaService.chatWithTools.mockResolvedValueOnce(say('OK, I did not add her.'));
    const second = await turn(api, { messages: first.result.messages, decision: 'decline' });

    expect(api.calls.some((c) => c.path === '/modules/contacts/records')).toBe(false);
    const toolMessage = second.result.messages.find((m) => m.role === 'tool');
    expect(toolMessage.content).toContain('NOT done');
    expect(second.result.reply).toBe('OK, I did not add her.');
});

test('a new request while a change waits declines it first', async () => {
    const api = makeApi();
    ollamaService.chatWithTools.mockResolvedValueOnce(call('create_record', { module: 'contacts', data: { name: 'Ann' } }));
    const first = await turn(api, { messages: [], message: 'Add contact Ann' });

    ollamaService.chatWithTools.mockResolvedValueOnce(say('Sure.'));
    const second = await turn(api, { messages: first.result.messages, message: 'Never mind' });

    expect(second.result.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user', 'assistant']);
    expect(api.calls.some((c) => c.path === '/modules/contacts/records')).toBe(false);
});

test('open_page asks the client to navigate', async () => {
    const api = makeApi();
    ollamaService.chatWithTools
        .mockResolvedValueOnce(call('open_page', { page: 'module', module: 'contacts', id: 7 }))
        .mockResolvedValueOnce(say('Here is Bob.'));

    const { events } = await turn(api, { messages: [], message: 'Open Bob' });

    expect(events).toContainEqual({ type: 'action', action: { kind: 'navigate', path: '/modules/contacts/7', text: 'Opening Contacts #7' } });
});

test('a model that cannot call tools is refused', async () => {
    ollamaService.getCapabilities.mockResolvedValueOnce(['completion']);
    assistantService.capabilityCache.clear();
    await expect(turn(makeApi(), { messages: [], message: 'Hi' })).rejects.toThrow("can't call tools");
});

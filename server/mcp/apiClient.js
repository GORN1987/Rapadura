const { getRequestLanguage } = require('../i18n');

// Calls the REST API (/api) on behalf of an MCP client, so every route keeps its own
// permission, team and validation checks.

class ApiError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

/**
 * @param {string} baseUrl - the API root, e.g. http://localhost:5000/api
 * @param {() => Promise<string>} getToken - the JWT sent as the Bearer token
 * @param {() => Promise<void>} [refreshToken] - called once when the API rejects the token
 */
const createApiClient = ({ baseUrl, getToken, refreshToken }) => {
    const send = async (method, path, body) => {
        const response = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${await getToken()}`,
                // The assistant calls the API on behalf of a request: keep its language
                ...(getRequestLanguage() && { 'X-Language': getRequestLanguage() }),
                ...(body !== undefined && { 'Content-Type': 'application/json' })
            },
            body: body !== undefined ? JSON.stringify(body) : undefined
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload.success === false) {
            throw new ApiError(response.status, payload.message || `${method} ${path} failed with HTTP ${response.status}.`);
        }
        return payload;
    };

    const request = async (method, path, body) => {
        try {
            return await send(method, path, body);
        } catch (error) {
            // 401: no token, 403: expired token (or a missing permission, which the retry reports again)
            if (!refreshToken || !(error instanceof ApiError) || ![401, 403].includes(error.status)) throw error;
            await refreshToken();
            return send(method, path, body);
        }
    };

    return { request };
};

// Signs in with a username (or email) and password; returns the session JWT
const login = async (baseUrl, username, password) => {
    const response = await fetch(`${baseUrl.replace(/\/$/, '')}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.token) {
        throw new ApiError(response.status, payload.message || 'MCP sign-in failed.');
    }
    return payload.token;
};

module.exports = { createApiClient, login, ApiError };

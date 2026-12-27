const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const apiRoutes = require('./routes');
const mcpRoutes = require('./routes/mcpRoutes');
const uploadService = require('./services/uploadService');
const { languageMiddleware } = require('./i18n');

const app = express();

// Tunnels and reverse proxies running on this machine (e.g. ngrok) forward the client's address;
// the OAuth endpoints rate-limit by it
app.set('trust proxy', 'loopback');

// --- Global middleware ---
app.use(cors({
    origin: process.env.CLIENT_ORIGIN || 'http://localhost:3000',
    credentials: true
}));
// Record templates are HTML documents (their images are uploaded separately, see /upload)
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// --- Uploaded files (template images, files of FILE fields); public so documents, printouts and
// record links can show them ---
app.use(uploadService.UPLOAD_URL_PATH, express.static(uploadService.UPLOAD_DIR, {
    index: false,
    setHeaders: (res, filePath) => uploadService.setServeHeaders(res, filePath)
}));

// --- Health check ---
app.get('/', (req, res) => {
    res.status(200).json({ message: 'API Server is running successfully!' });
});

// --- API ---
app.use('/api', languageMiddleware, apiRoutes);

// --- MCP server for AI assistants and its OAuth sign-in (see mcp/README.md) ---
app.use(mcpRoutes);

module.exports = app;

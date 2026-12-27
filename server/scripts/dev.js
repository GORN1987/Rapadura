/*
 * Runs the server and restarts it when a source file changes (used by docker-compose).
 * It compares file times instead of using `node --watch`, because changes made on a Windows or Mac
 * host don't raise file events in a container. When the server stops by itself this stops too, so
 * Docker's restart policy still applies, e.g. while the database is starting.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SKIPPED_DIRS = ['node_modules', 'upload', 'coverage'];
const CHECK_MS = 2000;

const listFiles = async (dir) => {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    const files = await Promise.all(entries.map((entry) => {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) return SKIPPED_DIRS.includes(entry.name) ? [] : listFiles(file);
        return /\.(js|json)$/.test(entry.name) && !entry.name.endsWith('.test.js') ? [file] : [];
    }));
    return files.flat();
};

// Changes when a file is saved, added or removed
const takeSnapshot = async () => {
    const files = await listFiles(ROOT);
    const times = await Promise.all(files.map(async (file) => `${file}:${(await fs.promises.stat(file)).mtimeMs}`));
    return times.sort().join('\n');
};

let server;
let restarting = false;

const start = () => {
    server = spawn(process.execPath, ['index.js'], { cwd: ROOT, stdio: 'inherit' });
    server.on('exit', (code) => {
        if (!restarting) process.exit(code ?? 1);
        restarting = false;
        start();
    });
};

const watch = async (previous) => {
    let current = previous;
    try {
        current = await takeSnapshot();
    } catch (err) {
        // A file went away while reading: the next check sees the result
    }
    if (previous && current !== previous && !restarting) {
        console.log('Files changed, restarting the server...');
        restarting = true;
        server.kill();
    }
    setTimeout(watch, CHECK_MS, current);
};

['SIGTERM', 'SIGINT'].forEach((signal) => process.on(signal, () => {
    server.kill(signal);
    process.exit(0);
}));

start();
watch(null);

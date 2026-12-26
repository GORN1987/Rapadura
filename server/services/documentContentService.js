const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const uploadService = require('./uploadService');

/*
 * Turns an uploaded file into what a model can read, for the document AI search:
 *  - PDF with a text layer → its text (pdftotext)
 *  - scanned PDF (little or no text) → its first pages as JPEG pictures (pdftoppm), for a vision model
 *  - PNG / JPEG / WebP image → the picture itself, for a vision model
 *  - plain-text formats (txt, csv, md, …) → the text
 * The PDF tools come from poppler-utils (installed in the server's Docker image).
 */

const run = promisify(execFile);

const TOOL_TIMEOUT_MS = 60000;
// Pages whose text is read (a long PDF's verdict rarely depends on page 80)
const MAX_TEXT_PAGES = 50;
// Pages of a scanned PDF sent as pictures: each one takes a large share of the model's context
const MAX_IMAGE_PAGES = 3;
// Longest side of a rendered page, in pixels: readable print without blowing up the context
const PAGE_RENDER_SIZE = 1400;
// Below this many letters/digits per page, a PDF is taken as scanned
const MIN_TEXT_CHARS_PER_PAGE = 50;
// A scanned PDF's own text is still sent when there is no vision model, if it has at least this much
const MIN_FALLBACK_TEXT_CHARS = 20;

const TEXT_EXTENSIONS = ['txt', 'csv', 'tsv', 'md', 'json', 'xml', 'html', 'htm', 'log'];
// Image formats Ollama's vision models decode (GIF is left out)
const VISION_IMAGE_FORMATS = ['png', 'jpg', 'webp'];

class DocumentContentError extends Error {}

const isPdf = (buffer) => buffer.subarray(0, 1024).includes('%PDF-');

const countTextChars = (text) => (String(text).match(/[\p{L}\p{N}]/gu) || []).length;

const compact = (text) => String(text || '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

const runTool = async (tool, args, signal, options = {}) => {
    try {
        return await run(tool, args, { timeout: TOOL_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, signal, ...options });
    } catch (err) {
        if (err.code === 'ENOENT') {
            throw new DocumentContentError(`"${tool}" is not installed on the server: install poppler-utils to read PDFs.`);
        }
        if (signal?.aborted) throw err;
        const detail = String(err.stderr || err.message).trim().split('\n')[0];
        throw new DocumentContentError(`The PDF could not be read (${detail || err.code || 'unknown error'}).`);
    }
};

const getPdfPageCount = async (diskPath, signal) => {
    const { stdout } = await runTool('pdfinfo', [diskPath], signal);
    const match = /^Pages:\s+(\d+)/m.exec(stdout);
    return match ? Number(match[1]) : 0;
};

const getPdfText = async (diskPath, pages, signal) => {
    const { stdout } = await runTool('pdftotext', ['-enc', 'UTF-8', '-l', String(pages), diskPath, '-'], signal);
    return compact(stdout);
};

// The first `pages` pages as base64 JPEGs
const renderPdfPages = async (diskPath, pages, signal) => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rapadura-pdf-'));
    try {
        await runTool('pdftoppm', [
            '-jpeg', '-jpegopt', 'quality=85', '-scale-to', String(PAGE_RENDER_SIZE),
            '-f', '1', '-l', String(pages), diskPath, path.join(dir, 'page')
        ], signal);
        // pdftoppm pads the page numbers (page-01.jpg …), so a name sort keeps the page order
        const files = (await fs.readdir(dir)).filter((name) => name.endsWith('.jpg')).sort();
        return Promise.all(files.map(async (name) => (await fs.readFile(path.join(dir, name))).toString('base64')));
    } finally {
        await fs.rm(dir, { recursive: true, force: true });
    }
};

const extractPdf = async (diskPath, { canReadImages, signal }) => {
    const pageCount = await getPdfPageCount(diskPath, signal);
    const textPages = Math.min(pageCount || MAX_TEXT_PAGES, MAX_TEXT_PAGES);
    const text = await getPdfText(diskPath, textPages, signal);
    const pageNote = pageCount > textPages ? ` (first ${textPages} of ${pageCount} pages)` : '';

    if (countTextChars(text) >= MIN_TEXT_CHARS_PER_PAGE * Math.max(textPages, 1)) {
        return { readAs: 'text', kind: 'PDF', text, note: `Text of the PDF${pageNote}.` };
    }

    // Scanned (or mostly pictures): the model has to look at the pages
    if (canReadImages) {
        const imagePages = Math.min(pageCount || MAX_IMAGE_PAGES, MAX_IMAGE_PAGES);
        const images = await renderPdfPages(diskPath, imagePages, signal);
        if (!images.length) throw new DocumentContentError('The PDF pages could not be rendered.');
        const shown = pageCount > images.length ? `the first ${images.length} of its ${pageCount} pages` : `its ${images.length} page(s)`;
        return { readAs: 'pages', kind: 'scanned PDF', images, text, note: `Scanned PDF: ${shown} are attached as pictures.` };
    }
    if (countTextChars(text) >= MIN_FALLBACK_TEXT_CHARS) {
        return { readAs: 'text', kind: 'PDF', text, note: `Mostly scanned PDF: only the little text it contains${pageNote}.` };
    }
    return { skip: 'Scanned PDF without text, and no model that reads pictures is set up.' };
};

/**
 * What the model reads of the file at `diskPath`:
 *  { readAs: 'text', kind, text, note } | { readAs: 'pages' | 'image', kind, images, text?, note } | { skip: reason }
 * `canReadImages` says whether a vision model is available for pictures.
 */
const extractContent = async (diskPath, { canReadImages = false, signal } = {}) => {
    let buffer;
    try {
        buffer = await fs.readFile(diskPath);
    } catch (err) {
        if (err.code === 'ENOENT') return { skip: 'The file is missing from the upload folder.' };
        throw err;
    }
    if (!buffer.length) return { skip: 'The file is empty.' };

    if (isPdf(buffer)) return extractPdf(diskPath, { canReadImages, signal });

    const imageFormat = uploadService.detectImageFormat(buffer);
    if (imageFormat) {
        if (!VISION_IMAGE_FORMATS.includes(imageFormat)) return { skip: `${imageFormat.toUpperCase()} images can't be read by the model.` };
        if (!canReadImages) return { skip: 'Image, and no model that reads pictures is set up.' };
        return { readAs: 'image', kind: 'image', images: [buffer.toString('base64')], note: 'The image is attached.' };
    }

    const ext = path.extname(diskPath).slice(1).toLowerCase();
    if (TEXT_EXTENSIONS.includes(ext)) {
        let text = buffer.toString('utf8');
        if (ext === 'html' || ext === 'htm') text = text.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
        return { readAs: 'text', kind: `${ext.toUpperCase()} file`, text: compact(text), note: 'Text of the file.' };
    }

    return { skip: `Unsupported file type${ext ? ` (.${ext})` : ''}: only PDFs, images and text files are read.` };
};

module.exports = { extractContent, DocumentContentError };

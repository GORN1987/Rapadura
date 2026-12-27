const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { t } = require('../i18n');

/*
 * Files uploaded from the app (images placed in record templates, files of FILE fields), stored in
 * server/upload and served publicly at /upload/<file name>. Names start with a random part, so a
 * file is only reachable through the documents and records that link to it.
 */

const UPLOAD_DIR = path.join(__dirname, '..', 'upload');
const UPLOAD_URL_PATH = '/upload';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

// Accepted image formats, recognised by their first bytes (the declared content type isn't trusted).
// SVG is left out on purpose: it can carry scripts.
const IMAGE_SIGNATURES = [
    { ext: 'png', matches: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
    { ext: 'jpg', matches: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    { ext: 'gif', matches: (b) => b.length > 6 && ['GIF87a', 'GIF89a'].includes(b.subarray(0, 6).toString('ascii')) },
    { ext: 'webp', matches: (b) => b.length > 12 && b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' }
];

// FILE field files are named <32 hex chars>_<original name made safe>; the value saved on the
// record is their public path (/upload/<file name>), which fits the field's VARCHAR(255) column
const MAX_ORIGINAL_NAME_LENGTH = 150;
const FIELD_FILE_NAME = /^([0-9a-f]{32})_([A-Za-z0-9._-]{1,150})$/;

// Shown by the browser; every other upload is sent as a download, so files such as HTML or SVG
// can't run scripts on the server's origin
const INLINE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf'];

class UploadError extends Error {}

// Keeps the original name readable while limiting it to characters that are safe in a URL path
const toSafeFileName = (name) => {
    const base = path.basename(String(name || '')).normalize('NFKD').replace(/[̀-ͯ]/g, '');
    const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[._-]+/, '');
    if (!cleaned) return 'file';
    if (cleaned.length <= MAX_ORIGINAL_NAME_LENGTH) return cleaned;
    const ext = path.extname(cleaned).slice(0, 16);
    return cleaned.slice(0, MAX_ORIGINAL_NAME_LENGTH - ext.length) + ext;
};

class UploadService {
    async ensureDirectory() {
        await fs.mkdir(UPLOAD_DIR, { recursive: true });
    }

    /**
     * Stores an image and returns { fileName, path } where path is its public URL path.
     */
    async saveImage(buffer) {
        if (!Buffer.isBuffer(buffer) || !buffer.length) throw new UploadError(t('No image was received.'));
        if (buffer.length > MAX_IMAGE_BYTES) throw new UploadError(t('Images can be at most 10 MB.'));

        const format = IMAGE_SIGNATURES.find((signature) => signature.matches(buffer));
        if (!format) throw new UploadError(t('Only PNG, JPEG, GIF and WebP images can be uploaded.'));

        await this.ensureDirectory();
        const fileName = `${crypto.randomBytes(16).toString('hex')}.${format.ext}`;
        await fs.writeFile(path.join(UPLOAD_DIR, fileName), buffer);
        return { fileName, path: `${UPLOAD_URL_PATH}/${fileName}` };
    }

    /**
     * Stores the file of a FILE field and returns { fileName, originalName, path }; path is the
     * value to save on the record.
     */
    async saveFieldFile(buffer, originalName) {
        if (!Buffer.isBuffer(buffer) || !buffer.length) throw new UploadError(t('No file was received.'));
        if (buffer.length > MAX_FILE_BYTES) throw new UploadError(t('Files can be at most 25 MB.'));

        await this.ensureDirectory();
        const safeName = toSafeFileName(originalName);
        const fileName = `${crypto.randomBytes(16).toString('hex')}_${safeName}`;
        await fs.writeFile(path.join(UPLOAD_DIR, fileName), buffer);
        return { fileName, originalName: safeName, path: `${UPLOAD_URL_PATH}/${fileName}` };
    }

    // Whether `value` links to a file stored by saveFieldFile (the only values FILE fields accept)
    isFieldFilePath(value) {
        const prefix = `${UPLOAD_URL_PATH}/`;
        return typeof value === 'string' && value.startsWith(prefix) && FIELD_FILE_NAME.test(value.slice(prefix.length));
    }

    // Absolute path on disk of a FILE field value (null when it isn't one)
    getFieldFileDiskPath(value) {
        return this.isFieldFilePath(value) ? path.join(UPLOAD_DIR, value.slice(UPLOAD_URL_PATH.length + 1)) : null;
    }

    // Name the file had when it was uploaded (made safe), from a FILE field value
    getOriginalName(value) {
        return FIELD_FILE_NAME.exec(path.basename(String(value || '')))?.[2] || path.basename(String(value || ''));
    }

    // 'png' | 'jpg' | 'gif' | 'webp' from the file's first bytes, or null
    detectImageFormat(buffer) {
        return IMAGE_SIGNATURES.find((signature) => signature.matches(buffer))?.ext || null;
    }

    // Headers of a file served from the upload folder; FILE field files keep their original name
    setServeHeaders(res, filePath) {
        res.setHeader('X-Content-Type-Options', 'nosniff');

        const fileName = path.basename(filePath);
        const isInline = INLINE_EXTENSIONS.includes(path.extname(fileName).slice(1).toLowerCase());
        const originalName = FIELD_FILE_NAME.exec(fileName)?.[2];

        if (!isInline) res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
        if (!isInline || originalName) {
            const disposition = isInline ? 'inline' : 'attachment';
            res.setHeader('Content-Disposition', originalName ? `${disposition}; filename="${originalName}"` : disposition);
        }
    }
}

const uploadService = new UploadService();
uploadService.UploadError = UploadError;
uploadService.UPLOAD_DIR = UPLOAD_DIR;
uploadService.UPLOAD_URL_PATH = UPLOAD_URL_PATH;
uploadService.MAX_IMAGE_BYTES = MAX_IMAGE_BYTES;
uploadService.MAX_FILE_BYTES = MAX_FILE_BYTES;

module.exports = uploadService;

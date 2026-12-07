/*
 * Older mailers put accented characters straight into headers (e.g. "Subject: 20 vagas de estágio"
 * written in ISO-8859-1/Windows-1252) instead of encoding them as RFC 2047 words. Mail parsers read
 * header bytes as UTF-8, so such characters turn into U+FFFD (�) and are lost.
 *
 * fixHeaderCharset rewrites the header block of a raw message so every header line is valid UTF-8:
 * lines that already are (plain ASCII, encoded words, UTF-8 sent raw) are left alone, the others are
 * read as Windows-1252 (a superset of ISO-8859-1, the usual charset of those mailers). The body is
 * not touched: its charset is declared in its own Content-Type.
 */

const utf8 = new TextDecoder('utf-8', { fatal: true });
const latin = new TextDecoder('windows-1252');

const isValidUtf8 = (bytes) => {
    try {
        utf8.decode(bytes);
        return true;
    } catch (e) {
        return false;
    }
};

// Index where the body starts (after the first empty line), or -1 when there is none
const headerEnd = (buf) => {
    for (let i = 0; i < buf.length - 1; i += 1) {
        if (buf[i] !== 0x0a) continue;
        if (buf[i + 1] === 0x0a) return i + 2;
        if (buf[i + 1] === 0x0d && buf[i + 2] === 0x0a) return i + 3;
    }
    return -1;
};

const fixHeaderCharset = (raw) => {
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    const end = headerEnd(buf);
    const header = end === -1 ? buf : buf.subarray(0, end);
    if (!header.some((b) => b >= 0x80) || isValidUtf8(header)) return buf;

    const lines = [];
    let start = 0;
    for (let i = 0; i <= header.length; i += 1) {
        if (i === header.length || header[i] === 0x0a) {
            const line = header.subarray(start, Math.min(i + 1, header.length));
            lines.push(isValidUtf8(line) ? line : Buffer.from(latin.decode(line), 'utf8'));
            start = i + 1;
        }
    }
    return Buffer.concat(end === -1 ? lines : [...lines, buf.subarray(end)]);
};

module.exports = { fixHeaderCharset };

const { simpleParser } = require('mailparser');
const { fixHeaderCharset } = require('./mailHeaderCharset');

const message = (subjectBytes) => Buffer.concat([
    Buffer.from('From: "Vagas" <a@b.com>\r\nSubject: '),
    subjectBytes,
    Buffer.from('\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nolá\r\n')
]);

describe('fixHeaderCharset', () => {
    it('reads raw Latin-1 header bytes as Windows-1252', async () => {
        const raw = message(Buffer.from('20 vagas de est\xe1gio', 'latin1'));
        const parsed = await simpleParser(fixHeaderCharset(raw));
        expect(parsed.subject).toBe('20 vagas de estágio');
        expect(parsed.text.trim()).toBe('olá');
    });

    it('leaves UTF-8 and encoded-word headers alone', async () => {
        const utf = message(Buffer.from('estágio'));
        expect(fixHeaderCharset(utf)).toBe(utf);
        const encoded = message(Buffer.from('=?ISO-8859-1?Q?est=E1gio?='));
        expect(fixHeaderCharset(encoded)).toBe(encoded);
        expect((await simpleParser(fixHeaderCharset(encoded))).subject).toBe('estágio');
    });
});

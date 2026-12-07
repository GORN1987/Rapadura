const Imap = require('node-imap');
const { simpleParser } = require('mailparser');
const emailLogService = require('./emailLogService');
const crypto = require('crypto');
const { normalizeBody, toSnippet } = require('./emailBodyService');
const { fixHeaderCharset } = require('./mailHeaderCharset');

// Reads a stream to the end as one Buffer
const readStream = (stream) => new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.once('end', () => resolve(Buffer.concat(chunks)));
    stream.once('error', reject);
});

// Identifies a message across syncs, so importing it again updates its row instead of adding one
const messageUuid = (parsed, raw) => {
    if (parsed.messageId) return `msgid:${parsed.messageId}`.slice(0, 255);
    const end = raw.indexOf('\r\n\r\n');
    const header = end === -1 ? raw : raw.subarray(0, end);
    return `sha1:${crypto.createHash('sha1').update(header).digest('hex')}`;
};
class ImapService {
    // options: { port, tls, account: { id, name } } (993 over TLS by default; account for the email log)
    fetchAndSaveEmails(username, password, imapServer, { port = 993, tls = true, account = {} } = {}) {
        // Messages that couldn't be read are logged and skipped
        const logMessageProblem = (level, seqno, message, error) => emailLogService.log({
            level,
            category: 'inbound',
            action: 'parse',
            message: `Message ${seqno} of ${account.name ? `"${account.name}"` : `${username}@${imapServer}`}: ${message}`,
            accountId: account.id,
            details: { seqno, host: imapServer, username },
            error
        });
        const imap = new Imap({
            user: username,
            password: password,
            host: imapServer,
            port,
            tls,
            tlsOptions: { rejectUnauthorized: false }
        });

        let emailList = [];
        let mailCount = 0;

        return new Promise((resolve, reject) => {
            imap.once('ready', () => {
                console.log('Successfully connected and authenticated.');

                imap.openBox('INBOX', true, (err, box) => {
                    if (err) {
                        imap.end();
                        return reject(err);
                    }

                    imap.search(['UNSEEN'], (err, results) => {
                        if (err) {
                            imap.end();
                            return reject(err);
                        }

                        console.log(`Found ${results.length} unread emails.`);

                        if (!results.length) {
                            imap.end();
                            return resolve(0);
                        }

                        // Cap results at 20 max per batch execution
                        const targetResults = results.slice(0, 20);
                        
                        const fetch = imap.fetch(targetResults, {
                            bodies: '',
                            struct: true
                        });

                        // Saves the batch once every message was read (or skipped)
                        const finishMessage = async () => {
                            mailCount++;
                            if (mailCount !== targetResults.length) return;
                            try {
                                // Required here: emailService requires this module, so at load time it isn't ready yet
                                const emailService = require('./emailService');
                                await emailService.saveEmailsToDB(emailList);
                                resolve(emailList.length);
                            } catch (dbErr) {
                                reject(dbErr);
                            } finally {
                                imap.end();
                            }
                        };

                        fetch.on('message', (msg, seqno) => {
                            msg.on('body', async (stream) => {
                                let raw;
                                try {
                                    // Headers written in Latin-1 would lose their accents in the parser
                                    raw = fixHeaderCharset(await readStream(stream));
                                } catch (readErr) {
                                    await logMessageProblem('error', seqno, `could not be read and was skipped: ${readErr.message}`, readErr);
                                    await finishMessage();
                                    return;
                                }
                                simpleParser(raw, async (err, parsed) => {
                                    if (err) {
                                        console.error(`Error parsing message ${seqno}:`, err);
                                        await logMessageProblem('error', seqno, `could not be parsed and was skipped: ${err.message}`, err);
                                        await finishMessage();
                                        return;
                                    }

                                    const htmlBody = parsed.html || parsed.textAsHtml || parsed.text || '';
                                    // Messages whose headers didn't parse keep their raw MIME here; the preview is
                                    // taken from the decoded body (the full body is decoded again when opened)
                                    let snippet = '';
                                    try {
                                        snippet = toSnippet(await normalizeBody(htmlBody));
                                    } catch (decodeErr) {
                                        console.warn(`Could not decode message ${seqno} for its preview:`, decodeErr.message);
                                        await logMessageProblem('warning', seqno, `its preview could not be decoded: ${decodeErr.message}`, decodeErr);
                                    }

                                    const emailData = {
                                        mail_uuid: messageUuid(parsed, raw),
                                        sender_email: parsed.from ? parsed.from.text : `sender-${seqno}@example.com`,
                                        subject: parsed.subject || `Subject ${seqno}`,
                                        received_at: parsed.date ? parsed.date.toISOString() : new Date().toISOString(),
                                        snippet: snippet || 'No preview available.',
                                        raw_body: htmlBody
                                    };

                                    emailList.push(emailData);
                                    await finishMessage();
                                });
                            });
                        });

                        fetch.on('error', (err) => {
                            reject(err);
                            imap.end();
                        });
                    });
                });
            });

            imap.on('error', (err) => {
                // The IMAP codes (e.g. textCode AUTHENTICATIONFAILED, code ENOTFOUND) stay on the cause for the email log
                const error = new Error(`IMAP Connection Error: ${err.message}`);
                error.cause = err;
                reject(error);
            });

            imap.on('end', () => {
                console.log('IMAP connection ended.');
            });

            imap.connect();
        });
    }
}

module.exports = new ImapService();
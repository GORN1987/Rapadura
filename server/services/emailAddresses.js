const { t } = require('../i18n');

/*
 * EMAIL fields hold one or more addresses in their column as "primary@x.com, other@y.com": the
 * first address is the primary one. Keeping a plain list lets login (FIND_IN_SET on users.email),
 * reports, CSV exports and templates read the column as they always did.
 */

const SEPARATOR = ', ';
// EMAIL columns are VARCHAR(255) (users.email is indexed, so it isn't widened)
const MAX_LENGTH = 255;
const EMAIL_PATTERN = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

const isEmpty = (value) => value === null || value === undefined || String(value).trim() === '';

// "a@x.com, b@y.com" or ['a@x.com', 'b@y.com'] → ['a@x.com', 'b@y.com'] (duplicates dropped, order kept)
const parseEmailList = (value) => {
    const parts = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/);
    const seen = new Set();
    return parts
        .map((address) => String(address ?? '').trim())
        .filter((address) => {
            const key = address.toLowerCase();
            if (!address || seen.has(key)) return false;
            seen.add(key);
            return true;
        });
};

const formatEmailList = (addresses) => parseEmailList(addresses).join(SEPARATOR);

// The primary (first) address of an EMAIL value, or ''
const getPrimaryEmail = (value) => parseEmailList(value)[0] || '';

const isValidEmail = (address) => EMAIL_PATTERN.test(String(address ?? '').trim());

// Value of an EMAIL field as stored; throws on invalid addresses
const normalizeEmailValue = (field, value) => {
    if (isEmpty(value)) return value;
    const addresses = parseEmailList(value);
    const invalid = addresses.find((address) => !isValidEmail(address));
    if (invalid) throw new Error(t('Invalid email address for field "{field}": "{invalid}".', { field, invalid }));
    const stored = addresses.join(SEPARATOR);
    if (stored.length > MAX_LENGTH) {
        throw new Error(t('The email addresses of field "{field}" can\'t exceed {maxLength} characters in total.', { field, maxLength: MAX_LENGTH }));
    }
    return stored;
};

module.exports = { parseEmailList, formatEmailList, getPrimaryEmail, isValidEmail, normalizeEmailValue };

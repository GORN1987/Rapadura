import {
    formatEmailList, getBaseType, getFieldLabel, isEmailField, isEmptyValue, isNumericField, isPasswordField, isValidEmail,
    parseEmailList
} from './fieldTypes';
import { t } from '../../../i18n';

// EMAIL columns are VARCHAR(255): every address of the list counts
const MAX_EMAIL_LIST_LENGTH = 255;

// `isExisting`: the record is already saved, so a blank password keeps the stored one
export const validateField = (col, value, { isExisting = false } = {}) => {
    const isEmpty = isEmptyValue(value);

    if (col.isRequired && isEmpty && !(isExisting && isPasswordField(col))) {
        return t('{label} is required.', { label: getFieldLabel(col) });
    }

    if (isEmpty) return '';

    if (isEmailField(col)) {
        const invalid = parseEmailList(value).find((address) => !isValidEmail(address));
        if (invalid) return t('"{invalid}" is not a valid email address.', { invalid });
        if (formatEmailList(value).length > MAX_EMAIL_LIST_LENGTH) {
            return t('The addresses can\'t exceed {maxEmailListLength} characters in total.', { maxEmailListLength: MAX_EMAIL_LIST_LENGTH });
        }
    }

    if (isNumericField(col)) {
        const numVal = Number(value);
        if (isNaN(numVal)) return t('Must be a valid number.');
        if (col.min !== undefined && numVal < col.min) return t('Value must be at least {min}.', { min: col.min });
        if (col.max !== undefined && numVal > col.max) return t('Value cannot exceed {max}.', { max: col.max });
    }

    if (['string', 'varchar', 'text'].includes(getBaseType(col))) {
        const strVal = String(value);
        if (col.minLength && strVal.length < col.minLength) return t('Must be at least {minLength} characters.', { minLength: col.minLength });
        if (col.maxLength && strVal.length > col.maxLength) return t('Cannot exceed {maxLength} characters.', { maxLength: col.maxLength });
    }

    return '';
};

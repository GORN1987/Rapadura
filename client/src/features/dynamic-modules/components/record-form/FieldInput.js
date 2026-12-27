import React from 'react';
import {
    FormControl,
    FormControlLabel,
    FormHelperText,
    InputLabel,
    MenuItem,
    Select,
    Switch,
    TextField
} from '@mui/material';
import RelationshipField from './RelationshipField';
import TeamsField from './TeamsField';
import FileField from './FileField';
import EmailListField from './EmailListField';
import {
    getFieldLabel,
    isBooleanField,
    isEmailField,
    isFileField,
    isNumericField,
    isPasswordField,
    isRelationshipField,
    isTeamsField,
    isTextAreaField
} from '../../utils/fieldTypes';
import { t } from '../../../../i18n';

/**
 * Renders the editable control matching the field's type.
 * `compact` drops the visible label and hints so the control fits in a table cell.
 * `tableName` is the record's module (FILE fields upload their file to it).
 */
export default function FieldInput({ tableName, col, value: rawValue, error, onChange, onBlur, compact = false }) {
    const value = rawValue ?? '';
    const label = getFieldLabel(col);

    if (isBooleanField(col) && compact) {
        return (
            <Switch
                size="small"
                checked={value === true || value === 'true' || Number(value) === 1}
                onChange={(e) => onChange(e.target.checked ? 1 : 0)}
                color="primary"
                inputProps={{ 'aria-label': label }}
            />
        );
    }

    if (isBooleanField(col)) {
        return (
            <FormControlLabel
                control={
                    <Switch
                        checked={Boolean(value)}
                        onChange={(e) => onChange(e.target.checked ? 1 : 0)}
                        color="primary"
                    />
                }
                label={label}
            />
        );
    }

    if (isTeamsField(col)) {
        return <TeamsField col={col} value={rawValue} error={error} compact={compact} onChange={onChange} />;
    }

    if (isFileField(col)) {
        return <FileField tableName={tableName} col={col} value={rawValue} error={error} compact={compact} onChange={onChange} />;
    }

    if (isEmailField(col)) {
        return <EmailListField col={col} value={rawValue} error={error} compact={compact} onChange={onChange} onBlur={onBlur} />;
    }

    if (isRelationshipField(col)) {
        return (
            <RelationshipField
                col={col}
                value={rawValue}
                error={error}
                compact={compact}
                onChange={(id) => onChange(id, { touch: true })}
            />
        );
    }

    if (Array.isArray(col.options)) {
        return (
            <FormControl fullWidth size="small" error={Boolean(error)}>
                {!compact && <InputLabel>{label}</InputLabel>}
                <Select
                    value={value}
                    label={compact ? undefined : label}
                    displayEmpty={compact}
                    inputProps={{ 'aria-label': label }}
                    onChange={(e) => onChange(e.target.value)}
                    onBlur={onBlur}
                >
                    {!col.isRequired && <MenuItem value=""><em>{t('None')}</em></MenuItem>}
                    {col.options.map((opt) => (
                        <MenuItem key={opt.value || opt} value={opt.value || opt}>
                            {opt.label || opt}
                        </MenuItem>
                    ))}
                </Select>
                {error && <FormHelperText>{error}</FormHelperText>}
            </FormControl>
        );
    }

    const isTextArea = isTextAreaField(col);
    const isPassword = isPasswordField(col);
    const passwordHint = t('Leave blank to keep the current password.');

    return (
        <TextField
            fullWidth
            size="small"
            label={compact ? undefined : label}
            required={col.isRequired}
            error={Boolean(error)}
            helperText={error || (compact ? '' : col.description ?? (isPassword ? passwordHint : ''))}
            type={isPassword ? 'password' : isNumericField(col) ? 'number' : 'text'}
            autoComplete={isPassword ? 'new-password' : undefined}
            placeholder={isPassword && compact ? passwordHint : undefined}
            multiline={isTextArea}
            rows={compact ? undefined : (isTextArea ? 3 : 1)}
            maxRows={compact && isTextArea ? 3 : undefined}
            inputProps={{ 'aria-label': label }}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onBlur}
        />
    );
}

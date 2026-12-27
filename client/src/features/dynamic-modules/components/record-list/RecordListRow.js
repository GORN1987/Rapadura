import React, { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Chip, CircularProgress, IconButton, Link, TableCell, TableRow, Tooltip } from '@mui/material';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import FieldInput from '../record-form/FieldInput';
import useRecordForm from '../../hooks/useRecordForm';
import { saveModuleRecord } from '../../api/moduleRecordsApi';
import { TeamChips } from '../record-form/FieldDisplayValue';
import { FileLink } from '../record-form/FileField';
import { useDialogs } from '../../../../components/ui/dialogs/DialogProvider';
import { showWorkflowMessages } from '../../../../utils/workflowMessages';
import {
    canEditField, formatDateTime, getListOptionLabel, isBooleanField, isDateField, isEmptyValue, isFileField, isListField,
    isTeamsField
} from '../../utils/fieldTypes';
import { t } from '../../../../i18n';

const getRowId = (row) => row?.id ?? row?._id;

export const CellValue = ({ col, value }) => {
    if (isTeamsField(col)) return <TeamChips teams={value} />;
    if (isBooleanField(col)) {
        return (
            <Chip
                label={value ? t('Yes') : t('No')}
                size="small"
                color={value ? 'success' : 'default'}
                variant="outlined"
            />
        );
    }
    if (isDateField(col) && !isEmptyValue(value)) return formatDateTime(value);
    if (isFileField(col) && !isEmptyValue(value)) return <FileLink value={value} />;
    if (isListField(col) && !isEmptyValue(value)) return getListOptionLabel(col, value);
    return String(value ?? '—');
};

// The record name cell links to the record so it can be opened (or opened in a new tab)
export const RecordNameLink = ({ row, value, recordPath }) => (
    <Link
        component={RouterLink}
        to={recordPath}
        underline="hover"
        sx={{ fontWeight: 600, color: 'primary.main' }}
    >
        {isEmptyValue(value) ? t('Record #{row}', { row: getRowId(row) }) : String(value)}
    </Link>
);

const ReadOnlyCell = ({ col, row, isNameColumn, recordPath }) => (
    <TableCell>
        {isNameColumn
            ? <RecordNameLink row={row} value={row[col.name]} recordPath={recordPath} />
            : <CellValue col={col} value={row[col.name]} />}
    </TableCell>
);

const RowActions = ({ children }) => (
    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
        {children}
    </TableCell>
);

// Teams are compared by their ids, every other value as text
const comparable = (value) => (
    Array.isArray(value) ? value.map((item) => item?.id ?? item).sort().join(',') : String(value ?? '')
);
const valuesDiffer = (a, b) => comparable(a) !== comparable(b);

/**
 * Row in inline edit mode: fields the user may edit become inputs, the rest stay read-only.
 * Only changed values are sent on save.
 */
const EditingRow = ({ tableName, columns, row, nameColumns = [], recordPath, hasEditPermission, onCancel, onSaved }) => {
    const { formData, handleFieldChange, handleBlur, validateAll, getFieldError } = useRecordForm(columns, row);
    const [saving, setSaving] = useState(false);
    const dialogs = useDialogs();

    const editableColumns = columns.filter((col) => canEditField(col, hasEditPermission));

    const handleSave = async () => {
        if (saving || !validateAll(editableColumns)) return;

        const changes = {};
        editableColumns.forEach((col) => {
            if (valuesDiffer(formData[col.name], row[col.name])) changes[col.name] = formData[col.name];
        });

        if (Object.keys(changes).length === 0) {
            onCancel();
            return;
        }

        setSaving(true);
        try {
            const response = await saveModuleRecord(tableName, getRowId(row), changes);
            onSaved();
            showWorkflowMessages(dialogs, response?.data?.workflowMessages);
        } catch (error) {
            console.error('Error saving record:', error);
            setSaving(false);
            dialogs.alert({
                title: t('Couldn\'t save the record'),
                message: error.response?.data?.message || t('Failed to save record.'),
                tone: 'error'
            });
        }
    };

    // Enter saves and Escape cancels, ignoring keys from portals (e.g. the relationship picker) and textareas
    const handleKeyDown = (e) => {
        if (!e.currentTarget.contains(e.target)) return;
        if (e.key === 'Escape') {
            onCancel();
        } else if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
            e.preventDefault();
            handleSave();
        }
    };

    return (
        <TableRow selected onKeyDown={handleKeyDown}>
            {columns.map((col) => (
                canEditField(col, hasEditPermission) ? (
                    <TableCell key={col.name} sx={{ minWidth: 160, verticalAlign: 'top' }}>
                        <FieldInput
                            compact
                            tableName={tableName}
                            col={col}
                            value={formData[col.name]}
                            error={getFieldError(col)}
                            onChange={(value, options) => handleFieldChange(col, value, options)}
                            onBlur={() => handleBlur(col)}
                        />
                    </TableCell>
                ) : (
                    <ReadOnlyCell
                        key={col.name}
                        col={col}
                        row={row}
                        isNameColumn={nameColumns.some((nameCol) => nameCol.name === col.name)}
                        recordPath={recordPath}
                    />
                )
            ))}

            <RowActions>
                <Tooltip title={t('Save changes')}>
                    <span>
                        <IconButton size="small" color="success" onClick={handleSave} disabled={saving}>
                            {saving ? <CircularProgress size={16} /> : <CheckIcon fontSize="small" />}
                        </IconButton>
                    </span>
                </Tooltip>
                <Tooltip title={t('Cancel')}>
                    <span>
                        <IconButton size="small" onClick={onCancel} disabled={saving}>
                            <CloseIcon fontSize="small" />
                        </IconButton>
                    </span>
                </Tooltip>
            </RowActions>
        </TableRow>
    );
};

/**
 * A record in the module list view. The name column links to the record; the edit button
 * switches the row to inline editing (only for users with edit permission).
 */
export default function RecordListRow({
    tableName,
    columns,
    row,
    nameColumns = [],
    recordPath,
    isEditing,
    hasEditPermission,
    hasDeletePermission,
    onEdit,
    onCancelEdit,
    onSaved,
    onDelete
}) {
    if (isEditing && hasEditPermission) {
        return (
            <EditingRow
                tableName={tableName}
                columns={columns}
                row={row}
                nameColumns={nameColumns}
                recordPath={recordPath}
                hasEditPermission={hasEditPermission}
                onCancel={onCancelEdit}
                onSaved={onSaved}
            />
        );
    }

    return (
        <TableRow hover>
            {columns.map((col) => (
                <ReadOnlyCell
                    key={col.name}
                    col={col}
                    row={row}
                    isNameColumn={nameColumns.some((nameCol) => nameCol.name === col.name)}
                    recordPath={recordPath}
                />
            ))}

            <RowActions>
                {hasEditPermission && (
                    <Tooltip title={t('Edit Record')}>
                        <IconButton size="small" color="primary" onClick={onEdit}>
                            <EditIcon fontSize="small" />
                        </IconButton>
                    </Tooltip>
                )}
                {hasDeletePermission && (
                    <Tooltip title={t('Delete Record')}>
                        <IconButton size="small" color="error" onClick={onDelete}>
                            <DeleteIcon fontSize="small" />
                        </IconButton>
                    </Tooltip>
                )}
            </RowActions>
        </TableRow>
    );
}

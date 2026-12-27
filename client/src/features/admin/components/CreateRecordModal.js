import React, { useState, useEffect } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  Box,
  IconButton,
  InputAdornment,
  CircularProgress
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import CloseIcon from '@mui/icons-material/Close';
import RelationshipPickerModal from './RelationshipPickerModal';
import { t } from '../../../i18n';

// Aggressive relationship detection
const checkIsRelationship = (col) => {
  if (!col) return false;

  const type = String(col.type || '').toUpperCase();
  const rawName = String(col.name || col.field || '');
  const colName = rawName.toLowerCase();

  // Exclude primary keys and standard audit fields
  if (['id', 'created_by', 'updated_by', 'created_at', 'updated_at', 'date_entered', 'date_modified'].includes(colName)) {
    return false;
  }

  // 1. Force Relationship if type is RELATIONSHIP or flag is explicitly true
  if (col.isRelationship === true || type === 'RELATIONSHIP') {
    return true;
  }

  // 2. Name-based heuristic (For fields like `test_rel2` or `relation` even if backend sends VARCHAR/INT)
  if (
    colName.includes('rel') ||
    colName.endsWith('_id') ||
    colName.endsWith('_fk') ||
    colName === 'relation' ||
    /(Id|FK|Rel)$/.test(rawName)
  ) {
    return true;
  }

  return false;
};

// Target table resolver
const getTargetTable = (col) => {
  if (!col) return 'modules';

  if (col.relatedTable) return col.relatedTable;
  if (col.related_table) return col.related_table;

  // Cleanup column name to find target table
  const rawName = String(col.name || col.field || '');
  const cleaned = rawName
    .replace(/(___real|____real)/gi, '')
    .replace(/(_id|_fk|_rel|_field|\d+|Id|FK|Rel)$/gi, '');

  return cleaned || 'modules';
};

export default function CreateRecordModal({
  open,
  onClose,
  onSubmit,
  columns = [],
  tableName = ''
}) {
  const [formData, setFormData] = useState({});
  const [submitting, setSubmitting] = useState(false);

  const [pickerState, setPickerState] = useState({
    open: false,
    fieldName: null,
    targetTable: null,
    fieldLabel: ''
  });

  useEffect(() => {
    if (open) {
      const initial = {};
      columns.forEach((col) => {
        const key = col.name || col.field;
        if (key && key !== 'id') {
          initial[key] = col.defaultValue !== undefined ? col.defaultValue : '';
        }
      });
      setFormData(initial);
    }
  }, [open, columns]);

  const handleInputChange = (fieldName, value) => {
    setFormData((prev) => ({
      ...prev,
      [fieldName]: value
    }));
  };

  const handleOpenPicker = (col) => {
    const key = col.name || col.field;
    setPickerState({
      open: true,
      fieldName: key,
      targetTable: getTargetTable(col),
      fieldLabel: col.label || col.displayName || key
    });
  };

  const handleSelectRelationshipRecord = (selectedRecord) => {
    if (pickerState.fieldName && selectedRecord) {
      handleInputChange(pickerState.fieldName, selectedRecord.id);
    }
    setPickerState({ open: false, fieldName: null, targetTable: null, fieldLabel: '' });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onSubmit(formData);
      onClose();
    } catch (err) {
      console.error('Failed to create record:', err);
    } finally {
      setSubmitting(false);
    }
  };

  const renderFieldComponent = (col) => {
    const fieldKey = col.name || col.field;
    if (!fieldKey) return null;

    const isRel = checkIsRelationship(col);
    const type = String(col.type || '').toUpperCase();
    const label = col.label || col.displayName || col.header || fieldKey;

    // 1. RELATIONSHIP FIELDS (Forces Read-Only TextField with Search Icon)
    if (isRel) {
      const currentValue = formData[fieldKey];
      const displayValue =
        currentValue !== null && currentValue !== undefined && currentValue !== ''
          ? t('Record #{currentValue}', { currentValue })
          : '';

      return (
        <TextField
          key={fieldKey}
          label={label}
          value={displayValue}
          placeholder={t('Click search to select from {col}', { col: getTargetTable(col) })}
          fullWidth
          required={Boolean(col.isRequired)}
          onClick={() => handleOpenPicker(col)}
          autoComplete="off"
          InputProps={{
            readOnly: true,
            style: { cursor: 'pointer' },
            endAdornment: (
              <InputAdornment position="end">
                <IconButton
                  edge="end"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenPicker(col);
                  }}
                >
                  <SearchIcon />
                </IconButton>
              </InputAdornment>
            )
          }}
        />
      );
    }

    // 2. READ-ONLY AUTO-GENERATED FIELDS
    if (col.isReadOnly || fieldKey === 'id') {
      return (
        <TextField
          key={fieldKey}
          label={label}
          value={formData[fieldKey] || t('(Auto Generated)')}
          disabled
          fullWidth
        />
      );
    }

    // 3. DATETIME FIELDS
    if (type.includes('DATE') || type.includes('TIME')) {
      return (
        <TextField
          key={fieldKey}
          type="datetime-local"
          label={label}
          value={formData[fieldKey] ? String(formData[fieldKey]).slice(0, 16) : ''}
          onChange={(e) => handleInputChange(fieldKey, e.target.value)}
          InputLabelProps={{ shrink: true }}
          required={Boolean(col.isRequired)}
          fullWidth
        />
      );
    }

    // 4. NUMERIC FIELDS
    if (type.includes('INT') || type.includes('DECIMAL') || type.includes('FLOAT')) {
      return (
        <TextField
          key={fieldKey}
          type="number"
          label={label}
          value={formData[fieldKey] !== null && formData[fieldKey] !== undefined ? formData[fieldKey] : ''}
          onChange={(e) => handleInputChange(fieldKey, e.target.value === '' ? '' : Number(e.target.value))}
          required={Boolean(col.isRequired)}
          fullWidth
        />
      );
    }

    // 5. STANDARD TEXT FIELDS
    return (
      <TextField
        key={fieldKey}
        type="text"
        label={label}
        value={formData[fieldKey] || ''}
        onChange={(e) => handleInputChange(fieldKey, e.target.value)}
        required={Boolean(col.isRequired)}
        autoComplete="off"
        fullWidth
      />
    );
  };

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth sx={{ zIndex: 1300 }}>
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {t('New {tableName}', { tableName: tableName || t('Record') })}
          <IconButton onClick={onClose} size="small">
            <CloseIcon />
          </IconButton>
        </DialogTitle>

        <form onSubmit={handleSubmit}>
          <DialogContent dividers>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
              {columns
                .filter((col) => {
                  const key = col.name || col.field;
                  return key !== 'id';
                })
                .map((col) => renderFieldComponent(col))}
            </Box>
          </DialogContent>

          <DialogActions sx={{ px: 3, py: 2 }}>
            <Button onClick={onClose} color="inherit" disabled={submitting}>
              {t('Cancel')}
            </Button>
            <Button type="submit" variant="contained" color="primary" disabled={submitting}>
              {submitting ? <CircularProgress size={24} /> : t('Save Changes')}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* RELATIONSHIP PICKER */}
      {pickerState.open && (
        <RelationshipPickerModal
          open={pickerState.open}
          onClose={() => setPickerState((prev) => ({ ...prev, open: false }))}
          tableName={pickerState.targetTable}
          onSelectRecord={handleSelectRelationshipRecord}
        />
      )}
    </>
  );
}
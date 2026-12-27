import React, { useState, useEffect } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions,
  Button, Box, Typography, Table, TableBody, TableCell, 
  TableContainer, TableHead, TableRow, Paper, CircularProgress
} from '@mui/material';
import api from '../../api';
import { fieldLabel, moduleLabel, t } from '../../i18n';

export default function RelationshipPickerModal({ open, tableName = '', onClose, onSelectRecord, excludeIds = [] }) {
  const [records, setRecords] = useState([]);
  const [visibleColumns, setVisibleColumns] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (open && tableName) {
      setLoading(true);

      api.post(`modules/${tableName}/search`, { filters: [] })
        .then(res => {
          if (res.data && res.data.success) {
            const allCols = res.data.columns || [];
            const filteredFields = allCols.filter(c =>
              !c.isVirtual && !['id', 'created_at', 'updated_at', 'date_entered', 'date_modified'].includes(c.name.toLowerCase())
            );

            const priorityKeywords = ['name', 'title', 'label', 'email', 'subject', 'display'];
            const primaryDisplayColumns = filteredFields.filter(c =>
              priorityKeywords.some(keyword => c.name.toLowerCase().includes(keyword))
            );

            let selectedPreviewCols = primaryDisplayColumns;
            if (selectedPreviewCols.length === 0) {
              selectedPreviewCols = filteredFields.slice(0, 3);
            } else {
              selectedPreviewCols = selectedPreviewCols.slice(0, 3);
            }

            setVisibleColumns(selectedPreviewCols);
            const excluded = new Set(excludeIds.map(String));
            setRecords((res.data.rows || res.data.data || []).filter(rec => !excluded.has(String(rec.id))));
          }
        })
        .catch(err => console.error("Error fetching relation targets:", err))
        .finally(() => setLoading(false));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tableName]);

  const displayTitleName = tableName ? moduleLabel(tableName) : '';

  return (
    <Dialog 
      open={open} 
      onClose={onClose} 
      maxWidth="md" 
      fullWidth
      sx={{ zIndex: 1301 }} // Ensure dialog opens over parent modal
    >
      <DialogTitle style={{ fontWeight: 600 }}>
        {t('Link Record From: {displayTitleName}', { displayTitleName: displayTitleName || t('Target Table') })}
      </DialogTitle>
      <DialogContent dividers>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', py: 4, gap: 2 }}>
            <CircularProgress size={24} />
            <Typography color="text.secondary">{t('Loading metadata mapping tables...')}</Typography>
          </Box>
        ) : records.length === 0 ? (
          <Typography align="center" color="text.secondary" sx={{ py: 4 }}>
            {t('No records found inside table "{displayTitleName}".', { displayTitleName })}
          </Typography>
        ) : (
          <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: '8px' }}>
            <Table size="small">
              <TableHead sx={{ bgcolor: 'surface.subtle' }}>
                <TableRow>
                  <TableCell style={{ fontWeight: 'bold', width: '80px' }}>{t('ID')}</TableCell>
                  {visibleColumns.map(c => (
                    <TableCell key={c.name} style={{ fontWeight: 'bold' }}>
                      {fieldLabel(tableName, c.name).toUpperCase()}
                    </TableCell>
                  ))}
                  <TableCell align="right" style={{ fontWeight: 'bold', width: '120px' }}>{t('Action')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {records.map((rec) => (
                  <TableRow key={rec.id} hover>
                    <TableCell style={{ fontWeight: 500 }}>#{rec.id}</TableCell>
                    {visibleColumns.map(c => (
                      <TableCell key={c.name}>
                        {String(rec[c.name] !== null && rec[c.name] !== undefined ? rec[c.name] : '-')}
                      </TableCell>
                    ))}
                    <TableCell align="right">
                      <Button
                        variant="contained"
                        size="small"
                        disableElevation
                        onClick={() => onSelectRecord(rec)} 
                        sx={{ borderRadius: '6px', textTransform: 'none' }}
                      >
                        {t('Choose Link')}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </DialogContent>
      <DialogActions sx={{ p: 2, bgcolor: 'surface.subtle' }}>
        <Button onClick={onClose} color="inherit" variant="outlined" sx={{ borderRadius: '6px' }}>
          {t('Cancel')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
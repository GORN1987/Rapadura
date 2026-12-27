import React, { useState } from 'react';
import {
  Accordion, AccordionSummary, AccordionDetails, Box, Typography, 
  CircularProgress, TableContainer, Table, TableHead, TableBody, 
  TableRow, TableCell, Paper
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LinkIcon from '@mui/icons-material/Link';
import api from '../../../api';
import { fieldLabel, moduleLabel, t } from '../../../i18n';

export default function RelatedSubpanel({ childTableName, parentId, parentTableName }) {
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState([]);
  const [columns, setColumns] = useState([]);

  const handlePanelOpen = (event, expanded) => {
    if (expanded && rows.length === 0) {
      setLoading(true);
      
      const parentForeignKey = `${parentTableName.replace(/s$/, '')}_id`;

      api.post(`modules/${childTableName}/search`, {
        filters: [{ field: parentForeignKey, operator: '=', value: parentId }]
      })
        .then(res => {
          if (res.data && res.data.success) {
            setRows(res.data.rows || []);
            const previewCols = (res.data.columns || [])
              .filter(c => !['id', 'created_at', 'updated_at', 'date_entered', 'date_modified', parentForeignKey].includes(c.name.toLowerCase()))
              .slice(0, 3);
            setColumns(previewCols);
          }
        })
        .catch(err => console.error(`Error loading subpanel rows for ${childTableName}:`, err))
        .finally(() => setLoading(false));
    }
  };

  return (
    <Accordion onChange={handlePanelOpen} sx={{ mt: 2, border: (theme) => `1px solid ${theme.palette.divider}`, borderRadius: '8px', '&:before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ bgcolor: 'surface.subtle', borderRadius: '8px' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <LinkIcon sx={{ color: 'text.secondary', fontSize: '1.25rem' }} />
          <Typography sx={{ fontWeight: 600, fontSize: '0.9rem' }}>
            {t('Related {childTableName} ({count})', { childTableName: moduleLabel(childTableName), count: loading ? '...' : rows.length })}
          </Typography>
        </Box>
      </AccordionSummary>
      <AccordionDetails sx={{ p: 2, borderTop: (theme) => `1px solid ${theme.palette.divider}` }}>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
            <CircularProgress size={20} />
          </Box>
        ) : rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary" align="center">
            {t('No related records found.')}
          </Typography>
        ) : (
          <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 250, overflowY: 'auto' }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ bgcolor: 'surface.muted', fontWeight: 'bold' }}>{t('ID')}</TableCell>
                  {columns.map(col => (
                    <TableCell key={col.name} sx={{ bgcolor: 'surface.muted', fontWeight: 'bold' }}>
                      {fieldLabel(childTableName, col.name).toUpperCase()}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map(row => (
                  <TableRow key={row.id} hover>
                    <TableCell>#{row.id}</TableCell>
                    {columns.map(col => (
                      <TableCell key={col.name}>
                        {String(row[col.name] !== null && row[col.name] !== undefined ? row[col.name] : '-')}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </AccordionDetails>
    </Accordion>
  );
}
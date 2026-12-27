import React, { useState, useEffect } from 'react';
import {
  Box, Paper, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Checkbox, Typography, Button, Stack,
  CircularProgress, Alert, Switch, FormControlLabel
} from '@mui/material';
import { Save as SaveIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import api from '../../../../api';
import { t } from '../../../../i18n';

function PermissionMatrix({ record, recordId }) {
  const userId = recordId || record?.id;

  const [modules, setModules] = useState([]);
  const [permissions, setPermissions] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  // Helper to resolve the database/module key reliably across schemas
  const getModuleKey = (m) => {
    return m.tableName || m.table_name || m.module_name || m.name || m.id || '';
  };

  // Helper to resolve the display label reliably
  const getModuleLabel = (m) => {
    return m.displayName || m.display_name || m.title || m.name || getModuleKey(m);
  };

  useEffect(() => {
    if (userId) {
      fetchMatrixData();
    }
  }, [userId]);

  const fetchMatrixData = async () => {
    try {
      setLoading(true);
      setFeedback(null);

      // 1. Fetch registered dynamic modules
      const modulesRes = await api.get('modules');
      // Normalize array if nested or directly returned
      const registeredModules = Array.isArray(modulesRes.data?.modules) 
        ? modulesRes.data.modules 
        : Array.isArray(modulesRes.data) 
        ? modulesRes.data 
        : [];

      setModules(registeredModules);

      // 2. Fetch existing user permissions
      const permRes = await api.get(`users/${userId}/permissions`);
      const userPermsList = permRes.data?.permissions || [];

      // Map to lookup object keyed by module_name
      const permMap = {};
      userPermsList.forEach((p) => {
        if (p.module_name) {
          permMap[p.module_name] = {
            can_view: Boolean(p.can_view),
            can_create: Boolean(p.can_create),
            can_edit: Boolean(p.can_edit),
            can_delete: Boolean(p.can_delete)
          };
        }
      });

      // Fill in default permissions for any unconfigured modules
      registeredModules.forEach((m) => {
        const key = getModuleKey(m);
        if (key && !permMap[key]) {
          permMap[key] = { can_view: false, can_create: false, can_edit: false, can_delete: false };
        }
      });

      setPermissions(permMap);
    } catch (err) {
      console.error('Failed to load permission matrix data:', err);
      setFeedback({ severity: 'error', message: t('Failed to load permission details.') });
    } finally {
      setLoading(false);
    }
  };

  const handleCheckboxChange = (moduleName, permissionKey) => {
    setPermissions((prev) => {
      const currentModulePerms = prev[moduleName] || {
        can_view: false,
        can_create: false,
        can_edit: false,
        can_delete: false
      };

      const updatedModulePerms = {
        ...currentModulePerms,
        [permissionKey]: !currentModulePerms[permissionKey]
      };

      if (['can_create', 'can_edit', 'can_delete'].includes(permissionKey) && updatedModulePerms[permissionKey]) {
        updatedModulePerms.can_view = true;
      }

      return {
        ...prev,
        [moduleName]: updatedModulePerms
      };
    });
  };

  const handleRowToggle = (moduleName, enableAll) => {
    setPermissions((prev) => ({
      ...prev,
      [moduleName]: {
        can_view: enableAll,
        can_create: enableAll,
        can_edit: enableAll,
        can_delete: enableAll
      }
    }));
  };

  const handleSavePermissions = async () => {
    try {
      setSaving(true);
      setFeedback(null);

      const payload = Object.keys(permissions).map((moduleName) => ({
        module_name: moduleName,
        ...permissions[moduleName]
      }));

      await api.put(`users/${userId}/permissions`, { permissions: payload });
      setFeedback({ severity: 'success', message: t('Permissions saved successfully!') });
    } catch (err) {
      console.error('Failed to save permission matrix:', err);
      setFeedback({ severity: 'error', message: t('Failed to save permissions.') });
    } finally {
      setSaving(false);
    }
  };

  if (!userId) {
    return (
      <Box sx={{ p: { xs: 0, sm: 3 } }}>
        <Alert severity="warning">{t('Save the user record before configuring module permissions.')}</Alert>
      </Box>
    );
  }

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', p: 5 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box sx={{ p: 2 }}>
      {/* Header bar */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 3 }}>
        <Box>
          <Typography variant="h6" fontWeight="bold">
            {t('Access Control Matrix')}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('Grant or revoke CRUD permissions per dynamic module for this user.')}
          </Typography>
        </Box>
        <Stack direction="row" spacing={2}>
          <Button
            variant="outlined"
            size="small"
            startIcon={<RefreshIcon />}
            onClick={fetchMatrixData}
            disabled={saving}
          >
            {t('Reload')}
          </Button>
          <Button
            variant="contained"
            color="primary"
            startIcon={<SaveIcon />}
            onClick={handleSavePermissions}
            disabled={saving}
            sx={{ bgcolor: 'primary.main' }}
          >
            {saving ? t('Saving...') : t('Save Matrix')}
          </Button>
        </Stack>
      </Stack>

      {feedback && (
        <Alert severity={feedback.severity} sx={{ mb: 3 }} onClose={() => setFeedback(null)}>
          {feedback.message}
        </Alert>
      )}

      {/* Permissions Table */}
      <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: '8px' }}>
        <Table sx={{ minWidth: 650 }}>
          <TableHead sx={{ bgcolor: 'surface.subtle' }}>
            <TableRow>
              <TableCell sx={{ fontWeight: 'bold' }}>{t('Module / Table')}</TableCell>
              <TableCell align="center" sx={{ fontWeight: 'bold' }}>{t('List / View Records')}</TableCell>
              <TableCell align="center" sx={{ fontWeight: 'bold' }}>{t('Create / Add Records')}</TableCell>
              <TableCell align="center" sx={{ fontWeight: 'bold' }}>{t('Edit / Update Records')}</TableCell>
              <TableCell align="center" sx={{ fontWeight: 'bold' }}>{t('Delete Records')}</TableCell>
              <TableCell align="center" sx={{ fontWeight: 'bold' }}>{t('Full Access')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {modules.map((mod, index) => {
              const moduleKey = getModuleKey(mod) || `module_${index}`;
              const displayName = getModuleLabel(mod);

              const perm = permissions[moduleKey] || {
                can_view: false,
                can_create: false,
                can_edit: false,
                can_delete: false
              };

              const isAllSelected = perm.can_view && perm.can_create && perm.can_edit && perm.can_delete;

              return (
                <TableRow key={moduleKey} hover>
                  <TableCell sx={{ fontWeight: '500' }}>
                    <Typography variant="body2" fontWeight="600">
                      {displayName}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      <code>{moduleKey}</code>
                    </Typography>
                  </TableCell>

                  <TableCell align="center">
                    <Checkbox
                      checked={perm.can_view}
                      onChange={() => handleCheckboxChange(moduleKey, 'can_view')}
                      color="primary"
                    />
                  </TableCell>

                  <TableCell align="center">
                    <Checkbox
                      checked={perm.can_create}
                      onChange={() => handleCheckboxChange(moduleKey, 'can_create')}
                      color="primary"
                    />
                  </TableCell>

                  <TableCell align="center">
                    <Checkbox
                      checked={perm.can_edit}
                      onChange={() => handleCheckboxChange(moduleKey, 'can_edit')}
                      color="primary"
                    />
                  </TableCell>

                  <TableCell align="center">
                    <Checkbox
                      checked={perm.can_delete}
                      onChange={() => handleCheckboxChange(moduleKey, 'can_delete')}
                      color="error"
                    />
                  </TableCell>

                  <TableCell align="center">
                    <FormControlLabel
                      control={
                        <Switch
                          size="small"
                          checked={isAllSelected}
                          onChange={(e) => handleRowToggle(moduleKey, e.target.checked)}
                        />
                      }
                      label=""
                    />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}

export default PermissionMatrix;
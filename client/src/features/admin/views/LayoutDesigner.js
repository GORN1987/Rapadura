import React, { useState, useEffect } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Divider, Grid, IconButton,
  MenuItem, Select, TextField, Typography, Tabs, Tab, Stack, Paper,
  FormControlLabel, Checkbox, FormControl, InputLabel, Chip, OutlinedInput,
  ToggleButton, ToggleButtonGroup
} from '@mui/material';
import {
  Add as AddIcon,
  Delete as DeleteIcon,
  ArrowUpward as ArrowUpwardIcon,
  ArrowDownward as ArrowDownwardIcon,
  Save as SaveIcon,
  Close as CloseIcon,
  ViewColumn as ViewColumnIcon,
  DashboardCustomize as DashboardIcon,
  DesktopWindows as DesktopIcon,
  PhoneIphone as PhoneIcon,
  ContentCopy as CopyIcon,
  RestartAlt as ResetIcon
} from '@mui/icons-material';
import api from '../../../api';

import { getAvailableViewsForModule } from '../../dynamic-modules/utils/moduleViews';
import { hasMobileLayout } from '../../dynamic-modules/utils/layoutParser';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import { fieldLabel, rich, t } from '../../../i18n';

const DEFAULT_TAB_TITLE = 'General Information';

const newTab = (title, columns = []) => ({ title, isProgrammatic: false, componentName: '', columns });

// Layout tabs are nested objects; every edit works on a copy so the two views never share state
const cloneTabs = (tabs) => JSON.parse(JSON.stringify(tabs || []));

// Desktop tabs → mobile tabs: same tabs, each one's column containers stacked into one full-width column
const desktopToMobileTabs = (desktopTabs) => cloneTabs(desktopTabs).map((tab) => ({
  ...tab,
  columns: tab.isProgrammatic
    ? []
    : [{ width: '100%', fields: (tab.columns || []).flatMap((col) => col.fields || []) }]
}));

const DEVICE_LABELS = { get desktop() { return t('Desktop'); }, get mobile() { return t('Mobile'); } };

function FieldRow({ name, isFirst, isLast, onMoveUp, onMoveDown, onRemove }) {
  return (
    <Paper variant="outlined" sx={{ p: '6px 12px', mb: 1, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
      <Typography variant="body2" fontWeight="500" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{name}</Typography>
      <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
        <IconButton size="small" disabled={isFirst} onClick={onMoveUp} aria-label={t('Move {name} up', { name })}>
          <ArrowUpwardIcon fontSize="inherit" />
        </IconButton>
        <IconButton size="small" disabled={isLast} onClick={onMoveDown} aria-label={t('Move {name} down', { name })}>
          <ArrowDownwardIcon fontSize="inherit" />
        </IconButton>
        <IconButton size="small" color="error" onClick={onRemove} aria-label={t('Remove {name}', { name })}>
          <DeleteIcon fontSize="inherit" />
        </IconButton>
      </Stack>
    </Paper>
  );
}

function AddFieldSelect({ tableName, availableFields, onAdd }) {
  return (
    <Select
      displayEmpty
      size="small"
      fullWidth
      value=""
      onChange={(e) => onAdd(e.target.value)}
      sx={{ height: 36 }}
    >
      <MenuItem value="" disabled>{t('Add Field...')}</MenuItem>
      {availableFields.map(dbCol => (
        <MenuItem key={dbCol.name} value={dbCol.name}>{fieldLabel(tableName, dbCol.name)}</MenuItem>
      ))}
    </Select>
  );
}

function LayoutDesigner({ tableName, availableViews: initialAvailableViews = [], onClose }) {
  const dialogs = useDialogs();
  const [columns, setColumns] = useState([]);
  // Two views of the record form: desktop (grid columns) and mobile (one column per tab; empty = use desktop)
  const [layouts, setLayouts] = useState({ desktop: [], mobile: [] });
  const [device, setDevice] = useState('desktop');
  const [listViewColumns, setListViewColumns] = useState([]); // State for List View configuration
  const [activeModeTab, setActiveModeTab] = useState(0); // 0: Form Layout Tabs, 1: List View Config
  const [activeConfigTab, setActiveConfigTab] = useState(0);
  const [loading, setLoading] = useState(true);
  const [availableViews, setAvailableViews] = useState([]);

  const layoutTabs = layouts[device];
  const isMobileView = device === 'mobile';

  const setLayoutTabs = (tabs) => setLayouts(prev => ({ ...prev, [device]: tabs }));

  // 1. Sync available views whenever tableName changes
  useEffect(() => {
    if (tableName) {
      const views = getAvailableViewsForModule(tableName);
      setAvailableViews(views.length > 0 ? views : initialAvailableViews);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableName]);

  // 2. Fetch schema columns & existing layout config
  useEffect(() => {
    let isMounted = true;

    const loadLayoutData = async () => {
      try {
        setLoading(true);

        // Fetch DB Columns
        const columnsRes = await api.get(`modules/${tableName}`);
        const metaFields = ['id', 'created_at', 'updated_at'];
        const dbColumns = (columnsRes.data?.columns || [])
          .filter(c => !metaFields.includes(c.name.toLowerCase()));

        // Fetch existing custom layout
        const layoutRes = await api.get(`modules/${tableName}/layout-config`);
        let responseData = layoutRes.data?.layout || layoutRes.data?.data || layoutRes.data;

        while (typeof responseData === 'string') {
          try {
            responseData = JSON.parse(responseData);
          } catch (e) {
            break;
          }
        }

        if (isMounted) {
          setColumns(dbColumns);

          // Hydrate both form layouts
          const desktopTabs = Array.isArray(responseData?.tabs) && responseData.tabs.length > 0
            ? responseData.tabs
            : [newTab(DEFAULT_TAB_TITLE)];
          setLayouts({
            desktop: desktopTabs,
            mobile: hasMobileLayout(responseData) ? responseData.mobileTabs : []
          });

          // Hydrate List View Columns Config
          if (responseData && Array.isArray(responseData.listViewColumns)) {
            setListViewColumns(responseData.listViewColumns);
          } else {
            // Default to showing all db columns if none saved yet
            setListViewColumns(dbColumns.map(c => c.name));
          }
        }
      } catch (err) {
        console.error('Failed to load layout configs:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    if (tableName) {
      loadLayoutData();
    }

    return () => {
      isMounted = false;
    };
  }, [tableName]);

  const handleDeviceChange = (e, value) => {
    if (!value) return;
    setDevice(value);
    setActiveConfigTab(0);
  };

  // Mobile layout lifecycle
  const handleCreateMobileFromDesktop = () => {
    setLayouts(prev => ({ ...prev, mobile: desktopToMobileTabs(prev.desktop) }));
    setActiveConfigTab(0);
  };

  const handleCreateBlankMobile = () => {
    setLayouts(prev => ({ ...prev, mobile: [newTab(DEFAULT_TAB_TITLE, [{ width: '100%', fields: [] }])] }));
    setActiveConfigTab(0);
  };

  const handleRemoveMobileLayout = async () => {
    const confirmed = await dialogs.confirm({
      title: t('Remove the mobile layout?'),
      message: t('Phones will show the desktop layout stacked into a single column. The change applies when you save.'),
      confirmText: t('Remove'),
      tone: 'danger'
    });
    if (!confirmed) return;
    setLayouts(prev => ({ ...prev, mobile: [] }));
    setActiveConfigTab(0);
  };

  // Tab operations (Form Designer)
  const handleAddTab = () => {
    const tab = newTab(t('New Tab {count}', { count: layoutTabs.length + 1 }), isMobileView ? [{ width: '100%', fields: [] }] : []);
    setLayoutTabs([...cloneTabs(layoutTabs), tab]);
    setActiveConfigTab(layoutTabs.length);
  };

  const handleUpdateTab = (tabIdx, key, value) => {
    const updated = cloneTabs(layoutTabs);
    if (updated[tabIdx]) {
      updated[tabIdx][key] = value;
      setLayoutTabs(updated);
    }
  };

  const handleDeleteTab = (tabIdx) => {
    if (layoutTabs.length <= 1) return;
    setLayoutTabs(layoutTabs.filter((_, idx) => idx !== tabIdx));
    setActiveConfigTab(prev => Math.max(0, prev - 1));
  };

  // Applies `change` to a copy of the active tab and stores it
  const updateCurrentTab = (change) => {
    const updated = cloneTabs(layoutTabs);
    const currentTab = updated[activeConfigTab];
    if (!currentTab) return;
    currentTab.columns = currentTab.columns || [];
    change(currentTab);
    setLayoutTabs(updated);
  };

  // Grid container operations (desktop)
  const handleAddGridColumn = () => {
    updateCurrentTab((tab) => { tab.columns.push({ width: '50%', fields: [] }); });
  };

  const handleDeleteGridColumn = (colIdx) => {
    updateCurrentTab((tab) => { tab.columns = tab.columns.filter((_, idx) => idx !== colIdx); });
  };

  const handleUpdateGridWidth = (colIdx, width) => {
    updateCurrentTab((tab) => { tab.columns[colIdx].width = width; });
  };

  // Field operations (both views; the mobile view always edits column 0)
  const handleAddFieldToColumn = (colIdx, fieldName) => {
    if (!fieldName) return;
    updateCurrentTab((tab) => {
      if (!tab.columns[colIdx]) {
        if (!isMobileView) return;
        tab.columns[colIdx] = { width: '100%', fields: [] };
      }
      const targetColumn = tab.columns[colIdx];
      targetColumn.fields = targetColumn.fields || [];
      const exists = targetColumn.fields.some(f => f.toLowerCase() === fieldName.toLowerCase());
      if (!exists) targetColumn.fields.push(fieldName);
    });
  };

  const handleRemoveFieldFromColumn = (colIdx, fieldIdx) => {
    updateCurrentTab((tab) => {
      if (!tab.columns[colIdx]) return;
      tab.columns[colIdx].fields = tab.columns[colIdx].fields.filter((_, idx) => idx !== fieldIdx);
    });
  };

  const handleMoveField = (colIdx, fieldIdx, direction) => {
    updateCurrentTab((tab) => {
      if (!tab.columns[colIdx]) return;
      const fields = tab.columns[colIdx].fields;
      if (direction === 'up' && fieldIdx > 0) {
        [fields[fieldIdx], fields[fieldIdx - 1]] = [fields[fieldIdx - 1], fields[fieldIdx]];
      } else if (direction === 'down' && fieldIdx < fields.length - 1) {
        [fields[fieldIdx], fields[fieldIdx + 1]] = [fields[fieldIdx + 1], fields[fieldIdx]];
      }
    });
  };

  // List View Column Reordering
  const handleMoveListViewColumn = (idx, direction) => {
    const updated = [...listViewColumns];
    if (direction === 'up' && idx > 0) {
      [updated[idx], updated[idx - 1]] = [updated[idx - 1], updated[idx]];
    } else if (direction === 'down' && idx < updated.length - 1) {
      [updated[idx], updated[idx + 1]] = [updated[idx + 1], updated[idx]];
    }
    setListViewColumns(updated);
  };

  const handleToggleListViewColumn = (colName) => {
    setListViewColumns(prev =>
      prev.includes(colName)
        ? prev.filter(c => c !== colName)
        : [...prev, colName]
    );
  };

  // Fields already placed in the layout being edited (each view places fields independently)
  const getMappedFields = () => {
    const mapped = new Set();
    layoutTabs.forEach(tab => {
      (tab.columns || []).forEach(col => {
        (col.fields || []).forEach(f => {
          if (f) mapped.add(f.toLowerCase());
        });
      });
    });
    return mapped;
  };

  const handleSaveLayout = async () => {
    try {
      const payload = {
        tabs: layouts.desktop,
        listViewColumns: listViewColumns
      };
      // Without mobileTabs, phones fall back to the desktop layout
      if (layouts.mobile.length > 0) payload.mobileTabs = layouts.mobile;

      await api.post(`modules/${tableName}/layout-config`, payload);
      dialogs.notify(t('Layout and list view saved.'));
      if (onClose) onClose();
    } catch (err) {
      console.error('Failed to save layout arrangement:', err);
      dialogs.alert({
        title: t('Couldn\'t save the layout'),
        message: err.response?.data?.message || t('Failed to save layout setup.'),
        tone: 'error'
      });
    }
  };

  if (loading) return <Typography sx={{ p: 4 }}>{t('Loading configurations...')}</Typography>;

  const mappedFieldsSet = getMappedFields();
  const availableFields = columns.filter(col => !mappedFieldsSet.has(col.name.toLowerCase()));
  const safeActiveTab = activeConfigTab < layoutTabs.length ? activeConfigTab : 0;
  const currentTabConfig = layoutTabs[safeActiveTab];
  const mobileNotConfigured = isMobileView && layoutTabs.length === 0;

  // --- Field area of a field tab, per view ---

  const renderDesktopColumns = () => (
    <>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 2 }}>
        <Typography variant="subtitle1" fontWeight="bold">{t('Grid Column Containers')}</Typography>
        <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={handleAddGridColumn} sx={{ textTransform: 'none' }}>
          {t('Add Grid Column Container')}
        </Button>
      </Box>

      {(currentTabConfig.columns || []).length === 0 ? (
        <Box sx={{ p: { xs: 2, sm: 4 }, border: (theme) => `2px dashed ${theme.palette.divider}`, borderRadius: '8px', textAlign: 'center', color: 'text.secondary' }}>
          {t('No Grid Containers added. Click "Add Grid Column Container" to start adding columns inside this tab.')}
        </Box>
      ) : (
        <Grid container spacing={3}>
          {(currentTabConfig.columns || []).map((colContainer, colIdx) => (
            <Grid size={{ xs: 12, md: 6 }} key={colIdx}>
              <Card variant="outlined" sx={{ border: (theme) => `1px solid ${theme.palette.divider}` }}>
                <CardContent>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                    <Stack direction="row" spacing={1} alignItems="center">
                      <Typography variant="body2" color="text.secondary">{t('Width:')}</Typography>
                      <Select
                        size="small"
                        value={colContainer.width || '50%'}
                        onChange={(e) => handleUpdateGridWidth(colIdx, e.target.value)}
                        sx={{ height: 32, minWidth: 100 }}
                      >
                        <MenuItem value="25%">25%</MenuItem>
                        <MenuItem value="33%">33%</MenuItem>
                        <MenuItem value="50%">50%</MenuItem>
                        <MenuItem value="100%">100%</MenuItem>
                      </Select>
                    </Stack>
                    <IconButton color="error" size="small" onClick={() => handleDeleteGridColumn(colIdx)} aria-label={t('Delete column container')}>
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Box>

                  <Box sx={{ minHeight: 80, p: 1.5, border: (theme) => `1px dashed ${theme.palette.divider}`, borderRadius: '6px', bgcolor: 'surface.subtle', mb: 2 }}>
                    {(colContainer.fields || []).map((fName, fIdx) => (
                      <FieldRow
                        key={fName}
                        name={fieldLabel(tableName, fName)}
                        isFirst={fIdx === 0}
                        isLast={fIdx === colContainer.fields.length - 1}
                        onMoveUp={() => handleMoveField(colIdx, fIdx, 'up')}
                        onMoveDown={() => handleMoveField(colIdx, fIdx, 'down')}
                        onRemove={() => handleRemoveFieldFromColumn(colIdx, fIdx)}
                      />
                    ))}
                  </Box>

                  <AddFieldSelect tableName={tableName} availableFields={availableFields} onAdd={(name) => handleAddFieldToColumn(colIdx, name)} />
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
    </>
  );

  // Phone preview: one full-width column, fields shown top to bottom in this order
  const renderMobileFields = () => {
    const fields = currentTabConfig.columns?.[0]?.fields || [];
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center' }}>
        <Box
          sx={{
            width: '100%',
            maxWidth: 400,
            border: 2,
            borderColor: 'divider',
            borderRadius: '24px',
            p: { xs: 1.5, sm: 2 },
            bgcolor: 'background.paper'
          }}
        >
          <Typography variant="subtitle2" fontWeight="bold" sx={{ mb: 0.5 }}>
            {t('Fields on this tab')}
          </Typography>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1.5 }}>
            {t('Shown full width, top to bottom, in this order.')}
          </Typography>

          <Box sx={{ minHeight: 120, p: 1.5, border: (theme) => `1px dashed ${theme.palette.divider}`, borderRadius: '12px', bgcolor: 'surface.subtle', mb: 2 }}>
            {fields.length === 0 && (
              <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 3 }}>
                {t('No fields yet. Add the first one below.')}
              </Typography>
            )}
            {fields.map((fName, fIdx) => (
              <FieldRow
                key={fName}
                name={fieldLabel(tableName, fName)}
                isFirst={fIdx === 0}
                isLast={fIdx === fields.length - 1}
                onMoveUp={() => handleMoveField(0, fIdx, 'up')}
                onMoveDown={() => handleMoveField(0, fIdx, 'down')}
                onRemove={() => handleRemoveFieldFromColumn(0, fIdx)}
              />
            ))}
          </Box>

          <AddFieldSelect tableName={tableName} availableFields={availableFields} onAdd={(name) => handleAddFieldToColumn(0, name)} />
        </Box>
      </Box>
    );
  };

  return (
    <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 3, md: 4 }, borderRadius: '12px', bgcolor: 'surface.subtle' }}>

      {/* Top Header */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap', mb: 3 }}>
        <Typography variant="h6" fontWeight="bold">{t('Module Layout Designer')}</Typography>
        <Stack direction="row" spacing={1.5} sx={{ ml: 'auto' }}>
          <Button variant="outlined" color="inherit" startIcon={<CloseIcon />} onClick={onClose} sx={{ textTransform: 'none' }}>
            {t('Cancel')}
          </Button>
          <Button variant="contained" color="primary" startIcon={<SaveIcon />} onClick={handleSaveLayout} sx={{ textTransform: 'none', bgcolor: 'primary.main' }}>
            {t('Save Configuration')}
          </Button>
        </Stack>
      </Box>

      {/* Primary Designer Mode Switcher */}
      <Box sx={{ borderBottom: 2, borderColor: 'divider', mb: 3 }}>
        <Tabs value={activeModeTab} onChange={(e, val) => setActiveModeTab(val)}>
          <Tab icon={<DashboardIcon />} iconPosition="start" label={t('Form Layout & Tabs')} sx={{ textTransform: 'none', fontWeight: 'bold' }} />
          <Tab icon={<ViewColumnIcon />} iconPosition="start" label={t('List View Table Columns')} sx={{ textTransform: 'none', fontWeight: 'bold' }} />
        </Tabs>
      </Box>

      {/* MODE 1: FORM LAYOUT TABS DESIGNER */}
      {activeModeTab === 0 && (
        <Box>
          {/* Device view switcher: each view has its own tabs and field arrangement */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap', mb: 2 }}>
            <ToggleButtonGroup
              value={device}
              exclusive
              size="small"
              onChange={handleDeviceChange}
              aria-label={t('Layout view')}
            >
              <ToggleButton value="desktop" sx={{ textTransform: 'none', gap: 1, px: 2 }}>
                <DesktopIcon fontSize="small" /> {DEVICE_LABELS.desktop}
              </ToggleButton>
              <ToggleButton value="mobile" sx={{ textTransform: 'none', gap: 1, px: 2 }}>
                <PhoneIcon fontSize="small" /> {DEVICE_LABELS.mobile}
                {layouts.mobile.length === 0 && (
                  <Chip label={t('Not set')} size="small" variant="outlined" sx={{ height: 20, fontSize: '0.7rem' }} />
                )}
              </ToggleButton>
            </ToggleButtonGroup>
            <Typography variant="body2" color="text.secondary" sx={{ flex: '1 1 240px' }}>
              {isMobileView
                ? t('Used on phones (screens narrower than 600px).')
                : t('Used on tablets and computers. On phones without a mobile layout, these columns stack into one.')}
            </Typography>
          </Box>

          {mobileNotConfigured ? (
            <Box sx={{ p: { xs: 2.5, sm: 4 }, border: (theme) => `2px dashed ${theme.palette.divider}`, borderRadius: '8px', textAlign: 'center' }}>
              <PhoneIcon sx={{ fontSize: 40, color: 'text.secondary', mb: 1 }} />
              <Typography variant="subtitle1" fontWeight="600" gutterBottom>
                {t('No mobile layout yet')}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 3, maxWidth: 520, mx: 'auto' }}>
                {t('Phones currently show the desktop layout with its columns stacked into one. Create a mobile layout to choose which fields phones show first, and in which order.')}
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="center">
                <Button variant="contained" startIcon={<CopyIcon />} onClick={handleCreateMobileFromDesktop} sx={{ textTransform: 'none' }}>
                  {t('Start from desktop layout')}
                </Button>
                <Button variant="outlined" startIcon={<AddIcon />} onClick={handleCreateBlankMobile} sx={{ textTransform: 'none' }}>
                  {t('Start blank')}
                </Button>
              </Stack>
            </Box>
          ) : (
            <>
              {isMobileView && (
                <Alert
                  severity="info"
                  sx={{ mb: 2, alignItems: 'center' }}
                  action={(
                    <Button color="inherit" size="small" startIcon={<ResetIcon />} onClick={handleRemoveMobileLayout} sx={{ textTransform: 'none', whiteSpace: 'nowrap' }}>
                      {t('Remove')}
                    </Button>
                  )}
                >
                  {t('Fields left out of the mobile layout are still added at the end of its first tab, so no data is hidden on phones.')}
                </Alert>
              )}

              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 2 }}>
                <Tabs value={safeActiveTab} onChange={(e, val) => setActiveConfigTab(val)} sx={{ minWidth: 0, flex: 1 }}>
                  {layoutTabs.map((tab, idx) => (
                    <Tab key={idx} label={tab.title ? t(tab.title) : t('Tab {idx}', { idx: idx + 1 })} sx={{ textTransform: 'none', fontWeight: 'bold' }} />
                  ))}
                </Tabs>
                <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={handleAddTab} sx={{ textTransform: 'none', whiteSpace: 'nowrap', flexShrink: 0 }}>
                  {t('Add New Tab')}
                </Button>
              </Box>

              {currentTabConfig && (
                <Box sx={{ p: { xs: 0, sm: 1 } }}>
                  <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1.5, md: 3 }} alignItems={{ xs: 'stretch', md: 'center' }} sx={{ mb: 4 }}>
                    <TextField
                      label={t('Tab Title Label')}
                      variant="outlined"
                      size="small"
                      value={currentTabConfig.title || ''}
                      onChange={(e) => handleUpdateTab(safeActiveTab, 'title', e.target.value)}
                      sx={{ minWidth: { md: 260 } }}
                    />

                    <FormControlLabel
                      control={
                        <Checkbox
                          checked={Boolean(currentTabConfig.isProgrammatic)}
                          onChange={(e) => handleUpdateTab(safeActiveTab, 'isProgrammatic', e.target.checked)}
                        />
                      }
                      label={t('Programmatically Created Tab')}
                    />

                    {currentTabConfig.isProgrammatic && (
                      <FormControl size="small" sx={{ minWidth: { md: 240 } }}>
                        <InputLabel id="select-view-component-label">{t('View Component')}</InputLabel>
                        <Select
                          labelId="select-view-component-label"
                          value={currentTabConfig.componentName || ''}
                          label={t('View Component')}
                          onChange={(e) => handleUpdateTab(safeActiveTab, 'componentName', e.target.value)}
                        >
                          {availableViews.length > 0 ? (
                            availableViews.map((viewName) => (
                              <MenuItem key={viewName} value={viewName}>
                                {viewName}
                              </MenuItem>
                            ))
                          ) : (
                            <MenuItem value="" disabled>{t('No views found in module views folder')}</MenuItem>
                          )}
                        </Select>
                      </FormControl>
                    )}

                    <Button
                      variant="outlined"
                      color="error"
                      size="small"
                      startIcon={<DeleteIcon />}
                      onClick={() => handleDeleteTab(safeActiveTab)}
                      disabled={layoutTabs.length <= 1}
                      sx={{ textTransform: 'none', ml: { md: 'auto !important' }, alignSelf: { xs: 'flex-start', md: 'center' } }}
                    >
                      {t('Delete Tab')}
                    </Button>
                  </Stack>

                  <Divider sx={{ mb: 4 }} />

                  {currentTabConfig.isProgrammatic ? (
                    <Box sx={{ p: { xs: 2, sm: 4 }, bgcolor: 'accent.softer', border: (theme) => `1px dashed ${theme.palette.primary.main}`, borderRadius: '8px', textAlign: 'center' }}>
                      <Typography variant="subtitle1" fontWeight="600" color="primary.dark" gutterBottom>
                        {t('Programmatic Custom View Active')}
                      </Typography>
                      <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                        {rich('This tab will dynamically render component {component} from {folder}.', {
                          component: <b>{currentTabConfig.componentName || t('[None selected]')}</b>,
                          folder: <code>{`src/features/modules/${tableName}/views`}</code>
                        })}
                      </Typography>
                    </Box>
                  ) : (
                    isMobileView ? renderMobileFields() : renderDesktopColumns()
                  )}
                </Box>
              )}
            </>
          )}
        </Box>
      )}

      {/* MODE 2: LIST VIEW COLUMNS CONFIGURATION */}
      {activeModeTab === 1 && (
        <Box sx={{ p: { xs: 0, sm: 1 } }}>
          <Typography variant="subtitle1" fontWeight="bold" gutterBottom>
            {t('Select & Order Table Columns for List View')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {t('Choose which database columns will be visible in the module grid table and arrange their display order. On phones, the first columns are shown on each record card.')}
          </Typography>

          <Grid container spacing={4}>
            {/* Column Selector */}
            <Grid size={{ xs: 12, md: 6 }}>
              <Typography variant="subtitle2" fontWeight="600" sx={{ mb: 1 }}>
                {t('Visible Columns')}
              </Typography>
              <FormControl fullWidth size="small">
                <InputLabel id="list-view-columns-label">{t('Select Columns')}</InputLabel>
                <Select
                  labelId="list-view-columns-label"
                  multiple
                  value={listViewColumns}
                  onChange={(e) => setListViewColumns(typeof e.target.value === 'string' ? e.target.value.split(',') : e.target.value)}
                  input={<OutlinedInput label={t('Select Columns')} />}
                  renderValue={(selected) => (
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                      {selected.map((val) => (
                        <Chip key={val} label={fieldLabel(tableName, val)} size="small" />
                      ))}
                    </Box>
                  )}
                >
                  {columns.map((col) => (
                    <MenuItem key={col.name} value={col.name}>
                      <Checkbox checked={listViewColumns.includes(col.name)} />
                      {fieldLabel(tableName, col.name)}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>

            {/* Column Reordering List */}
            <Grid size={{ xs: 12, md: 6 }}>
              <Typography variant="subtitle2" fontWeight="600" sx={{ mb: 1 }}>
                {t('Display Order ({count} selected)', { count: listViewColumns.length })}
              </Typography>
              {listViewColumns.length === 0 ? (
                <Paper variant="outlined" sx={{ p: 3, textAlign: 'center', color: 'text.secondary', bgcolor: 'surface.subtle' }}>
                  {t('No columns selected for list view.')}
                </Paper>
              ) : (
                <Stack spacing={1}>
                  {listViewColumns.map((colName, idx) => (
                    <Paper
                      key={colName}
                      variant="outlined"
                      sx={{ p: '8px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}
                    >
                      <Typography variant="body2" fontWeight="500" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                        {idx + 1}. {fieldLabel(tableName, colName)}
                      </Typography>
                      <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
                        <IconButton size="small" disabled={idx === 0} onClick={() => handleMoveListViewColumn(idx, 'up')}>
                          <ArrowUpwardIcon fontSize="inherit" />
                        </IconButton>
                        <IconButton size="small" disabled={idx === listViewColumns.length - 1} onClick={() => handleMoveListViewColumn(idx, 'down')}>
                          <ArrowDownwardIcon fontSize="inherit" />
                        </IconButton>
                        <IconButton size="small" color="error" onClick={() => handleToggleListViewColumn(colName)}>
                          <DeleteIcon fontSize="inherit" />
                        </IconButton>
                      </Stack>
                    </Paper>
                  ))}
                </Stack>
              )}
            </Grid>
          </Grid>
        </Box>
      )}

    </Paper>
  );
}

export default LayoutDesigner;

import React, { useEffect, useState } from 'react';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
    FormControlLabel, Paper, Switch, Typography
} from '@mui/material';
import { fetchModuleLogic, saveModuleLogic } from '../api/moduleLogicApi';
import ConfigFieldInput from '../../../components/ui/forms/ConfigFieldInput';
import { t } from '../../../i18n';

// One logic: enable switch, settings form and its own Save
function LogicSection({ tableName, logic }) {
    const [enabled, setEnabled] = useState(logic.enabled);
    const [config, setConfig] = useState(logic.config || {});
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState(null);

    const handleSave = async () => {
        setSaving(true);
        setStatus(null);
        try {
            await saveModuleLogic(tableName, logic.key, { enabled, config });
            setStatus({ severity: 'success', text: t('Saved.') });
        } catch (err) {
            setStatus({ severity: 'error', text: err.response?.data?.message || t('Failed to save.') });
        } finally {
            setSaving(false);
        }
    };

    return (
        <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 2, mb: 2 }}>
                <Box>
                    <Typography variant="subtitle1" fontWeight="700">{logic.name}</Typography>
                    <Typography variant="body2" color="text.secondary">{logic.description}</Typography>
                </Box>
                <FormControlLabel
                    control={<Switch checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />}
                    label={enabled ? t('Enabled') : t('Disabled')}
                    sx={{ flexShrink: 0, mr: 0 }}
                />
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, opacity: enabled ? 1 : 0.6 }}>
                {logic.settings.map((setting) => (
                    <ConfigFieldInput
                        key={setting.key}
                        field={setting}
                        value={config[setting.key]}
                        onChange={(value) => setConfig((prev) => ({ ...prev, [setting.key]: value }))}
                    />
                ))}
            </Box>

            {status && <Alert severity={status.severity} sx={{ mt: 2 }}>{status.text}</Alert>}

            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
                <Button variant="contained" onClick={handleSave} disabled={saving} startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}>
                    {t('Save')}
                </Button>
            </Box>
        </Paper>
    );
}

/**
 * Admin panel of a module's custom logic (server/moduleLogic/<module>): enable each logic and
 * edit its settings.
 */
export default function ModuleLogicDialog({ open, tableName, title, onClose }) {
    const [logic, setLogic] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!open) return undefined;
        let active = true;
        setLogic([]);
        setLoading(true);
        setError('');
        fetchModuleLogic(tableName)
            .then((items) => { if (active) setLogic(items); })
            .catch((err) => { if (active) setError(err.response?.data?.message || t('Failed to load the module logic.')); })
            .finally(() => { if (active) setLoading(false); });
        return () => { active = false; };
    }, [open, tableName]);

    return (
        <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
            <DialogTitle>{title || t('Module Logic')}</DialogTitle>
            <DialogContent dividers>
                {loading && !logic.length ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}><CircularProgress /></Box>
                ) : logic.length === 0 ? (
                    <Typography color="text.secondary">{t('This module has no custom logic.')}</Typography>
                ) : (
                    logic.map((item) => (
                        <LogicSection key={item.key} tableName={tableName} logic={item} />
                    ))
                )}
                {error && <Alert severity="error">{error}</Alert>}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose}>{t('Close')}</Button>
            </DialogActions>
        </Dialog>
    );
}

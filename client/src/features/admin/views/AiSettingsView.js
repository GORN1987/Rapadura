// src/features/admin/views/AiSettingsView.js
import React, { useEffect, useState } from 'react';
import {
    Alert, Autocomplete, Box, Button, ButtonBase, CircularProgress, Divider, FormControlLabel, Paper, Stack, Switch,
    TextField, Tooltip, Typography
} from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import WifiTetheringIcon from '@mui/icons-material/WifiTethering';
import UploadIcon from '@mui/icons-material/Upload';
import AssistantAvatar, { AVATAR_PRESETS } from '../../assistant/components/AssistantAvatar';
import { uploadAssistantAvatar } from '../../assistant/api/assistantApi';
import { fetchAiSettings, saveAiSettings, testOllama } from '../../emails/api/emailAiSearchApi';
import { t } from '../../../i18n';

const errorMessage = (err, fallback) => err.response?.data?.message || fallback;

const formatSize = (bytes) => (bytes ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : '');

const toForm = (settings) => ({
    ollamaUrl: settings.ollamaUrl,
    model: settings.model,
    visionModel: settings.visionModel || '',
    maxChars: settings.maxChars,
    agentEnabled: settings.agentEnabled !== false,
    agentName: settings.agentName || 'Assistant',
    agentAvatar: settings.agentAvatar || 'preset:robot',
    agentModel: settings.agentModel || ''
});

const canReadPictures = (m) => (m?.capabilities || []).includes('vision');
const canCallTools = (m) => (m?.capabilities || []).includes('tools');

// A model of the list, with its size and family, in the model pickers
const renderModelOption = (models) => (props, name) => {
    const m = models.find((candidate) => candidate.name === name);
    const { key, ...rest } = props;
    return (
        <li key={key} {...rest}>
            <Box>
                <Typography variant="body2" fontWeight={600}>{name}</Typography>
                <Typography variant="caption" color="text.secondary">
                    {[m?.parameterSize, m?.family, formatSize(m?.sizeBytes), canReadPictures(m) && t('reads images'), canCallTools(m) && t('calls tools')].filter(Boolean).join(' · ')}
                </Typography>
            </Box>
        </li>
    );
};

// Admin page of the Ollama server and the models the email and document AI searches use
export default function AiSettingsView() {
    const [form, setForm] = useState({
        ollamaUrl: '', model: '', visionModel: '', maxChars: 4000,
        agentEnabled: true, agentName: 'Assistant', agentAvatar: 'preset:robot', agentModel: ''
    });
    const [models, setModels] = useState([]);
    const [loaded, setLoaded] = useState(false);
    const [busy, setBusy] = useState(null); // 'test' | 'save'
    const [status, setStatus] = useState(null); // { severity, text }

    const loadModels = async (url, { quiet = false } = {}) => {
        setBusy('test');
        try {
            const result = await testOllama(url);
            setModels(result.models);
            if (!quiet) {
                setStatus({
                    severity: 'success',
                    text: t('Connected to Ollama {version}. {count} model(s) installed.', { version: result.version, count: result.models.length })
                });
            }
        } catch (err) {
            setModels([]);
            if (!quiet) setStatus({ severity: 'error', text: errorMessage(err, t('Could not reach Ollama.')) });
        } finally {
            setBusy(null);
        }
    };

    useEffect(() => {
        (async () => {
            try {
                const settings = await fetchAiSettings();
                setForm(toForm(settings));
                if (settings.ollamaUrl) loadModels(settings.ollamaUrl, { quiet: true });
            } catch (err) {
                setStatus({ severity: 'error', text: errorMessage(err, t('Failed to load the AI settings.')) });
            } finally {
                setLoaded(true);
            }
        })();
    }, []);

    const save = async () => {
        setBusy('save');
        try {
            const settings = await saveAiSettings({ ...form, maxChars: Number(form.maxChars) });
            setForm(toForm(settings));
            setStatus({ severity: 'success', text: t('AI settings saved.') });
        } catch (err) {
            setStatus({ severity: 'error', text: errorMessage(err, t('Failed to save the AI settings.')) });
        } finally {
            setBusy(null);
        }
    };

    if (!loaded) {
        return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>;
    }

    const selectedModel = models.find((m) => m.name === form.model);
    const modelMissing = form.model && models.length > 0 && !selectedModel;
    const agentCandidate = models.find((m) => m.name === (form.agentModel || form.model));
    const agentModelMissing = form.agentModel && models.length > 0 && !agentCandidate;
    let agentModelHelp = t('Needs a model that can call tools (e.g. qwen3, llama3.1, gemma4). Empty uses the model above.');
    if (agentModelMissing) agentModelHelp = t('This model is not installed on the Ollama server.');
    else if (agentCandidate && agentCandidate.capabilities?.length && !canCallTools(agentCandidate)) {
        agentModelHelp = t('{name} can\'t call tools, so the assistant can\'t act in the app. Pick a model that can.', { name: agentCandidate.name });
    }

    const uploadAvatar = async (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        setBusy('avatar');
        try {
            const path = await uploadAssistantAvatar(file);
            setForm((f) => ({ ...f, agentAvatar: path }));
        } catch (err) {
            setStatus({ severity: 'error', text: errorMessage(err, t('Failed to upload the image.')) });
        } finally {
            setBusy(null);
        }
    };

    const visionCandidate = models.find((m) => m.name === (form.visionModel || form.model));
    const visionMissing = form.visionModel && models.length > 0 && !visionCandidate;
    let visionHelp = t('Reads images and scanned PDFs in the document AI search (e.g. llava, gemma3, qwen2.5vl). Empty uses the model above.');
    if (visionMissing) visionHelp = t('This model is not installed on the Ollama server.');
    else if (visionCandidate && visionCandidate.capabilities?.length && !canReadPictures(visionCandidate)) {
        visionHelp = t('{name} can\'t read images: images and scanned PDFs without text will be skipped. Pick a vision model.', { name: visionCandidate.name });
    }

    return (
        <Box sx={{ maxWidth: 720 }}>
            <Typography variant="h4" fontWeight={700} gutterBottom>{t('AI Search Settings')}</Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
                {t('The email and document AI searches send each email or document to an Ollama model, which flags the ones pertinent to what the user is looking for. Enter the address of the Ollama server and pick the models to use.')}
            </Typography>

            {status && <Alert severity={status.severity} onClose={() => setStatus(null)} sx={{ mb: 2 }}>{status.text}</Alert>}

            <Paper variant="outlined" sx={{ p: 3, borderRadius: 2 }}>
                <Stack spacing={3}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'flex-start' }}>
                        <TextField
                            label={t('Ollama URL')}
                            value={form.ollamaUrl}
                            onChange={(e) => setForm((f) => ({ ...f, ollamaUrl: e.target.value }))}
                            placeholder="http://localhost:11434"
                            helperText={t('Address the server reaches Ollama at.')}
                            fullWidth
                        />
                        <Button
                            variant="outlined"
                            startIcon={busy === 'test' ? <CircularProgress size={16} /> : <WifiTetheringIcon />}
                            onClick={() => loadModels(form.ollamaUrl)}
                            disabled={!form.ollamaUrl || Boolean(busy)}
                            sx={{ textTransform: 'none', whiteSpace: 'nowrap', minWidth: 170, height: 56 }}
                        >
                            {t('Test & load models')}
                        </Button>
                    </Stack>

                    <Autocomplete
                        freeSolo
                        options={models.map((m) => m.name)}
                        value={form.model}
                        onInputChange={(e, value) => setForm((f) => ({ ...f, model: value }))}
                        renderOption={renderModelOption(models)}
                        renderInput={(params) => (
                            <TextField
                                {...params}
                                label={t('Model')}
                                helperText={modelMissing
                                    ? t('This model is not installed on the Ollama server.')
                                    : t('A general chat model works best (e.g. llama3.1:8b). Load the list with "Test & load models".')}
                                error={Boolean(modelMissing)}
                            />
                        )}
                    />

                    <Autocomplete
                        freeSolo
                        options={models.filter(canReadPictures).map((m) => m.name)}
                        value={form.visionModel}
                        onInputChange={(e, value) => setForm((f) => ({ ...f, visionModel: value }))}
                        renderOption={renderModelOption(models)}
                        renderInput={(params) => (
                            <TextField
                                {...params}
                                label={t('Vision model (optional)')}
                                placeholder={form.model || t('Same as the model')}
                                helperText={visionHelp}
                                error={Boolean(visionMissing)}
                            />
                        )}
                    />

                    <TextField
                        label={t('Characters of each email or document sent to the model')}
                        type="number"
                        value={form.maxChars}
                        onChange={(e) => setForm((f) => ({ ...f, maxChars: e.target.value }))}
                        inputProps={{ min: 500, max: 50000, step: 500 }}
                        helperText={t('Longer texts are cut. Fewer characters make the search faster; more give the model more context.')}
                    />

                    <Divider />

                    <Box>
                        <Typography variant="h6" fontWeight={700}>{t('Assistant')}</Typography>
                        <Typography variant="body2" color="text.secondary">
                            {t('The chat agent at the bottom right of every page. It does what each user asks with that user\'s permissions, through the app\'s MCP tools, and asks before changing anything.')}
                        </Typography>
                    </Box>

                    <FormControlLabel
                        control={<Switch checked={form.agentEnabled} onChange={(e) => setForm((f) => ({ ...f, agentEnabled: e.target.checked }))} />}
                        label={t('Show the assistant to users')}
                    />

                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
                        <AssistantAvatar value={form.agentAvatar} name={form.agentName} size={64} />
                        <TextField
                            label={t('Name')}
                            value={form.agentName}
                            onChange={(e) => setForm((f) => ({ ...f, agentName: e.target.value }))}
                            inputProps={{ maxLength: 100 }}
                            fullWidth
                        />
                    </Stack>

                    <Box>
                        <Typography variant="body2" fontWeight={600} sx={{ mb: 1 }}>{t('Avatar')}</Typography>
                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="center">
                            {AVATAR_PRESETS.map((preset) => {
                                const value = `preset:${preset.key}`;
                                const selected = form.agentAvatar === value;
                                return (
                                    <Tooltip key={preset.key} title={preset.label}>
                                        <ButtonBase
                                            onClick={() => setForm((f) => ({ ...f, agentAvatar: value }))}
                                            aria-label={preset.label}
                                            aria-pressed={selected}
                                            sx={{ borderRadius: '50%', p: '3px', border: 2, borderColor: selected ? 'primary.main' : 'transparent' }}
                                        >
                                            <AssistantAvatar value={value} size={44} />
                                        </ButtonBase>
                                    </Tooltip>
                                );
                            })}
                            {form.agentAvatar.startsWith('/upload/') && (
                                <Box sx={{ borderRadius: '50%', p: '3px', border: 2, borderColor: 'primary.main' }}>
                                    <AssistantAvatar value={form.agentAvatar} size={44} />
                                </Box>
                            )}
                            <Button
                                component="label"
                                variant="outlined"
                                size="small"
                                startIcon={busy === 'avatar' ? <CircularProgress size={14} /> : <UploadIcon />}
                                disabled={Boolean(busy)}
                                sx={{ textTransform: 'none', ml: 1 }}
                            >
                                {t('Upload image')}
                                <input hidden type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={uploadAvatar} />
                            </Button>
                        </Stack>
                    </Box>

                    <Autocomplete
                        freeSolo
                        options={models.filter(canCallTools).map((m) => m.name)}
                        value={form.agentModel}
                        onInputChange={(e, value) => setForm((f) => ({ ...f, agentModel: value }))}
                        renderOption={renderModelOption(models)}
                        renderInput={(params) => (
                            <TextField
                                {...params}
                                label={t('Assistant model (optional)')}
                                placeholder={form.model || t('Same as the model')}
                                helperText={agentModelHelp}
                                error={Boolean(agentModelMissing)}
                            />
                        )}
                    />

                    <Box>
                        <Button
                            variant="contained"
                            startIcon={busy === 'save' ? <CircularProgress size={16} color="inherit" /> : <SaveIcon />}
                            onClick={save}
                            disabled={!form.ollamaUrl || !form.model || Boolean(busy)}
                            sx={{ textTransform: 'none' }}
                        >
                            {t('Save settings')}
                        </Button>
                    </Box>
                </Stack>
            </Paper>
        </Box>
    );
}

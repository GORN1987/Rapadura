// src/features/admin/views/AiSettingsView.js
import React, { useEffect, useState } from 'react';
import {
    Alert, Autocomplete, Box, Button, CircularProgress, Paper, Stack, TextField, Typography
} from '@mui/material';
import SaveIcon from '@mui/icons-material/Save';
import WifiTetheringIcon from '@mui/icons-material/WifiTethering';
import { fetchAiSettings, saveAiSettings, testOllama } from '../../emails/api/emailAiSearchApi';

const errorMessage = (err, fallback) => err.response?.data?.message || fallback;

const formatSize = (bytes) => (bytes ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : '');

const toForm = (settings) => ({
    ollamaUrl: settings.ollamaUrl,
    model: settings.model,
    visionModel: settings.visionModel || '',
    maxChars: settings.maxChars
});

const canReadPictures = (m) => (m?.capabilities || []).includes('vision');

// A model of the list, with its size and family, in the model pickers
const renderModelOption = (models) => (props, name) => {
    const m = models.find((candidate) => candidate.name === name);
    const { key, ...rest } = props;
    return (
        <li key={key} {...rest}>
            <Box>
                <Typography variant="body2" fontWeight={600}>{name}</Typography>
                <Typography variant="caption" color="text.secondary">
                    {[m?.parameterSize, m?.family, formatSize(m?.sizeBytes), canReadPictures(m) && 'reads images'].filter(Boolean).join(' · ')}
                </Typography>
            </Box>
        </li>
    );
};

// Admin page of the Ollama server and the models the email and document AI searches use
export default function AiSettingsView() {
    const [form, setForm] = useState({ ollamaUrl: '', model: '', visionModel: '', maxChars: 4000 });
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
                    text: `Connected to Ollama ${result.version}. ${result.models.length} model(s) installed.`
                });
            }
        } catch (err) {
            setModels([]);
            if (!quiet) setStatus({ severity: 'error', text: errorMessage(err, 'Could not reach Ollama.') });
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
                setStatus({ severity: 'error', text: errorMessage(err, 'Failed to load the AI settings.') });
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
            setStatus({ severity: 'success', text: 'AI settings saved.' });
        } catch (err) {
            setStatus({ severity: 'error', text: errorMessage(err, 'Failed to save the AI settings.') });
        } finally {
            setBusy(null);
        }
    };

    if (!loaded) {
        return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>;
    }

    const selectedModel = models.find((m) => m.name === form.model);
    const modelMissing = form.model && models.length > 0 && !selectedModel;
    const visionCandidate = models.find((m) => m.name === (form.visionModel || form.model));
    const visionMissing = form.visionModel && models.length > 0 && !visionCandidate;
    let visionHelp = 'Reads images and scanned PDFs in the document AI search (e.g. llava, gemma3, qwen2.5vl). Empty uses the model above.';
    if (visionMissing) visionHelp = 'This model is not installed on the Ollama server.';
    else if (visionCandidate && visionCandidate.capabilities?.length && !canReadPictures(visionCandidate)) {
        visionHelp = `${visionCandidate.name} can't read images: images and scanned PDFs without text will be skipped. Pick a vision model.`;
    }

    return (
        <Box sx={{ maxWidth: 720 }}>
            <Typography variant="h4" fontWeight={700} gutterBottom>AI Search Settings</Typography>
            <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
                The email and document AI searches send each email or document to an Ollama model, which flags the ones
                pertinent to what the user is looking for. Enter the address of the Ollama server and pick the models to use.
            </Typography>

            {status && <Alert severity={status.severity} onClose={() => setStatus(null)} sx={{ mb: 2 }}>{status.text}</Alert>}

            <Paper variant="outlined" sx={{ p: 3, borderRadius: 2 }}>
                <Stack spacing={3}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'flex-start' }}>
                        <TextField
                            label="Ollama URL"
                            value={form.ollamaUrl}
                            onChange={(e) => setForm((f) => ({ ...f, ollamaUrl: e.target.value }))}
                            placeholder="http://localhost:11434"
                            helperText="Address the server reaches Ollama at."
                            fullWidth
                        />
                        <Button
                            variant="outlined"
                            startIcon={busy === 'test' ? <CircularProgress size={16} /> : <WifiTetheringIcon />}
                            onClick={() => loadModels(form.ollamaUrl)}
                            disabled={!form.ollamaUrl || Boolean(busy)}
                            sx={{ textTransform: 'none', whiteSpace: 'nowrap', minWidth: 170, height: 56 }}
                        >
                            Test & load models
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
                                label="Model"
                                helperText={modelMissing
                                    ? 'This model is not installed on the Ollama server.'
                                    : 'A general chat model works best (e.g. llama3.1:8b). Load the list with "Test & load models".'}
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
                                label="Vision model (optional)"
                                placeholder={form.model || 'Same as the model'}
                                helperText={visionHelp}
                                error={Boolean(visionMissing)}
                            />
                        )}
                    />

                    <TextField
                        label="Characters of each email or document sent to the model"
                        type="number"
                        value={form.maxChars}
                        onChange={(e) => setForm((f) => ({ ...f, maxChars: e.target.value }))}
                        inputProps={{ min: 500, max: 50000, step: 500 }}
                        helperText="Longer texts are cut. Fewer characters make the search faster; more give the model more context."
                    />

                    <Box>
                        <Button
                            variant="contained"
                            startIcon={busy === 'save' ? <CircularProgress size={16} color="inherit" /> : <SaveIcon />}
                            onClick={save}
                            disabled={!form.ollamaUrl || !form.model || Boolean(busy)}
                            sx={{ textTransform: 'none' }}
                        >
                            Save settings
                        </Button>
                    </Box>
                </Stack>
            </Paper>
        </Box>
    );
}

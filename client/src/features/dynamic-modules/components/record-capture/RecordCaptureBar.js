import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, Paper, Typography, useMediaQuery } from '@mui/material';
import DocumentScannerIcon from '@mui/icons-material/DocumentScanner';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import CameraDialog, { canUseCamera } from './CameraDialog';
import CaptureReviewDrawer from './CaptureReviewDrawer';
import { captureDocument, fetchCaptureStatus } from '../../api/moduleCaptureApi';
import { CAPTURE_ACCEPT, prepareCaptureFile } from '../../utils/captureFile';
import { useDialogs } from '../../../../components/ui/dialogs/DialogProvider';
import { t } from '../../../../i18n';

/**
 * Offers to fill the record form from a PDF or picture, in the modules that have it on. The file is
 * read by the AI and its values are reviewed in a drawer; `onFill` gets the chosen ones as
 * [{ col, value }]. `fields` are the form's fields and `formData` their current values.
 */
export default function RecordCaptureBar({ tableName, fields, formData, isExisting, onFill }) {
    const dialogs = useDialogs();
    const isTouchDevice = useMediaQuery('(pointer: coarse)');
    const fileInputRef = useRef(null);
    const cameraInputRef = useRef(null);
    const requestRef = useRef(null);
    const [status, setStatus] = useState(null);
    const [cameraOpen, setCameraOpen] = useState(false);
    // The document being read or reviewed: { file, result, error } (result and error are null while reading)
    const [session, setSession] = useState(null);

    useEffect(() => {
        let active = true;
        setStatus(null);
        fetchCaptureStatus(tableName)
            .then((data) => { if (active) setStatus(data); })
            .catch((err) => console.error('Failed to load the capture settings:', err));
        return () => { active = false; };
    }, [tableName]);

    useEffect(() => () => requestRef.current?.abort(), []);

    if (!status?.enabled) return null;

    const read = async (file) => {
        requestRef.current?.abort();
        const controller = new AbortController();
        requestRef.current = controller;
        setSession({ file, result: null, error: null });
        try {
            const result = await captureDocument(tableName, file, controller.signal);
            if (!controller.signal.aborted) setSession({ file, result, error: null });
        } catch (err) {
            if (controller.signal.aborted) return;
            console.error('Failed to read the document:', err);
            setSession({ file, result: null, error: err.response?.data?.message || t('The document could not be read.') });
        }
    };

    const handleFile = async (file) => {
        setCameraOpen(false);
        if (!file) return;
        try {
            await read(await prepareCaptureFile(file));
        } catch (err) {
            dialogs.alert({ title: t('Couldn\'t use this file'), message: err.message, tone: 'error' });
        }
    };

    const handleInput = (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        handleFile(file);
    };

    const handleClose = () => {
        requestRef.current?.abort();
        setSession(null);
    };

    const handleApply = (entries) => {
        onFill(entries);
        setSession(null);
        dialogs.notify(t('{count} fields filled in. Check them and save the record.', { count: entries.length }));
    };

    // Phones open their own camera app; computers use the camera inside the page
    const handleTakePicture = () => {
        if (!isTouchDevice && canUseCamera()) setCameraOpen(true);
        else cameraInputRef.current?.click();
    };

    return (
        <Paper
            variant="outlined"
            sx={{ p: 2, mb: 2, borderRadius: '8px', borderStyle: 'dashed', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1.5, flexShrink: 0 }}
        >
            <DocumentScannerIcon color="primary" />
            <Box sx={{ flex: '1 1 220px', minWidth: 0 }}>
                <Typography variant="subtitle2">{t('Fill from a picture or PDF')}</Typography>
                <Typography variant="caption" color="text.secondary">
                    {status.aiReady
                        ? t('The AI reads the document and suggests a value for each field.')
                        : t('Not available yet: an admin must set up the AI in the AI settings.')}
                </Typography>
            </Box>
            <Button size="small" variant="outlined" startIcon={<UploadFileIcon />} disabled={!status.aiReady} onClick={() => fileInputRef.current?.click()}>
                {t('Upload file')}
            </Button>
            <Button size="small" variant="outlined" startIcon={<PhotoCameraIcon />} disabled={!status.aiReady} onClick={handleTakePicture}>
                {t('Take picture')}
            </Button>
            <input ref={fileInputRef} type="file" hidden accept={CAPTURE_ACCEPT} aria-label={t('Upload file')} onChange={handleInput} />
            <input ref={cameraInputRef} type="file" hidden accept="image/*" capture="environment" aria-label={t('Take picture')} onChange={handleInput} />

            {cameraOpen && <CameraDialog onCapture={handleFile} onClose={() => setCameraOpen(false)} />}
            {session && (
                <CaptureReviewDrawer
                    tableName={tableName}
                    fields={fields}
                    formData={formData}
                    isExisting={isExisting}
                    fileField={status.fileField}
                    file={session.file}
                    result={session.result}
                    error={session.error}
                    onRetry={() => read(session.file)}
                    onApply={handleApply}
                    onClose={handleClose}
                />
            )}
        </Paper>
    );
}

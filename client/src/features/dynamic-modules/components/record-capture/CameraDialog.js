import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import { toJpegFile } from '../../utils/captureFile';
import { t } from '../../../../i18n';

// Browsers only give the camera to pages served over https (or localhost)
export const canUseCamera = () => Boolean(navigator.mediaDevices?.getUserMedia);

/**
 * Takes a picture with the computer's camera. Mount it to turn the camera on; unmounting turns it off.
 */
export default function CameraDialog({ onCapture, onClose }) {
    const videoRef = useRef(null);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let active = true;
        let stream = null;
        const stop = () => stream?.getTracks().forEach((track) => track.stop());

        navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        }).then((result) => {
            stream = result;
            // Closed while the browser was asking for permission
            if (!active) stop();
            else if (videoRef.current) videoRef.current.srcObject = stream;
        }).catch((err) => {
            console.warn('Camera unavailable:', err);
            if (active) setError(t('The camera can\'t be used. Allow it in the browser, or upload a picture instead.'));
        });

        return () => { active = false; stop(); };
    }, []);

    const takePicture = async () => {
        const video = videoRef.current;
        try {
            onCapture(await toJpegFile(video, video.videoWidth, video.videoHeight, `picture-${Date.now()}.jpg`));
        } catch (err) {
            console.error('Failed to take the picture:', err);
            setError(t('The picture could not be taken.'));
        }
    };

    return (
        <Dialog open onClose={onClose} maxWidth="md" fullWidth>
            <DialogTitle>{t('Take a picture of the document')}</DialogTitle>
            <DialogContent>
                {error ? <Alert severity="error">{error}</Alert> : (
                    <Box sx={{ position: 'relative', bgcolor: 'common.black', borderRadius: 1, overflow: 'hidden', minHeight: 240, display: 'flex' }}>
                        <Box
                            component="video"
                            ref={videoRef}
                            autoPlay
                            playsInline
                            muted
                            onLoadedMetadata={() => setReady(true)}
                            sx={{ width: '100%', maxHeight: '65vh', objectFit: 'contain' }}
                        />
                        {!ready && <CircularProgress sx={{ position: 'absolute', top: 'calc(50% - 20px)', left: 'calc(50% - 20px)' }} />}
                    </Box>
                )}
            </DialogContent>
            <DialogActions>
                <Button onClick={onClose} color="inherit">{t('Cancel')}</Button>
                <Button onClick={takePicture} variant="contained" startIcon={<PhotoCameraIcon />} disabled={!ready || Boolean(error)}>
                    {t('Take picture')}
                </Button>
            </DialogActions>
        </Dialog>
    );
}

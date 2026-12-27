import { t } from '../../../i18n';

const MAX_PDF_BYTES = 25 * 1024 * 1024;
// Longest side of the picture sent, in pixels: phone photos are far bigger than the model can use
const MAX_PICTURE_SIZE = 2000;
const JPEG_QUALITY = 0.9;

export const CAPTURE_ACCEPT = 'application/pdf,image/png,image/jpeg,image/webp';

export const isPdfFile = (file) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');

const loadImage = (url) => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
});

// Draws a picture or video frame as a JPEG file, scaled down to MAX_PICTURE_SIZE
export const toJpegFile = (source, width, height, name) => new Promise((resolve, reject) => {
    const scale = Math.min(1, MAX_PICTURE_SIZE / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    // JPEG has no transparency: see-through areas would turn black
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
        (blob) => (blob ? resolve(new File([blob], name, { type: 'image/jpeg' })) : reject(new Error('The picture could not be encoded.'))),
        'image/jpeg',
        JPEG_QUALITY
    );
});

/**
 * The file to send: PDFs as they are; pictures as an upright JPEG of a reasonable size (the browser
 * applies the rotation phones store apart from the picture). Rejects with a message for the user.
 */
export const prepareCaptureFile = async (file) => {
    if (isPdfFile(file)) {
        if (file.size > MAX_PDF_BYTES) throw new Error(t('Files can be at most 25 MB.'));
        return file;
    }

    const url = URL.createObjectURL(file);
    try {
        const image = await loadImage(url);
        const name = `${(file.name || '').replace(/\.[^.]*$/, '') || 'picture'}.jpg`;
        return await toJpegFile(image, image.naturalWidth, image.naturalHeight, name);
    } catch (err) {
        throw new Error(t('This file can\'t be opened as a picture. Use a PDF, PNG, JPEG or WebP file.'));
    } finally {
        URL.revokeObjectURL(url);
    }
};

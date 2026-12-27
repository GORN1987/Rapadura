import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Box, Button, ButtonGroup, IconButton, Tooltip } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import { t } from '../../../i18n';

const MIN_WIDTH = 24;
const HANDLE_SIZE = 10;
const SIZE_PRESETS = ['25%', '50%', '75%', '100%'];

// Corner and side handles; `dir` is how the width changes as the pointer moves right
const HANDLES = [
    { key: 'nw', dir: -1, sx: { top: 0, left: 0, cursor: 'nwse-resize' } },
    { key: 'ne', dir: 1, sx: { top: 0, left: '100%', cursor: 'nesw-resize' } },
    { key: 'sw', dir: -1, sx: { top: '100%', left: 0, cursor: 'nesw-resize' } },
    { key: 'se', dir: 1, sx: { top: '100%', left: '100%', cursor: 'nwse-resize' } },
    { key: 'w', dir: -1, sx: { top: '50%', left: 0, cursor: 'ew-resize' } },
    { key: 'e', dir: 1, sx: { top: '50%', left: '100%', cursor: 'ew-resize' } }
];

/**
 * Resize frame drawn over the `image` selected in the editor (`editorEl`). Dragging a handle sets the
 * image width in pixels (height follows the aspect ratio); the presets set a width relative to the
 * page. Positioned inside `containerEl`, which must be the editor's positioned parent.
 * `onChange()` is called after every change to the image; `onRemove()` after it is deleted.
 */
export default function ImageResizeOverlay({ image, editorEl, containerEl, onChange, onRemove }) {
    const [rect, setRect] = useState(null);
    const [dragWidth, setDragWidth] = useState(null);
    const dragRef = useRef(null);

    const measure = () => {
        if (!image?.isConnected || !containerEl) return setRect((prev) => (prev === null ? prev : null));
        const imageRect = image.getBoundingClientRect();
        const containerRect = containerEl.getBoundingClientRect();
        const next = {
            top: imageRect.top - containerRect.top,
            left: imageRect.left - containerRect.left,
            width: imageRect.width,
            height: imageRect.height
        };
        // Measured after every render: only a real change may update the state
        setRect((prev) => (prev && Object.keys(next).every((key) => prev[key] === next[key]) ? prev : next));
    };

    useLayoutEffect(measure);

    // Follow the image when the editor scrolls, the window resizes or the content reflows
    useEffect(() => {
        if (!image) return undefined;
        const update = () => measure();
        editorEl?.addEventListener('scroll', update);
        window.addEventListener('resize', update);
        const observer = new ResizeObserver(update);
        observer.observe(image);
        if (editorEl) observer.observe(editorEl);
        image.addEventListener('load', update);
        return () => {
            editorEl?.removeEventListener('scroll', update);
            window.removeEventListener('resize', update);
            observer.disconnect();
            image.removeEventListener('load', update);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [image, editorEl, containerEl]);

    if (!image || !rect) return null;

    // Widest the image can be: the editor's content box
    const maxWidth = () => {
        const style = window.getComputedStyle(editorEl);
        return editorEl.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    };

    const setWidth = (width) => {
        image.style.width = width;
        image.style.height = 'auto';
        image.style.maxWidth = '100%';
        image.removeAttribute('width');
        image.removeAttribute('height');
        measure();
    };

    const handlePointerDown = (handle) => (e) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = { dir: handle.dir, startX: e.clientX, startWidth: image.getBoundingClientRect().width, limit: maxWidth() };
    };

    const handlePointerMove = (e) => {
        const drag = dragRef.current;
        if (!drag) return;
        const width = Math.round(Math.min(drag.limit, Math.max(MIN_WIDTH, drag.startWidth + (e.clientX - drag.startX) * drag.dir)));
        setWidth(`${width}px`);
        setDragWidth(width);
    };

    const handlePointerUp = () => {
        if (!dragRef.current) return;
        dragRef.current = null;
        setDragWidth(null);
        onChange();
    };

    const applyPreset = (width) => {
        setWidth(width);
        onChange();
    };

    const resetSize = () => {
        image.style.removeProperty('width');
        image.style.removeProperty('height');
        image.style.maxWidth = '100%';
        image.removeAttribute('width');
        image.removeAttribute('height');
        measure();
        onChange();
    };

    const removeImage = () => {
        image.remove();
        onRemove();
    };

    const sizeLabel = `${Math.round(dragWidth ?? rect.width)} × ${Math.round(rect.height)} px`;
    // Toolbar under the image, or over its bottom edge when there's no room below
    const toolbarBelow = rect.top + rect.height + 44 < containerEl.clientHeight;

    return (
        <Box
            sx={{ position: 'absolute', top: rect.top, left: rect.left, width: rect.width, height: rect.height, pointerEvents: 'none', zIndex: 2 }}
            // Keep the editor's selection while using the frame
            onMouseDown={(e) => e.preventDefault()}
        >
            <Box sx={{ position: 'absolute', inset: 0, outline: '2px solid', outlineColor: 'primary.main' }} />

            {HANDLES.map((handle) => (
                <Box
                    key={handle.key}
                    role="slider"
                    aria-label={t('Resize image')}
                    aria-valuenow={Math.round(rect.width)}
                    onPointerDown={handlePointerDown(handle)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    sx={{
                        position: 'absolute',
                        width: HANDLE_SIZE,
                        height: HANDLE_SIZE,
                        transform: 'translate(-50%, -50%)',
                        bgcolor: 'background.paper',
                        border: '2px solid',
                        borderColor: 'primary.main',
                        borderRadius: '2px',
                        pointerEvents: 'auto',
                        touchAction: 'none',
                        ...handle.sx
                    }}
                />
            ))}

            <Box
                sx={{
                    position: 'absolute',
                    left: 0,
                    ...(toolbarBelow ? { top: '100%', mt: 1 } : { bottom: 0, mb: 1, ml: 1 }),
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1,
                    p: 0.5,
                    pl: 1,
                    bgcolor: 'background.paper',
                    color: 'text.primary',
                    border: 1,
                    borderColor: 'divider',
                    borderRadius: 1,
                    boxShadow: 3,
                    pointerEvents: 'auto',
                    whiteSpace: 'nowrap',
                    fontSize: 12
                }}
            >
                <Box component="span" sx={{ color: 'text.secondary', minWidth: 90 }}>{sizeLabel}</Box>
                <ButtonGroup size="small" variant="outlined">
                    {SIZE_PRESETS.map((preset) => (
                        <Button key={preset} onClick={() => applyPreset(preset)} sx={{ minWidth: 0, px: 1, py: 0, fontSize: 12 }}>
                            {preset}
                        </Button>
                    ))}
                    <Button onClick={resetSize} sx={{ px: 1, py: 0, fontSize: 12, textTransform: 'none' }}>{t('Original')}</Button>
                </ButtonGroup>
                <Tooltip title={t('Remove image')}>
                    <IconButton size="small" color="error" onClick={removeImage} aria-label={t('Remove image')}>
                        <DeleteIcon fontSize="small" />
                    </IconButton>
                </Tooltip>
            </Box>
        </Box>
    );
}

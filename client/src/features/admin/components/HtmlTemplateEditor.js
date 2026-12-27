import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Alert, Box, CircularProgress, Divider, IconButton, MenuItem, Select, ToggleButton, Tooltip } from '@mui/material';
import FormatBoldIcon from '@mui/icons-material/FormatBold';
import FormatItalicIcon from '@mui/icons-material/FormatItalic';
import FormatUnderlinedIcon from '@mui/icons-material/FormatUnderlined';
import StrikethroughSIcon from '@mui/icons-material/StrikethroughS';
import FormatColorTextIcon from '@mui/icons-material/FormatColorText';
import FormatListBulletedIcon from '@mui/icons-material/FormatListBulleted';
import FormatListNumberedIcon from '@mui/icons-material/FormatListNumbered';
import FormatAlignLeftIcon from '@mui/icons-material/FormatAlignLeft';
import FormatAlignCenterIcon from '@mui/icons-material/FormatAlignCenter';
import FormatAlignRightIcon from '@mui/icons-material/FormatAlignRight';
import InsertLinkIcon from '@mui/icons-material/InsertLink';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import TableChartIcon from '@mui/icons-material/TableChart';
import ImageIcon from '@mui/icons-material/Image';
import HorizontalRuleIcon from '@mui/icons-material/HorizontalRule';
import FormatClearIcon from '@mui/icons-material/FormatClear';
import UndoIcon from '@mui/icons-material/Undo';
import RedoIcon from '@mui/icons-material/Redo';
import CodeIcon from '@mui/icons-material/Code';
import ImageResizeOverlay from './ImageResizeOverlay';
import { emptyTableHtml, escapeHtml } from '../utils/templateFields';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import { t } from '../../../i18n';

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_IMAGE_MB = 10;

const imageFilesOf = (dataTransfer) => Array.from(dataTransfer?.files || []).filter((file) => file.type.startsWith('image/'));

const BLOCK_FORMATS = [
    { value: 'p', get label() { return t('Paragraph'); } },
    { value: 'h1', get label() { return t('Heading 1'); } },
    { value: 'h2', get label() { return t('Heading 2'); } },
    { value: 'h3', get label() { return t('Heading 3'); } },
    { value: 'pre', get label() { return t('Preformatted'); } }
];

// The editing surface looks like the rendered document (white page) in both themes
const documentSx = {
    flex: 1,
    minHeight: 420,
    overflowY: 'auto',
    p: 3,
    bgcolor: '#ffffff',
    color: '#1f2328',
    fontFamily: 'Arial, Helvetica, sans-serif',
    fontSize: 14,
    lineHeight: 1.5,
    outline: 'none',
    '& table': { borderCollapse: 'collapse' },
    '& td, & th': { border: '1px dashed #d0d7de', minWidth: 40 },
    '& img': { maxWidth: '100%', cursor: 'pointer' },
    '& .template-field': {
        display: 'inline-block',
        px: 0.75,
        borderRadius: 1,
        bgcolor: '#e0e7ff',
        color: '#3730a3',
        border: '1px solid #a5b4fc',
        fontSize: '0.9em',
        fontWeight: 600,
        lineHeight: 1.4,
        cursor: 'default',
        userSelect: 'all'
    }
};

/**
 * WYSIWYG HTML editor for record templates, with an HTML source mode.
 * The ref exposes insertHtml(html) / insertText(text), which insert at the last caret position
 * (so a side panel can insert fields while the editor isn't focused).
 * `onUploadImage(file)` stores an image and resolves to its URL; images picked, pasted or dropped
 * go through it rather than being embedded in the HTML. Clicking an image shows a frame to resize it.
 */
const HtmlTemplateEditor = forwardRef(function HtmlTemplateEditor({ value, onChange, onUploadImage }, ref) {
    const editorRef = useRef(null);
    const sourceRef = useRef(null);
    const savedRangeRef = useRef(null);
    const lastHtmlRef = useRef(null);
    const colorInputRef = useRef(null);
    const imageInputRef = useRef(null);
    const containerRef = useRef(null);
    const [selectedImage, setSelectedImage] = useState(null);
    const [sourceMode, setSourceMode] = useState(false);
    const [blockFormat, setBlockFormat] = useState('p');
    const [uploadingCount, setUploadingCount] = useState(0);
    const [uploadError, setUploadError] = useState('');
    const dialogs = useDialogs();

    // Only push `value` into the editor when it changed from outside (typing would lose the caret)
    useEffect(() => {
        if (sourceMode || !editorRef.current || value === lastHtmlRef.current) return;
        editorRef.current.innerHTML = value || '';
        lastHtmlRef.current = value;
        setSelectedImage(null);
    }, [value, sourceMode]);

    // Images are resized with ImageResizeOverlay: turn off Firefox's own resize handles
    useEffect(() => {
        try {
            document.execCommand('enableObjectResizing', false, 'false');
        } catch (e) {
            // Not supported (Chrome, Safari): there are no native handles to turn off
        }
    }, []);

    // Clicking anywhere outside the editor (and its resize frame) deselects the image
    useEffect(() => {
        if (!selectedImage) return undefined;
        const handleMouseDown = (e) => {
            if (!containerRef.current?.contains(e.target)) setSelectedImage(null);
        };
        document.addEventListener('mousedown', handleMouseDown);
        return () => document.removeEventListener('mousedown', handleMouseDown);
    }, [selectedImage]);

    // Remember the caret while it is inside the editor
    useEffect(() => {
        const handleSelectionChange = () => {
            const selection = document.getSelection();
            if (!selection?.rangeCount || !editorRef.current) return;
            const range = selection.getRangeAt(0);
            if (editorRef.current.contains(range.commonAncestorContainer)) {
                savedRangeRef.current = range.cloneRange();
            }
        };
        document.addEventListener('selectionchange', handleSelectionChange);
        return () => document.removeEventListener('selectionchange', handleSelectionChange);
    }, []);

    const emitChange = () => {
        const html = editorRef.current?.innerHTML ?? '';
        lastHtmlRef.current = html;
        onChange(html);
    };

    const restoreSelection = () => {
        const editor = editorRef.current;
        if (!editor) return;
        editor.focus();
        const selection = document.getSelection();
        let range = savedRangeRef.current;
        if (!range || !editor.contains(range.commonAncestorContainer)) {
            range = document.createRange();
            range.selectNodeContents(editor);
            range.collapse(false);
        }
        selection.removeAllRanges();
        selection.addRange(range);
    };

    const exec = (command, argument = null) => {
        restoreSelection();
        document.execCommand(command, false, argument);
        emitChange();
    };

    const insertIntoSource = (text) => {
        const textarea = sourceRef.current;
        const current = value || '';
        const start = textarea ? textarea.selectionStart : current.length;
        const end = textarea ? textarea.selectionEnd : current.length;
        onChange(current.slice(0, start) + text + current.slice(end));
        requestAnimationFrame(() => {
            if (!textarea) return;
            textarea.focus();
            textarea.selectionStart = textarea.selectionEnd = start + text.length;
        });
    };

    useImperativeHandle(ref, () => ({
        insertHtml: (html, sourceText = html) => {
            if (sourceMode) insertIntoSource(sourceText);
            else exec('insertHTML', html);
        },
        insertText: (text) => {
            if (sourceMode) insertIntoSource(text);
            else exec('insertText', text);
        }
    }));

    // Clicking an image selects it (so Delete removes it and the resize frame shows)
    const handleEditorClick = (e) => {
        if (e.target.tagName !== 'IMG') {
            setSelectedImage(null);
            return;
        }
        const range = document.createRange();
        range.selectNode(e.target);
        const selection = document.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        setSelectedImage(e.target);
    };

    const handleInput = () => {
        if (selectedImage && !selectedImage.isConnected) setSelectedImage(null);
        emitChange();
    };

    const toggleSourceMode = () => {
        setSelectedImage(null);
        if (!sourceMode) emitChange();
        else lastHtmlRef.current = null; // re-render the edited source when the editor comes back
        setSourceMode((prev) => !prev);
    };

    // The dialog takes the focus: the selection to link is restored once it closes
    const handleLink = async () => {
        const range = savedRangeRef.current?.cloneRange() || null;
        const url = await dialogs.prompt({
            title: t('Insert link'),
            message: t('The selected text links to this address.'),
            label: t('Link URL'),
            defaultValue: 'https://',
            inputType: 'url',
            confirmText: t('Insert Link'),
            required: true,
            validate: (value) => (/^(https?:\/\/|mailto:|tel:|\/|#)\S+$/i.test(value.trim()) ? '' : t('Enter a full address, e.g. https://example.com.'))
        });
        if (!url) return;
        savedRangeRef.current = range;
        exec('createLink', url.trim());
    };

    // Uploads each image and inserts it at the caret (or at the end of the source in HTML mode)
    const insertImages = async (files) => {
        if (!onUploadImage) return;
        setUploadError('');
        for (const file of files) {
            if (!IMAGE_TYPES.includes(file.type)) {
                setUploadError(t('"{name}" is not a PNG, JPEG, GIF or WebP image.', { name: file.name }));
                continue;
            }
            if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
                setUploadError(t('"{name}" is larger than {maxImageMb} MB.', { name: file.name, maxImageMb: MAX_IMAGE_MB }));
                continue;
            }
            setUploadingCount((count) => count + 1);
            try {
                const url = await onUploadImage(file);
                const html = `<img src="${escapeHtml(url)}" alt="${escapeHtml(file.name)}" style="max-width:100%;">`;
                if (sourceMode) insertIntoSource(html);
                else exec('insertHTML', html);
            } catch (err) {
                setUploadError(err.response?.status === 413
                    ? t('"{name}" is too large to upload.', { name: file.name })
                    : err.response?.data?.message || t('Failed to upload "{name}".', { name: file.name }));
            } finally {
                setUploadingCount((count) => count - 1);
            }
        }
    };

    const handleImagePicked = (e) => {
        const files = Array.from(e.target.files || []);
        e.target.value = ''; // picking the same file again still triggers a change
        insertImages(files);
    };

    const handlePaste = (e) => {
        const files = imageFilesOf(e.clipboardData);
        if (!files.length || !onUploadImage) return;
        e.preventDefault();
        insertImages(files);
    };

    const handleDrop = (e) => {
        const files = imageFilesOf(e.dataTransfer);
        if (!files.length || !onUploadImage) return;
        e.preventDefault();
        // Insert where the image was dropped
        const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
        if (range && editorRef.current?.contains(range.commonAncestorContainer)) savedRangeRef.current = range;
        insertImages(files);
    };

    const handleBlockFormat = (format) => {
        setBlockFormat(format);
        exec('formatBlock', format);
    };

    const tools = [
        [
            { title: t('Undo'), icon: <UndoIcon />, onClick: () => exec('undo') },
            { title: t('Redo'), icon: <RedoIcon />, onClick: () => exec('redo') }
        ],
        [
            { title: t('Bold'), icon: <FormatBoldIcon />, onClick: () => exec('bold') },
            { title: t('Italic'), icon: <FormatItalicIcon />, onClick: () => exec('italic') },
            { title: t('Underline'), icon: <FormatUnderlinedIcon />, onClick: () => exec('underline') },
            { title: t('Strikethrough'), icon: <StrikethroughSIcon />, onClick: () => exec('strikeThrough') },
            { title: t('Text colour'), icon: <FormatColorTextIcon />, onClick: () => colorInputRef.current?.click() }
        ],
        [
            { title: t('Bulleted list'), icon: <FormatListBulletedIcon />, onClick: () => exec('insertUnorderedList') },
            { title: t('Numbered list'), icon: <FormatListNumberedIcon />, onClick: () => exec('insertOrderedList') },
            { title: t('Align left'), icon: <FormatAlignLeftIcon />, onClick: () => exec('justifyLeft') },
            { title: t('Align centre'), icon: <FormatAlignCenterIcon />, onClick: () => exec('justifyCenter') },
            { title: t('Align right'), icon: <FormatAlignRightIcon />, onClick: () => exec('justifyRight') }
        ],
        [
            onUploadImage && { title: t('Insert image'), icon: <ImageIcon />, onClick: () => imageInputRef.current?.click() },
            { title: t('Insert link'), icon: <InsertLinkIcon />, onClick: handleLink },
            { title: t('Remove link'), icon: <LinkOffIcon />, onClick: () => exec('unlink') },
            { title: t('Insert table'), icon: <TableChartIcon />, onClick: () => exec('insertHTML', emptyTableHtml()) },
            { title: t('Horizontal line'), icon: <HorizontalRuleIcon />, onClick: () => exec('insertHorizontalRule') },
            { title: t('Clear formatting'), icon: <FormatClearIcon />, onClick: () => exec('removeFormat') }
        ].filter(Boolean)
    ];

    return (
        <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
            <Box
                sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5, p: 0.75, bgcolor: 'surface.subtle', borderBottom: 1, borderColor: 'divider' }}
                // Keep the editor's selection when a toolbar button is pressed
                onMouseDown={(e) => { if (e.target.closest('button')) e.preventDefault(); }}
            >
                <Select
                    size="small"
                    value={blockFormat}
                    onChange={(e) => handleBlockFormat(e.target.value)}
                    disabled={sourceMode}
                    sx={{ minWidth: 140, mr: 0.5, '& .MuiSelect-select': { py: 0.5 } }}
                >
                    {BLOCK_FORMATS.map((format) => (
                        <MenuItem key={format.value} value={format.value}>{format.label}</MenuItem>
                    ))}
                </Select>

                {tools.map((group, index) => (
                    <React.Fragment key={index}>
                        <Divider orientation="vertical" flexItem sx={{ mx: 0.25 }} />
                        {group.map((tool) => (
                            <Tooltip key={tool.title} title={tool.title}>
                                <span>
                                    <IconButton size="small" onClick={tool.onClick} disabled={sourceMode} aria-label={tool.title}>
                                        {React.cloneElement(tool.icon, { fontSize: 'small' })}
                                    </IconButton>
                                </span>
                            </Tooltip>
                        ))}
                    </React.Fragment>
                ))}

                <input
                    ref={colorInputRef}
                    type="color"
                    tabIndex={-1}
                    aria-hidden="true"
                    onChange={(e) => exec('foreColor', e.target.value)}
                    style={{ position: 'absolute', width: 0, height: 0, opacity: 0, pointerEvents: 'none' }}
                />
                <input
                    ref={imageInputRef}
                    type="file"
                    accept={IMAGE_TYPES.join(',')}
                    multiple
                    hidden
                    onChange={handleImagePicked}
                />

                <Box sx={{ flex: 1 }} />
                {uploadingCount > 0 && (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mr: 1, color: 'text.secondary', fontSize: 13 }}>
                        <CircularProgress size={14} />{' '}{t('Uploading image…')}
                    </Box>
                )}
                <Tooltip title={sourceMode ? t('Back to the visual editor') : t('Edit the HTML source')}>
                    <ToggleButton value="source" size="small" selected={sourceMode} onChange={toggleSourceMode} sx={{ textTransform: 'none', py: 0.25, gap: 0.5 }}>
                        <CodeIcon fontSize="small" />{' '}{t('HTML')}
                    </ToggleButton>
                </Tooltip>
            </Box>

            {uploadError && (
                <Alert severity="error" onClose={() => setUploadError('')} sx={{ borderRadius: 0 }}>{uploadError}</Alert>
            )}

            {sourceMode ? (
                <Box
                    component="textarea"
                    ref={sourceRef}
                    value={value || ''}
                    onChange={(e) => onChange(e.target.value)}
                    spellCheck={false}
                    sx={{
                        minHeight: 420,
                        p: 2,
                        border: 0,
                        outline: 'none',
                        resize: 'vertical',
                        fontFamily: 'monospace',
                        fontSize: 13,
                        bgcolor: 'background.paper',
                        color: 'text.primary'
                    }}
                />
            ) : (
                <Box ref={containerRef} sx={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                    <Box
                        ref={editorRef}
                        contentEditable
                        suppressContentEditableWarning
                        role="textbox"
                        aria-multiline="true"
                        aria-label={t('Template content')}
                        onInput={handleInput}
                        onBlur={emitChange}
                        onClick={handleEditorClick}
                        onPaste={handlePaste}
                        onDrop={handleDrop}
                        sx={documentSx}
                    />
                    {selectedImage && (
                        <ImageResizeOverlay
                            image={selectedImage}
                            editorEl={editorRef.current}
                            containerEl={containerRef.current}
                            onChange={emitChange}
                            onRemove={() => {
                                setSelectedImage(null);
                                emitChange();
                            }}
                        />
                    )}
                </Box>
            )}
        </Box>
    );
});

export default HtmlTemplateEditor;

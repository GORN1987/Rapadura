import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
    Alert, Box, Button, Chip, CircularProgress, Divider, FormControlLabel, IconButton, Paper, Switch, TextField, Tooltip, Typography
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import SaveIcon from '@mui/icons-material/Save';
import ZoomInIcon from '@mui/icons-material/ZoomIn';
import ZoomOutIcon from '@mui/icons-material/ZoomOut';
import CenterFocusStrongIcon from '@mui/icons-material/CenterFocusStrong';
import HourglassTopIcon from '@mui/icons-material/HourglassTop';
import WorkflowCanvas, { DRAG_TYPE, STAGE_HEIGHT, STAGE_WIDTH } from '../components/WorkflowCanvas';
import NodeConfigPanel from '../components/NodeConfigPanel';
import WorkflowQueueDialog from '../components/WorkflowQueueDialog';
import { NODE_TYPES, PALETTE_GROUPS, newId, sizeOf } from '../utils/nodeTypes';
import { fetchWorkflow, fetchWorkflowMeta, fetchWorkflowQueue, saveWorkflow } from '../api/workflowsApi';
import { useDialogs } from '../../../components/ui/dialogs/DialogProvider';
import { fieldLabel, t } from '../../../i18n';

const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5];

const isTyping = (target) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName) || target?.isContentEditable;

// The step palette: drag a step onto the stage, or click it to add it in the middle of the view
function Palette({ onAdd }) {
    return (
        <Box sx={{ width: 210, flexShrink: 0, borderRight: '1px solid', borderColor: 'divider', overflowY: 'auto', p: 1.5 }}>
            {PALETTE_GROUPS.map((group) => (
                <Box key={group.title} sx={{ mb: 2 }}>
                    <Typography variant="overline" color="text.secondary" sx={{ display: 'block', lineHeight: 2, mb: 0.5 }}>
                        {group.title}
                    </Typography>
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                        {group.types.map((typeKey) => {
                            const type = NODE_TYPES[typeKey];
                            const Icon = type.icon;
                            const isEvent = type.shape === 'event';
                            return (
                                <Tooltip key={typeKey} title={type.description} placement="right">
                                    <Paper
                                        variant="outlined"
                                        draggable
                                        onDragStart={(e) => {
                                            e.dataTransfer.setData(DRAG_TYPE, typeKey);
                                            e.dataTransfer.effectAllowed = 'copy';
                                        }}
                                        onClick={() => onAdd(typeKey)}
                                        sx={(theme) => ({
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: 1,
                                            px: 1,
                                            py: 0.75,
                                            cursor: 'grab',
                                            userSelect: 'none',
                                            borderRadius: isEvent ? 999 : 1.5,
                                            borderColor: isEvent ? type.color : 'divider',
                                            borderLeft: isEvent ? undefined : `4px solid ${type.color}`,
                                            transition: 'box-shadow 120ms, transform 120ms',
                                            '&:hover': { boxShadow: 3, transform: 'translateY(-1px)', bgcolor: alpha(type.color, theme.palette.mode === 'dark' ? 0.15 : 0.05) },
                                            '&:active': { cursor: 'grabbing' }
                                        })}
                                    >
                                        <Box
                                            sx={{
                                                width: 28,
                                                height: 28,
                                                borderRadius: '50%',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                flexShrink: 0,
                                                color: isEvent ? '#fff' : type.color,
                                                bgcolor: isEvent ? type.color : alpha(type.color, 0.12)
                                            }}
                                        >
                                            <Icon sx={{ fontSize: 18 }} />
                                        </Box>
                                        <Typography variant="body2" fontWeight={600}>{type.label}</Typography>
                                    </Paper>
                                </Tooltip>
                            );
                        })}
                    </Box>
                </Box>
            ))}
            <Typography variant="caption" color="text.secondary" component="div">
                {t('Drag a step onto the stage. Link steps by dragging from the dot on a step\'s right side to the next step. Delete removes the selected step or arrow.')}
            </Typography>
        </Box>
    );
}

export default function WorkflowDesignerView() {
    const { id } = useParams();
    const navigate = useNavigate();
    const dialogs = useDialogs();
    const scrollRef = useRef(null);

    const [workflow, setWorkflow] = useState(null);
    const [meta, setMeta] = useState(null);
    const [loadError, setLoadError] = useState('');
    const [nodes, setNodes] = useState([]);
    const [edges, setEdges] = useState([]);
    const [selected, setSelected] = useState(null);
    const [zoom, setZoom] = useState(1);
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [problems, setProblems] = useState([]);
    const [queueOpen, setQueueOpen] = useState(false);
    const [waitingCount, setWaitingCount] = useState(0);

    useEffect(() => {
        let active = true;
        (async () => {
            try {
                const loaded = await fetchWorkflow(id);
                if (!loaded) throw new Error(t('Workflow not found.'));
                const moduleMeta = await fetchWorkflowMeta(loaded.module_name);
                if (!active) return;
                setWorkflow(loaded);
                setMeta(moduleMeta);
                setNodes(loaded.definition?.nodes || []);
                setEdges(loaded.definition?.edges || []);
                setProblems(loaded.problems || []);
                fetchWorkflowQueue(loaded.id)
                    .then((items) => { if (active) setWaitingCount(items.filter((item) => item.status !== 'failed').length); })
                    .catch(() => {});
            } catch (err) {
                if (active) setLoadError(err.response?.data?.message || err.message || t('Failed to load the workflow.'));
            }
        })();
        return () => { active = false; };
    }, [id]);

    // Warns before leaving the page with unsaved changes
    useEffect(() => {
        if (!dirty) return undefined;
        const handler = (e) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', handler);
        return () => window.removeEventListener('beforeunload', handler);
    }, [dirty]);

    const updateWorkflow = (patch) => {
        setWorkflow((prev) => ({ ...prev, ...patch }));
        setDirty(true);
    };

    const addNode = useCallback((type, centerX, centerY) => {
        const node = { id: newId('n'), type, label: '', config: NODE_TYPES[type].defaultConfig() };
        const { width, height } = sizeOf(node);
        node.x = Math.max(0, Math.min(STAGE_WIDTH - width, Math.round((centerX - width / 2) / 10) * 10));
        node.y = Math.max(0, Math.min(STAGE_HEIGHT - height, Math.round((centerY - height / 2) / 10) * 10));
        setNodes((prev) => [...prev, node]);
        setSelected({ kind: 'node', id: node.id });
        setDirty(true);
    }, []);

    // Palette click: in the middle of the visible part of the stage (a little offset each time)
    const addNodeInView = (type) => {
        const view = scrollRef.current;
        const offset = (nodes.length % 5) * 20;
        const x = view ? (view.scrollLeft + view.clientWidth / 2) / zoom : 400;
        const y = view ? (view.scrollTop + view.clientHeight / 2) / zoom : 300;
        addNode(type, x + offset, y + offset);
    };

    const moveNode = useCallback((nodeId, x, y) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId && (node.x !== x || node.y !== y) ? { ...node, x, y } : node)));
        setDirty(true);
    }, []);

    const changeNode = (nodeId, patch) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, ...patch } : node)));
        setDirty(true);
    };

    const addEdge = useCallback((from, to) => {
        const source = nodes.find((node) => node.id === from);
        const target = nodes.find((node) => node.id === to);
        if (!source || !target) return;
        if (!NODE_TYPES[target.type].inputs) {
            dialogs.notify(t('A start event begins the workflow: arrows can\'t point to it.'), 'warning');
            return;
        }
        if (edges.some((edge) => edge.from === from && edge.to === to)) return;
        const edge = { id: newId('e'), from, to };
        setEdges((prev) => [...prev, edge]);
        setSelected({ kind: 'edge', id: edge.id });
        setDirty(true);
    }, [nodes, edges, dialogs]);

    const deleteNode = useCallback((nodeId) => {
        setNodes((prev) => prev.filter((node) => node.id !== nodeId));
        setEdges((prev) => prev.filter((edge) => edge.from !== nodeId && edge.to !== nodeId));
        setSelected(null);
        setDirty(true);
    }, []);

    const deleteEdge = useCallback((edgeId) => {
        setEdges((prev) => prev.filter((edge) => edge.id !== edgeId));
        setSelected(null);
        setDirty(true);
    }, []);

    // Delete / Backspace remove the selection; Escape clears it
    useEffect(() => {
        const handler = (e) => {
            if (isTyping(e.target) || !selected) return;
            if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault();
                if (selected.kind === 'node') deleteNode(selected.id);
                else deleteEdge(selected.id);
            } else if (e.key === 'Escape') {
                setSelected(null);
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [selected, deleteNode, deleteEdge]);

    const handleSave = async () => {
        if (!workflow.name?.trim()) {
            dialogs.alert({ title: t('Name the workflow'), message: t('Enter a name before saving.'), tone: 'warning' });
            return;
        }
        setSaving(true);
        try {
            const result = await saveWorkflow(workflow.id, {
                name: workflow.name,
                description: workflow.description,
                enabled: workflow.enabled,
                definition: { nodes, edges }
            });
            setProblems(result.problems);
            setDirty(false);
            dialogs.notify(result.problems.length ? t('Workflow saved, with warnings.') : t('Workflow saved.'), result.problems.length ? 'warning' : 'success');
        } catch (err) {
            dialogs.alert({ title: t('Couldn\'t save the workflow'), message: err.response?.data?.message || t('Failed to save the workflow.'), tone: 'error' });
        } finally {
            setSaving(false);
        }
    };

    const handleBack = async () => {
        if (dirty && !(await dialogs.confirm({
            title: t('Leave without saving?'),
            message: t('Your changes to this workflow will be lost.'),
            confirmText: t('Leave'),
            tone: 'warning'
        }))) return;
        navigate('/admin/workflows');
    };

    const zoomBy = (direction) => {
        const index = ZOOM_STEPS.findIndex((step) => step >= zoom);
        const next = ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, (index === -1 ? ZOOM_STEPS.length - 1 : index) + direction))];
        setZoom(next);
    };

    // Scrolls so every step is in view
    const fitToView = () => {
        const view = scrollRef.current;
        if (!view || !nodes.length) {
            view?.scrollTo({ left: 0, top: 0 });
            return;
        }
        const minX = Math.min(...nodes.map((node) => node.x));
        const minY = Math.min(...nodes.map((node) => node.y));
        const maxX = Math.max(...nodes.map((node) => node.x + sizeOf(node).width));
        const maxY = Math.max(...nodes.map((node) => node.y + sizeOf(node).height));
        const fit = Math.min(1.25, (view.clientWidth - 80) / (maxX - minX || 1), (view.clientHeight - 80) / (maxY - minY || 1));
        const nextZoom = [...ZOOM_STEPS].reverse().find((step) => step <= fit) || ZOOM_STEPS[0];
        setZoom(nextZoom);
        setTimeout(() => view.scrollTo({ left: Math.max(0, minX * nextZoom - 40), top: Math.max(0, minY * nextZoom - 40), behavior: 'smooth' }), 0);
    };

    const moduleTable = meta?.module?.tableName;
    const nodeFieldLabel = useCallback((name) => fieldLabel(moduleTable, name), [moduleTable]);

    if (loadError) {
        return (
            <Box sx={{ p: 3 }}>
                <Alert severity="error" action={<Button color="inherit" onClick={() => navigate('/admin/workflows')}>{t('Back')}</Button>}>{loadError}</Alert>
            </Box>
        );
    }

    if (!workflow || !meta) {
        return <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}><CircularProgress /></Box>;
    }

    return (
        <Box sx={{ display: 'flex', flexDirection: 'column', height: { xs: 'calc(100vh - 90px)', sm: 'calc(100vh - 110px)' }, minHeight: 520 }}>
            {/* Header: name, module, enabled, save */}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1.5, flexWrap: 'wrap' }}>
                <Tooltip title={t('Back to workflows')}>
                    <IconButton onClick={handleBack}><ArrowBackIcon /></IconButton>
                </Tooltip>
                <TextField
                    size="small"
                    label={t('Workflow name')}
                    value={workflow.name}
                    onChange={(e) => updateWorkflow({ name: e.target.value })}
                    sx={{ minWidth: 240 }}
                />
                <TextField
                    size="small"
                    label={t('Description')}
                    value={workflow.description || ''}
                    onChange={(e) => updateWorkflow({ description: e.target.value })}
                    sx={{ flex: 1, minWidth: 200 }}
                />
                <Chip label={t('Module: {displayName}', { displayName: meta.module.displayName })} variant="outlined" />
                <Tooltip title={t('Records waiting on a timer or an AI job of this workflow')}>
                    <Button variant="outlined" startIcon={<HourglassTopIcon />} onClick={() => setQueueOpen(true)} sx={{ textTransform: 'none' }}>
                        {waitingCount ? t('Waiting ({waitingCount})', { waitingCount }) : t('Waiting')}
                    </Button>
                </Tooltip>
                <FormControlLabel
                    control={<Switch checked={Boolean(workflow.enabled)} onChange={(e) => updateWorkflow({ enabled: e.target.checked })} />}
                    label={t('Enabled')}
                />
                <Button
                    variant="contained"
                    startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <SaveIcon />}
                    onClick={handleSave}
                    disabled={saving}
                >
                    {dirty ? t('Save*') : t('Save')}
                </Button>
            </Box>

            {problems.length > 0 && (
                <Alert severity="warning" sx={{ mb: 1.5, py: 0 }}>
                    {problems.length === 1 ? problems[0] : (
                        <Box component="ul" sx={{ m: 0, pl: 2 }}>{problems.map((problem) => <li key={problem}>{problem}</li>)}</Box>
                    )}
                </Alert>
            )}

            {/* Palette | stage | properties */}
            <Paper variant="outlined" sx={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden', borderRadius: 2 }}>
                <Palette onAdd={addNodeInView} />
                <Box sx={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex' }}>
                    <WorkflowCanvas
                        scrollRef={scrollRef}
                        nodes={nodes}
                        edges={edges}
                        zoom={zoom}
                        selected={selected}
                        fieldLabel={nodeFieldLabel}
                        onSelect={setSelected}
                        onMoveNode={moveNode}
                        onAddNode={addNode}
                        onAddEdge={addEdge}
                        onDeleteEdge={deleteEdge}
                    />
                    {/* Zoom controls */}
                    <Paper
                        elevation={3}
                        sx={{ position: 'absolute', left: 12, bottom: 12, display: 'flex', alignItems: 'center', borderRadius: 2, zIndex: 5 }}
                    >
                        <Tooltip title={t('Zoom out')}><span><IconButton size="small" onClick={() => zoomBy(-1)} disabled={zoom <= ZOOM_STEPS[0]}><ZoomOutIcon fontSize="small" /></IconButton></span></Tooltip>
                        <Button size="small" onClick={() => setZoom(1)} sx={{ minWidth: 52, textTransform: 'none' }}>{Math.round(zoom * 100)}%</Button>
                        <Tooltip title={t('Zoom in')}><span><IconButton size="small" onClick={() => zoomBy(1)} disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}><ZoomInIcon fontSize="small" /></IconButton></span></Tooltip>
                        <Divider orientation="vertical" flexItem />
                        <Tooltip title={t('Show all steps')}><IconButton size="small" onClick={fitToView}><CenterFocusStrongIcon fontSize="small" /></IconButton></Tooltip>
                    </Paper>
                </Box>
                <Box sx={{ width: 340, flexShrink: 0, borderLeft: '1px solid', borderColor: 'divider', overflowY: 'auto' }}>
                    <NodeConfigPanel
                        selected={selected}
                        nodes={nodes}
                        edges={edges}
                        meta={meta}
                        onChangeNode={changeNode}
                        onDeleteNode={deleteNode}
                        onDeleteEdge={deleteEdge}
                    />
                </Box>
            </Paper>

            <WorkflowQueueDialog
                open={queueOpen}
                workflow={workflow}
                nodes={nodes}
                onClose={() => setQueueOpen(false)}
                onChanged={setWaitingCount}
            />
        </Box>
    );
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import { NODE_TYPES, inPort, outPort, sizeOf, summarizeNode } from '../utils/nodeTypes';
import { rich, t } from '../../../i18n';

/*
 * The stage of the Workflow Designer: steps dropped from the palette, moved by dragging, and linked
 * by dragging from a step's output port (right) to another step. Arrows are drawn in an SVG layer
 * under the steps.
 *
 * Coordinates of steps are stage pixels; `zoom` scales the stage.
 */

export const STAGE_WIDTH = 4000;
export const STAGE_HEIGHT = 2400;
export const DRAG_TYPE = 'application/x-workflow-step';
const GRID = 10;

const snap = (value) => Math.round(value / GRID) * GRID;
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

// An S-shaped curve from an output port to an input port
const edgePath = (from, to) => {
    const dx = Math.max(40, Math.abs(to.x - from.x) / 2);
    return `M ${from.x} ${from.y} C ${from.x + dx} ${from.y}, ${to.x - dx} ${to.y}, ${to.x} ${to.y}`;
};

// The middle of the curve above (t = 0.5 of the cubic Bézier)
const edgeMiddle = (from, to) => ({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });

function Port({ side, color, active, onPointerDown }) {
    return (
        <Box
            data-port={side}
            onPointerDown={onPointerDown}
            sx={(theme) => ({
                position: 'absolute',
                top: '50%',
                [side === 'out' ? 'right' : 'left']: -7,
                width: 14,
                height: 14,
                mt: '-7px',
                borderRadius: '50%',
                bgcolor: theme.palette.background.paper,
                border: `2px solid ${color}`,
                cursor: side === 'out' ? 'crosshair' : 'default',
                transition: 'transform 120ms',
                transform: active ? 'scale(1.35)' : 'none',
                zIndex: 2,
                '&:hover': side === 'out' ? { transform: 'scale(1.35)', bgcolor: color } : undefined
            })}
        />
    );
}

function StepNode({ node, selected, linkTarget, linking, fieldLabel, onPointerDown, onPortPointerDown }) {
    const type = NODE_TYPES[node.type];
    const Icon = type.icon;
    const { width, height } = sizeOf(node);
    const isEvent = type.shape === 'event';
    const summary = summarizeNode(node, fieldLabel);

    return (
        <Box
            data-node-id={node.id}
            onPointerDown={onPointerDown}
            sx={(theme) => ({
                position: 'absolute',
                left: node.x,
                top: node.y,
                width,
                height,
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                px: isEvent ? 1.5 : 1.25,
                pl: isEvent ? 1 : 1.75,
                borderRadius: isEvent ? `${height / 2}px` : 2,
                bgcolor: isEvent ? alpha(type.color, theme.palette.mode === 'dark' ? 0.18 : 0.08) : 'background.paper',
                border: `${isEvent ? 2 : 1}px solid`,
                borderColor: isEvent ? type.color : 'divider',
                boxShadow: selected
                    ? `0 0 0 3px ${alpha(theme.palette.primary.main, 0.45)}, 0 8px 20px ${alpha('#000', 0.15)}`
                    : `0 2px 6px ${alpha('#000', theme.palette.mode === 'dark' ? 0.4 : 0.08)}`,
                outline: linkTarget ? `2px dashed ${theme.palette.primary.main}` : 'none',
                outlineOffset: 3,
                cursor: linking ? (type.inputs ? 'copy' : 'not-allowed') : 'grab',
                userSelect: 'none',
                touchAction: 'none',
                zIndex: selected ? 3 : 1,
                overflow: 'visible',
                // Colored strip of action steps
                '&::before': isEvent ? undefined : {
                    content: '""',
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    bottom: 0,
                    width: 5,
                    borderRadius: '8px 0 0 8px',
                    bgcolor: type.color
                }
            })}
        >
            <Box
                sx={{
                    flexShrink: 0,
                    width: isEvent ? 36 : 32,
                    height: isEvent ? 36 : 32,
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: isEvent ? '#fff' : type.color,
                    bgcolor: isEvent ? type.color : alpha(type.color, 0.12)
                }}
            >
                <Icon fontSize="small" />
            </Box>
            <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="body2" fontWeight={700} noWrap title={node.label || type.label}>
                    {node.label || type.label}
                </Typography>
                <Typography
                    variant="caption"
                    color="text.secondary"
                    title={summary}
                    sx={{
                        display: '-webkit-box',
                        WebkitLineClamp: isEvent ? 1 : 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                        lineHeight: 1.3,
                        wordBreak: 'break-word'
                    }}
                >
                    {summary}
                </Typography>
            </Box>
            {type.inputs && <Port side="in" color={type.color} active={linkTarget} />}
            {type.outputs && <Port side="out" color={type.color} onPointerDown={onPortPointerDown} />}
        </Box>
    );
}

export default function WorkflowCanvas({
    nodes, edges, zoom, selected, fieldLabel,
    onSelect, onMoveNode, onAddNode, onAddEdge, onDeleteEdge, scrollRef
}) {
    const theme = useTheme();
    const stageRef = useRef(null);
    // Step being moved: { id, offsetX, offsetY }
    const [dragging, setDragging] = useState(null);
    // Arrow being drawn: { from, x, y } (x, y: the pointer, in stage pixels)
    const [linking, setLinking] = useState(null);
    const [hoverTarget, setHoverTarget] = useState(null);

    const toStage = useCallback((clientX, clientY) => {
        const rect = stageRef.current.getBoundingClientRect();
        return { x: (clientX - rect.left) / zoom, y: (clientY - rect.top) / zoom };
    }, [zoom]);

    const nodeAt = (clientX, clientY) => {
        const element = document.elementFromPoint(clientX, clientY);
        return element?.closest?.('[data-node-id]')?.getAttribute('data-node-id') || null;
    };

    // Moving a step
    useEffect(() => {
        if (!dragging) return undefined;
        const handleMove = (e) => {
            const point = toStage(e.clientX, e.clientY);
            const node = nodes.find((item) => item.id === dragging.id);
            if (!node) return;
            const { width, height } = sizeOf(node);
            const x = clamp(snap(point.x - dragging.offsetX), 0, STAGE_WIDTH - width);
            const y = clamp(snap(point.y - dragging.offsetY), 0, STAGE_HEIGHT - height);
            if (x !== node.x || y !== node.y) onMoveNode(dragging.id, x, y);
        };
        const handleUp = () => setDragging(null);
        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
        return () => {
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
        };
    }, [dragging, nodes, onMoveNode, toStage]);

    // Drawing an arrow
    useEffect(() => {
        if (!linking) return undefined;
        const handleMove = (e) => {
            const point = toStage(e.clientX, e.clientY);
            setLinking((prev) => (prev ? { ...prev, x: point.x, y: point.y } : prev));
            const target = nodeAt(e.clientX, e.clientY);
            setHoverTarget(target && target !== linking.from && NODE_TYPES[nodes.find((node) => node.id === target)?.type]?.inputs ? target : null);
        };
        const handleUp = (e) => {
            const target = nodeAt(e.clientX, e.clientY);
            if (target && target !== linking.from) onAddEdge(linking.from, target);
            setLinking(null);
            setHoverTarget(null);
        };
        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', handleUp);
        return () => {
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', handleUp);
        };
    }, [linking, nodes, onAddEdge, toStage]);

    const handleNodePointerDown = (node) => (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        onSelect({ kind: 'node', id: node.id });
        const point = toStage(e.clientX, e.clientY);
        setDragging({ id: node.id, offsetX: point.x - node.x, offsetY: point.y - node.y });
    };

    const handlePortPointerDown = (node) => (e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        const point = toStage(e.clientX, e.clientY);
        setLinking({ from: node.id, x: point.x, y: point.y });
    };

    const handleDrop = (e) => {
        const type = e.dataTransfer.getData(DRAG_TYPE);
        if (!NODE_TYPES[type]) return;
        e.preventDefault();
        const point = toStage(e.clientX, e.clientY);
        onAddNode(type, point.x, point.y);
    };

    const byId = new Map(nodes.map((node) => [node.id, node]));
    const lineColor = theme.palette.mode === 'dark' ? theme.palette.grey[500] : theme.palette.grey[600];
    const selectedColor = theme.palette.primary.main;
    const linkingFrom = linking && byId.get(linking.from);
    const selectedEdge = selected?.kind === 'edge' ? edges.find((edge) => edge.id === selected.id) : null;

    return (
        <Box
            ref={scrollRef}
            sx={{ position: 'relative', flex: 1, minWidth: 0, overflow: 'auto', bgcolor: 'background.default' }}
        >
            <Box sx={{ width: STAGE_WIDTH * zoom, height: STAGE_HEIGHT * zoom, position: 'relative' }}>
                <Box
                    ref={stageRef}
                    onPointerDown={(e) => { if (e.button === 0) onSelect(null); }}
                    onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
                    onDrop={handleDrop}
                    sx={{
                        position: 'absolute',
                        inset: 0,
                        width: STAGE_WIDTH,
                        height: STAGE_HEIGHT,
                        transform: `scale(${zoom})`,
                        transformOrigin: '0 0',
                        backgroundImage: `radial-gradient(${alpha(theme.palette.text.primary, 0.14)} 1px, transparent 1px)`,
                        backgroundSize: `${GRID * 2}px ${GRID * 2}px`,
                        cursor: linking ? 'crosshair' : 'default'
                    }}
                >
                    <svg width={STAGE_WIDTH} height={STAGE_HEIGHT} style={{ position: 'absolute', inset: 0, overflow: 'visible', pointerEvents: 'none' }}>
                        <defs>
                            {[['arrow', lineColor], ['arrow-selected', selectedColor]].map(([id, color]) => (
                                <marker key={id} id={`wf-${id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                                    <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
                                </marker>
                            ))}
                        </defs>
                        {edges.map((edge) => {
                            const from = byId.get(edge.from);
                            const to = byId.get(edge.to);
                            if (!from || !to) return null;
                            const isSelected = selectedEdge?.id === edge.id;
                            const d = edgePath(outPort(from), inPort(to));
                            return (
                                <g key={edge.id}>
                                    {/* Wide invisible stroke: easier to click */}
                                    <path
                                        d={d}
                                        fill="none"
                                        stroke="transparent"
                                        strokeWidth={14}
                                        style={{ cursor: 'pointer', pointerEvents: 'stroke' }}
                                        onPointerDown={(e) => { e.stopPropagation(); onSelect({ kind: 'edge', id: edge.id }); }}
                                    />
                                    <path
                                        d={d}
                                        fill="none"
                                        stroke={isSelected ? selectedColor : lineColor}
                                        strokeWidth={isSelected ? 2.5 : 2}
                                        markerEnd={`url(#wf-${isSelected ? 'arrow-selected' : 'arrow'})`}
                                        style={{ pointerEvents: 'none' }}
                                    />
                                </g>
                            );
                        })}
                        {linkingFrom && (
                            <path
                                d={edgePath(outPort(linkingFrom), { x: linking.x, y: linking.y })}
                                fill="none"
                                stroke={selectedColor}
                                strokeWidth={2}
                                strokeDasharray="6 4"
                                markerEnd="url(#wf-arrow-selected)"
                                style={{ pointerEvents: 'none' }}
                            />
                        )}
                    </svg>

                    {nodes.map((node) => (
                        <StepNode
                            key={node.id}
                            node={node}
                            selected={selected?.kind === 'node' && selected.id === node.id}
                            linking={Boolean(linking)}
                            linkTarget={hoverTarget === node.id}
                            fieldLabel={fieldLabel}
                            onPointerDown={handleNodePointerDown(node)}
                            onPortPointerDown={handlePortPointerDown(node)}
                        />
                    ))}

                    {selectedEdge && byId.get(selectedEdge.from) && byId.get(selectedEdge.to) && (() => {
                        const middle = edgeMiddle(outPort(byId.get(selectedEdge.from)), inPort(byId.get(selectedEdge.to)));
                        return (
                            <Tooltip title={t('Delete arrow')}>
                                <IconButton
                                    size="small"
                                    onPointerDown={(e) => e.stopPropagation()}
                                    onClick={() => onDeleteEdge(selectedEdge.id)}
                                    sx={{
                                        position: 'absolute',
                                        left: middle.x - 14,
                                        top: middle.y - 14,
                                        width: 28,
                                        height: 28,
                                        zIndex: 4,
                                        bgcolor: 'background.paper',
                                        border: '1px solid',
                                        borderColor: 'primary.main',
                                        color: 'error.main',
                                        '&:hover': { bgcolor: 'background.paper' }
                                    }}
                                >
                                    <CloseIcon fontSize="small" />
                                </IconButton>
                            </Tooltip>
                        );
                    })()}
                </Box>
            </Box>

            {nodes.length === 0 && (
                <Box sx={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                    <Typography color="text.secondary" sx={{ textAlign: 'center', maxWidth: 360 }}>
                        {rich('Drag a {step} from the palette onto the stage, then add actions and link them by dragging from the dot on the right of a step to the next step.', { step: <strong>{t('Start Event')}</strong> })}
                    </Typography>
                </Box>
            )}
        </Box>
    );
}

import React, { useState } from 'react';
import { Box, TableCell, TableRow, Tooltip } from '@mui/material';
import DragIndicatorIcon from '@mui/icons-material/DragIndicator';
import { t } from '../../../../i18n';

const HEADER_SX = { fontWeight: 700, bgcolor: 'surface.subtle' };
const DROP_EDGE = (theme) => `inset 3px 0 0 ${theme.palette.primary.main}`;
const DROP_EDGE_AFTER = (theme) => `inset -3px 0 0 ${theme.palette.primary.main}`;

/**
 * Header row of a module list. Columns can be dragged onto another column to move them
 * before or after it (depending on which half of the target the pointer is over).
 */
export default function ColumnHeaderRow({ columns, onMoveColumn }) {
    const [dragged, setDragged] = useState(null);
    const [dropTarget, setDropTarget] = useState(null); // { name, after }

    const clearDrag = () => {
        setDragged(null);
        setDropTarget(null);
    };

    const handleDragStart = (e, name) => {
        setDragged(name);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', name); // Firefox only starts a drag with data set
    };

    const handleDragOver = (e, name) => {
        if (!dragged) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const rect = e.currentTarget.getBoundingClientRect();
        const after = e.clientX > rect.left + rect.width / 2;
        if (dropTarget?.name !== name || dropTarget?.after !== after) setDropTarget({ name, after });
    };

    const handleDrop = (e, name) => {
        e.preventDefault();
        if (dragged && dragged !== name) onMoveColumn(dragged, name, Boolean(dropTarget?.after));
        clearDrag();
    };

    if (!columns.length) {
        return (
            <TableRow>
                <TableCell sx={HEADER_SX}>{t('No Columns Defined')}</TableCell>
                <TableCell align="right" sx={HEADER_SX}>{t('Actions')}</TableCell>
            </TableRow>
        );
    }

    return (
        <TableRow>
            {columns.map((col, idx) => {
                const isDragged = dragged === col.name;
                const isTarget = dropTarget?.name === col.name && !isDragged;
                return (
                    <TableCell
                        key={col.name || `col-${idx}`}
                        draggable
                        onDragStart={(e) => handleDragStart(e, col.name)}
                        onDragOver={(e) => handleDragOver(e, col.name)}
                        onDragLeave={() => isTarget && setDropTarget(null)}
                        onDrop={(e) => handleDrop(e, col.name)}
                        onDragEnd={clearDrag}
                        sx={{
                            ...HEADER_SX,
                            cursor: 'grab',
                            userSelect: 'none',
                            whiteSpace: 'nowrap',
                            opacity: isDragged ? 0.4 : 1,
                            boxShadow: isTarget ? (dropTarget.after ? DROP_EDGE_AFTER : DROP_EDGE) : 'none',
                            '&:active': { cursor: 'grabbing' },
                            '& .drag-handle': { opacity: 0, transition: 'opacity 0.15s' },
                            '&:hover .drag-handle': { opacity: 1 }
                        }}
                    >
                        <Tooltip title={t('Drag to reorder')} placement="top" enterDelay={600}>
                            <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                                <DragIndicatorIcon className="drag-handle" sx={{ fontSize: 16, color: 'text.disabled', ml: -0.75 }} />
                                {col.label}
                            </Box>
                        </Tooltip>
                    </TableCell>
                );
            })}
            <TableCell align="right" sx={HEADER_SX}>{t('Actions')}</TableCell>
        </TableRow>
    );
}

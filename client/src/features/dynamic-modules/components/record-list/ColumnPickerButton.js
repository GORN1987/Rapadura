import React, { useState } from 'react';
import {
    Box, Button, Checkbox, Divider, ListItemIcon, ListItemText, Menu, MenuItem, Tooltip, Typography
} from '@mui/material';
import ViewColumnIcon from '@mui/icons-material/ViewColumn';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import { t } from '../../../../i18n';

/**
 * "Columns" menu of a module list: tick the fields to show (shown ones first, in list order),
 * or reset to the module's layout default.
 */
export default function ColumnPickerButton({ allColumns, visibleColumns, isCustomized, onToggleColumn, onReset }) {
    const [anchor, setAnchor] = useState(null);

    const visibleNames = new Set(visibleColumns.map((col) => col.name));
    const hiddenColumns = allColumns.filter((col) => !visibleNames.has(col.name));
    const isLastVisible = (col) => visibleNames.has(col.name) && visibleNames.size === 1;

    const renderItem = (col) => {
        const isVisible = visibleNames.has(col.name);
        const item = (
            <MenuItem
                key={col.name}
                dense
                onClick={() => onToggleColumn(col.name)}
                disabled={isLastVisible(col)}
            >
                <ListItemIcon>
                    <Checkbox edge="start" size="small" checked={isVisible} tabIndex={-1} disableRipple sx={{ p: 0.5 }} />
                </ListItemIcon>
                <ListItemText primary={col.label || col.name} />
            </MenuItem>
        );
        return isLastVisible(col) ? (
            <Tooltip key={col.name} title={t('At least one column must stay visible')} placement="left">
                <span>{item}</span>
            </Tooltip>
        ) : item;
    };

    return (
        <>
            <Button
                variant="outlined"
                color="inherit"
                startIcon={<ViewColumnIcon />}
                onClick={(e) => setAnchor(e.currentTarget)}
                aria-haspopup="menu"
                aria-expanded={Boolean(anchor)}
                sx={{ textTransform: 'none', color: 'text.secondary', borderColor: 'divider' }}
            >
                {isCustomized ? t('Columns (custom)') : t('Columns')}
            </Button>
            <Menu
                anchorEl={anchor}
                open={Boolean(anchor)}
                onClose={() => setAnchor(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                transformOrigin={{ vertical: 'top', horizontal: 'right' }}
                slotProps={{ paper: { sx: { maxHeight: 440, minWidth: 260 } } }}
            >
                <Box sx={{ px: 2, pt: 1, pb: 0.5 }}>
                    <Typography variant="caption" color="text.secondary">
                        {t('Tick the columns to show. Drag column headers to reorder.')}
                    </Typography>
                </Box>
                {visibleColumns.map(renderItem)}
                {hiddenColumns.length > 0 && <Divider />}
                {hiddenColumns.map(renderItem)}
                <Divider />
                <MenuItem
                    dense
                    disabled={!isCustomized}
                    onClick={() => {
                        onReset();
                        setAnchor(null);
                    }}
                >
                    <ListItemIcon><RestartAltIcon fontSize="small" /></ListItemIcon>
                    <ListItemText primary={t('Reset to layout default')} />
                </MenuItem>
            </Menu>
        </>
    );
}

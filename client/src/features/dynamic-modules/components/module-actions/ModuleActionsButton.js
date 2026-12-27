import React, { useEffect, useState } from 'react';
import { Button, ListItemIcon, ListItemText, Menu, MenuItem } from '@mui/material';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import AutoFixHighIcon from '@mui/icons-material/AutoFixHigh';
import ModuleActionDialog from './ModuleActionDialog';
import { fetchModuleActions } from '../../api/moduleActionsApi';
import { getModuleActionIcon } from './moduleActionIcons';
import { t } from '../../../../i18n';

/**
 * Special features of a module (server/moduleActions/<module>), shown in the list toolbar to the
 * users allowed to run them: one button when the module has a single action, a menu otherwise.
 * Renders nothing when the module has none. `onCompleted` runs after an action (e.g. to reload the list).
 */
export default function ModuleActionsButton({ tableName, onCompleted }) {
    const [actions, setActions] = useState([]);
    const [menuAnchor, setMenuAnchor] = useState(null);
    const [openAction, setOpenAction] = useState(null);

    useEffect(() => {
        if (!tableName) return undefined;
        let active = true;
        fetchModuleActions(tableName)
            .then((items) => { if (active) setActions(items.filter((action) => (action.scope || 'module') === 'module')); })
            .catch(() => { if (active) setActions([]); });
        return () => { active = false; };
    }, [tableName]);

    if (actions.length === 0) return null;

    const handleOpen = (action) => {
        setMenuAnchor(null);
        setOpenAction(action);
    };

    const single = actions.length === 1 ? actions[0] : null;
    const SingleIcon = single ? getModuleActionIcon(single.icon) : null;

    return (
        <>
            {single ? (
                <Button
                    variant="outlined"
                    startIcon={<SingleIcon />}
                    onClick={() => handleOpen(single)}
                    sx={{ textTransform: 'none' }}
                    title={single.description}
                >
                    {single.name}
                </Button>
            ) : (
                <>
                    <Button
                        variant="outlined"
                        startIcon={<AutoFixHighIcon />}
                        endIcon={<KeyboardArrowDownIcon />}
                        onClick={(e) => setMenuAnchor(e.currentTarget)}
                        aria-haspopup="menu"
                        aria-expanded={Boolean(menuAnchor)}
                        sx={{ textTransform: 'none' }}
                    >
                        {t('Special Actions')}
                    </Button>
                    <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={() => setMenuAnchor(null)}>
                        {actions.map((action) => {
                            const Icon = getModuleActionIcon(action.icon);
                            return (
                                <MenuItem key={action.key} onClick={() => handleOpen(action)}>
                                    <ListItemIcon><Icon fontSize="small" /></ListItemIcon>
                                    <ListItemText>{action.name}</ListItemText>
                                </MenuItem>
                            );
                        })}
                    </Menu>
                </>
            )}

            <ModuleActionDialog
                open={Boolean(openAction)}
                tableName={tableName}
                action={openAction}
                onClose={() => setOpenAction(null)}
                onCompleted={onCompleted}
            />
        </>
    );
}

import React from 'react';
import { Drawer, List, ListItem, ListItemText, Typography, Box, Divider, ListItemButton, ListItemIcon } from '@mui/material';
import { 
    AdminPanelSettings as AdminIcon,
    Email as EmailIcon, 
    Sync as SyncIcon, 
    Settings as SettingsIcon,
    AppRegistration as ModuleMgmtIcon,
    AddCircleOutline as CreateIcon,
    EditNote as EditIcon
} from '@mui/icons-material';
import { t } from '../../i18n';

// Refactored Core utilities to fit under Admin Configuration with icons and descriptions
const adminItems = [
    { 
        id: 'EmailList', 
        get name() { return t('Email List'); }, 
        get desc() { return t('View, organize, and inspect processed emails'); }, 
        icon: <EmailIcon color="action" /> 
    },
    { 
        id: 'SettingsSync', 
        get name() { return t('Settings & Sync'); }, 
        get desc() { return t('Manage IMAP accounts and automation schedules'); }, 
        icon: <SyncIcon color="action" /> 
    }
];

function Sidebar({ activeView, setActiveView, dynamicModules = [] }) {
    return (
        <Drawer
            variant="permanent"
            sx={{
                width: 260, // Sized slightly wider to comfortably fit descriptions
                flexShrink: 0,
                [`& .MuiDrawer-paper`]: { width: 260, boxSizing: 'border-box' },
            }}
        >
            <Box p={2} textAlign="center" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1 }}>
                <AdminIcon color="primary" />
                <Typography variant="h6" color="primary" fontWeight="700">{t('Rapadura CRM')}</Typography>
            </Box>
            <Divider />
            
            {/* --- ADMIN CONFIGURATION --- */}
            <List>
                <Typography variant="caption" sx={{ px: 2, fontWeight: 700, color: 'text.secondary', letterSpacing: '0.5px' }}>
                    {t('ADMIN CONFIGURATION')}
                </Typography>
                {adminItems.map((item) => (
                    <ListItem key={item.id} disablePadding>
                        <ListItemButton
                            selected={activeView === item.id}
                            onClick={() => setActiveView(item.id)}
                            sx={{ alignItems: 'flex-start', py: 1.5 }}
                        >
                            <ListItemIcon sx={{ minWidth: 40, mt: 0.5 }}>
                                {item.icon}
                            </ListItemIcon>
                            <ListItemText 
                                primary={item.name} 
                                secondary={item.desc}
                                primaryTypographyProps={{ variant: 'body1', fontWeight: 500 }}
                                secondaryTypographyProps={{ variant: 'caption', color: 'text.secondary' }}
                            />
                        </ListItemButton>
                    </ListItem>
                ))}
            </List>
            
            <Divider sx={{ my: 1 }} />

            {/* --- MODULE MANAGEMENT --- */}
            <List>
                <Typography variant="caption" sx={{ px: 2, fontWeight: 700, color: 'text.secondary', letterSpacing: '0.5px' }}>
                    {t('MODULE MANAGEMENT')}
                </Typography>
                
                {/* Unified action option to create/edit custom layouts */}
                <ListItem disablePadding>
                    <ListItemButton
                        selected={activeView === 'CreateModule'}
                        onClick={() => setActiveView('CreateModule')}
                        sx={{ alignItems: 'flex-start', py: 1.5 }}
                    >
                        <ListItemIcon sx={{ minWidth: 40, mt: 0.5 }}>
                            <ModuleMgmtIcon color="secondary" />
                        </ListItemIcon>
                        <ListItemText 
                            primary={t('Module Builder')} 
                            secondary={t('Create a new template or modify schema models')}
                            primaryTypographyProps={{ variant: 'body1', fontWeight: 500 }}
                            secondaryTypographyProps={{ variant: 'caption', color: 'text.secondary' }}
                        />
                    </ListItemButton>
                </ListItem>
            </List>

            <Divider sx={{ my: 1 }} />

            {/* --- DYNAMIC MODULES INSTANCES --- */}
            <List>
                <Typography variant="caption" sx={{ px: 2, fontWeight: 700, color: 'text.secondary', letterSpacing: '0.5px' }}>
                    {t('ACTIVE LIVE MODULES')}
                </Typography>
                {dynamicModules.length === 0 ? (
                    <Typography variant="body2" sx={{ px: 2, py: 1, color: 'text.disabled', fontStyle: 'italic' }}>
                        {t('No live custom modules')}
                    </Typography>
                ) : (
                    dynamicModules.map((mod) => (
                        <ListItem key={mod.table_name} disablePadding>
                            <ListItemButton
                                selected={activeView === `module_${mod.table_name}`}
                                onClick={() => setActiveView(`module_${mod.table_name}`)}
                            >
                                <ListItemIcon sx={{ minWidth: 36 }}>
                                    <EditIcon sx={{ fontSize: 18, color: 'text.secondary' }} />
                                </ListItemIcon>
                                <ListItemText 
                                    primary={mod.display_name} 
                                    primaryTypographyProps={{ variant: 'body2' }}
                                />
                            </ListItemButton>
                        </ListItem>
                    ))
                )}
            </List>
        </Drawer>
    );
}

export default Sidebar;
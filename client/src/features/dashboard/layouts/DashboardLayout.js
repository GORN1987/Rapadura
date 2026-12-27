import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { 
    Box, 
    Typography, 
    Drawer, 
    List, 
    ListItem, 
    ListItemButton, 
    ListItemIcon, 
    ListItemText, 
    IconButton, 
    Divider,
    Tooltip,
    Backdrop,
    AppBar,
    Toolbar
} from '@mui/material';
import {
    Menu as MenuIcon,
    ChevronLeft as ChevronLeftIcon,
    AdminPanelSettings as AdminIcon,
    Dashboard as DashboardIcon,
    Email as EmailIcon,
    FindInPage as DocumentSearchIcon,
    Logout as LogoutIcon,
    People as PeopleIcon,
    Assessment as ReportsIcon
} from '@mui/icons-material';
import api from '../../../api';
import { getModuleIcon } from '../../../components/ui/moduleIcons';
import UserAvatarLink from '../../../components/ui/UserAvatarLink';
import useIsMobile from '../../../hooks/useIsMobile';
import { t } from '../../../i18n';

const DRAWER_WIDTH = 260;
export const COLLAPSED_DRAWER_WIDTH = 72;

const CORE_NAV_ITEMS = [
    { path: '/dashboard', get label() { return t('Dashboard Analytics'); }, icon: DashboardIcon },
    { path: '/emails', get label() { return t('Email Core List'); }, icon: EmailIcon },
    { path: '/documents', get label() { return t('Document AI Search'); }, icon: DocumentSearchIcon },
    { path: '/users', get label() { return t('User Management'); }, icon: PeopleIcon },
    { path: '/reports', get label() { return t('Reports'); }, icon: ReportsIcon },
    { path: '/admin', get label() { return t('Admin Configuration'); }, icon: AdminIcon },
];

// A nav item stays highlighted on any of its sub-pages (e.g. /admin/modules, /reports/12)
const isPathActive = (pathname, path) => pathname === path || pathname.startsWith(`${path}/`);

function DashboardLayout({ dynamicModules = [], user, children, onLogout }) {
    const [menuOpen, setMenuOpen] = useState(false);
    const { pathname } = useLocation();
    const isMobile = useIsMobile();
    // On phones the menu is a slide-out drawer that always shows its labels
    const open = isMobile || menuOpen;

    const toggleDrawer = () => {
        setMenuOpen((prev) => !prev);
    };

    const handleCloseDrawer = () => {
        setMenuOpen(false);
    };

    const handleNavItemClick = () => {
        setMenuOpen(false); // <--- Collapses the menu when an item is selected
    };

    const handleLogout = async () => {
        setMenuOpen(false); // <--- Collapses the menu when logout is clicked
        try {
            await api.post('/auth/logout');
        } catch (err) {
            console.error('Logout request failure exception:', err);
        } finally {
            localStorage.removeItem('token');
            localStorage.removeItem('auth_token');
            sessionStorage.removeItem('token');
            sessionStorage.removeItem('auth_token');
            
            if (onLogout) {
                onLogout();
            } else {
                window.location.replace('/login');
            }
        }
    };

    const renderNavItem = (path, label, IconComponent) => {
        const isSelected = isPathActive(pathname, path);
        const buttonContent = (
            <ListItem disablePadding sx={{ display: 'block', mb: 0.5 }}>
                <ListItemButton
                    component={Link}
                    to={path}
                    onClick={handleNavItemClick}
                    selected={isSelected}
                    sx={{
                        minHeight: 48,
                        justifyContent: open ? 'initial' : 'center',
                        px: 2.5,
                        borderRadius: '8px',
                        backgroundColor: isSelected ? 'sidebar.selectedBg' : 'transparent',
                        '&:hover': { backgroundColor: isSelected ? 'sidebar.selectedBg' : 'sidebar.hover' },
                        '&.Mui-selected': { backgroundColor: 'sidebar.selectedBg' },
                        '&.Mui-selected:hover': { backgroundColor: 'sidebar.selectedBg' }
                    }}
                >
                    <ListItemIcon 
                        sx={{ 
                            minWidth: 0, 
                            mr: open ? 2 : 'auto', 
                            justifyContent: 'center', 
                            color: isSelected ? 'sidebar.selectedText' : 'sidebar.text' 
                        }}
                    >
                        <IconComponent sx={{ fontSize: '1.25rem' }} />
                    </ListItemIcon>
                    <ListItemText 
                        primary={label} 
                        sx={{ 
                            opacity: open ? 1 : 0, 
                            transition: 'opacity 0.2s',
                            '& .MuiTypography-root': { 
                                fontWeight: isSelected ? '600' : '500', 
                                fontSize: '0.875rem',
                                textOverflow: 'ellipsis',
                                overflow: 'hidden',
                                whiteSpace: 'nowrap'
                            } 
                        }} 
                    />
                </ListItemButton>
            </ListItem>
        );

        return open ? (
            <React.Fragment key={path}>{buttonContent}</React.Fragment>
        ) : (
            <Tooltip key={path} title={label} placement="right" arrow>
                {buttonContent}
            </Tooltip>
        );
    };

    // System modules (users, teams) have their own pages under core navigation / admin configuration
    const filteredDynamicModules = dynamicModules.filter(
        (module) => !module.is_system && !['users', 'user_accounts', 'user_management'].includes(module.table_name)
    );

    const drawerContent = (
        <>
            <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: open ? 'space-between' : 'center', px: 2, py: 2.5 }}>
                    {open && (
                        <Typography variant="h6" component="h1" fontWeight="700" sx={{ color: 'sidebar.brand', fontSize: '1.1rem' }}>
                            {t('Rapadura CRM')}
                        </Typography>
                    )}
                    <IconButton 
                        onClick={toggleDrawer} 
                        aria-label={isMobile ? t('Close menu') : (open ? t('Collapse sidebar') : t('Expand sidebar'))}
                        sx={{ color: 'sidebar.text', '&:hover': { color: 'text.primary' } }}
                    >
                        {open ? <ChevronLeftIcon /> : <MenuIcon />}
                    </IconButton>
                </Box>

                <Divider sx={{ borderColor: 'sidebar.border' }} />

                <List sx={{ px: 1, pt: 1 }}>
                    {CORE_NAV_ITEMS.map((item) => renderNavItem(item.path, item.label, item.icon))}
                </List>

                {filteredDynamicModules.length > 0 && (
                    <>
                        <Divider sx={{ borderColor: 'sidebar.border', my: 1 }} />
                        <List sx={{ px: 1, py: 0.5 }}>
                            {open && (
                                <Typography 
                                    variant="caption" 
                                    sx={{ 
                                        px: 2, 
                                        pb: 1, 
                                        display: 'block', 
                                        fontWeight: 700, 
                                        color: 'sidebar.heading', 
                                        letterSpacing: '0.05em' 
                                    }}
                                >
                                    {t('ACTIVE LIVE MODULES')}
                                </Typography>
                            )}
                        
                            {filteredDynamicModules.map((module) => (
                                renderNavItem(`/modules/${module.table_name}`, module.display_name, getModuleIcon(module.icon))
                            ))}
                        </List>
                    </>
                )}
            </Box>

            <Box sx={{ mb: 1.5 }}>
                <Divider sx={{ borderColor: 'sidebar.border', mb: 1 }} />
                <List sx={{ px: 1 }}>
                    {(() => {
                        const logoutButton = (
                            <ListItem disablePadding sx={{ display: 'block' }}>
                                <ListItemButton
                                    onClick={handleLogout}
                                    sx={{
                                        minHeight: 48,
                                        justifyContent: open ? 'initial' : 'center',
                                        px: 2.5,
                                        borderRadius: '8px',
                                        backgroundColor: 'transparent',
                                        color: 'sidebar.danger', 
                                        '&:hover': { 
                                            backgroundColor: 'sidebar.dangerHoverBg', 
                                            color: 'sidebar.danger' 
                                        },
                                    }}
                                >
                                    <ListItemIcon sx={{ minWidth: 0, mr: open ? 2 : 'auto', justifyContent: 'center', color: 'inherit' }}>
                                        <LogoutIcon />
                                    </ListItemIcon>
                                    <ListItemText 
                                        primary={t('Sign Out')} 
                                        sx={{ opacity: open ? 1 : 0, '& .MuiTypography-root': { fontWeight: '600', fontSize: '0.875rem' } }} 
                                    />
                                </ListItemButton>
                            </ListItem>
                        );

                        return open ? logoutButton : (
                            <Tooltip title={t('Sign Out')} placement="right" arrow>
                                {logoutButton}
                            </Tooltip>
                        );
                    })()}
                </List>
            </Box>
        </>
    );

    return (
        <Box sx={{ display: 'flex', minHeight: '100vh', bgcolor: 'background.default', position: 'relative' }}>

            {/* Grayed-out overlay when the desktop sidebar is expanded (the phone drawer has its own) */}
            <Backdrop
                open={!isMobile && menuOpen}
                onClick={handleCloseDrawer}
                sx={{
                    color: '#fff',
                    zIndex: (theme) => theme.zIndex.drawer - 1,
                    backgroundColor: 'sidebar.backdrop',
                    backdropFilter: 'blur(2px)'
                }}
            />
            
            {isMobile ? (
                <Drawer
                    variant="temporary"
                    open={menuOpen}
                    onClose={handleCloseDrawer}
                    ModalProps={{ keepMounted: true }}
                    sx={{
                        '& .MuiDrawer-paper': {
                            width: Math.min(DRAWER_WIDTH + 20, 300),
                            maxWidth: '85vw',
                            backgroundColor: 'sidebar.bg',
                            color: 'sidebar.text',
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            borderRight: 1,
                            borderColor: 'sidebar.border'
                        }
                    }}
                >
                    {drawerContent}
                </Drawer>
            ) : (
                <Drawer
                    variant="permanent"
                    open={open}
                    sx={{
                        width: open ? DRAWER_WIDTH : COLLAPSED_DRAWER_WIDTH,
                        flexShrink: 0,
                        whiteSpace: 'nowrap',
                        boxSizing: 'border-box',
                        zIndex: (theme) => theme.zIndex.drawer,
                        '& .MuiDrawer-paper': {
                            width: open ? DRAWER_WIDTH : COLLAPSED_DRAWER_WIDTH,
                            transition: (theme) => theme.transitions.create('width', {
                                easing: theme.transitions.easing.sharp,
                                duration: theme.transitions.duration.enteringScreen,
                            }),
                            overflowX: 'hidden',
                            backgroundColor: 'sidebar.bg',
                            color: 'sidebar.text',
                            display: 'flex',
                            flexDirection: 'column', 
                            justifyContent: 'space-between',
                            borderRight: 1,
                            borderColor: 'sidebar.border'
                        },
                    }}
                >
                    {drawerContent}
                </Drawer>
            )}

            {/* Phones: room at the bottom, so the assistant's button never covers the last items */}
            <Box component="main" sx={{ flexGrow: 1, p: { xs: 1.5, sm: 3, md: 4 }, pt: { xs: 1.5, sm: 2 }, pb: { xs: 11, sm: 3, md: 4 }, minWidth: 0 }}>
                {isMobile ? (
                    <AppBar
                        position="sticky"
                        color="inherit"
                        elevation={0}
                        sx={{
                            top: 0,
                            mx: -1.5,
                            mt: -1.5,
                            mb: 1.5,
                            width: 'auto',
                            bgcolor: 'sidebar.bg',
                            borderBottom: 1,
                            borderColor: 'sidebar.border'
                        }}
                    >
                        <Toolbar variant="dense" sx={{ gap: 1, px: 1, minHeight: 56 }}>
                            <IconButton
                                edge="start"
                                onClick={() => setMenuOpen(true)}
                                aria-label={t('Open menu')}
                                sx={{ color: 'sidebar.text' }}
                            >
                                <MenuIcon />
                            </IconButton>
                            <Typography
                                variant="subtitle1"
                                component="div"
                                noWrap
                                sx={{ flexGrow: 1, fontWeight: 700, color: 'sidebar.brand' }}
                            >
                                {t('Rapadura CRM')}
                            </Typography>
                            <UserAvatarLink user={user} />
                        </Toolbar>
                    </AppBar>
                ) : (
                    <Box component="header" sx={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', mb: 2 }}>
                        <UserAvatarLink user={user} />
                    </Box>
                )}
                {children}
            </Box>
        </Box>
    );
}

export default DashboardLayout;
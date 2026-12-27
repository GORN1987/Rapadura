import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, CircularProgress } from '@mui/material';
import Login from './features/auth/views/Login';
import DashboardRoot from './features/dashboard/views/DashboardRoot';
import api from './api';
import { readCachedLanguage, useLanguage } from './i18n/LanguageProvider';
import { useThemeMode } from './theme/ThemeModeProvider';
import { CurrentUserContext } from './features/auth/CurrentUserContext';

function App() {
    const navigate = useNavigate();
    const [user, setUser] = useState(null);
    const [checkingSession, setCheckingSession] = useState(true);
    const { applyMode } = useThemeMode();
    const { loadLanguage, version } = useLanguage();
    // Whose texts are loaded: the captions of the modules are only served to signed-in users
    const session = checkingSession ? null : (user ? `user-${user.id}` : 'guest');
    const [loadedSession, setLoadedSession] = useState(null);
    const userLanguage = user ? (user.language || '') : null;

    // Loads the texts in the user's language before showing their screens
    useEffect(() => {
        if (!session) return undefined;
        let current = true;
        loadLanguage(userLanguage ?? readCachedLanguage())
            .catch((err) => console.error('Could not load the language of the app:', err))
            .finally(() => { if (current) setLoadedSession(session); });
        return () => { current = false; };
    }, [session, userLanguage, loadLanguage]);

    // Each user's saved theme (dark / light) is applied as soon as their session is known
    useEffect(() => {
        if (user?.theme_mode) applyMode(user.theme_mode);
    }, [user?.theme_mode, applyMode]);

    // Verify if session/token is active when page loads
    useEffect(() => {
        const checkSession = async () => {
            try {
                // Verify with backend (handles both HTTP-only cookies and Authorization headers)
                const response = await api.get('/auth/verify');
                const data = response.data;
                
                if (data.success && data.user) {
                    setUser(data.user);
                } else {
                    // Session invalid - clear local tokens
                    clearTokens();
                }
            } catch (err) {
                console.log('No active session found or token expired.');
                clearTokens();
            } finally {
                setCheckingSession(false);
            }
        };

        checkSession();
    }, []);

    const clearTokens = () => {
        localStorage.removeItem('token');
        localStorage.removeItem('auth_token');
        sessionStorage.removeItem('token');
        sessionStorage.removeItem('auth_token');
        setUser(null);
    };

    /**
     * Handles login completion whether passed:
     * 1. An object: { user: {...}, token: "..." }
     * 2. Direct user object with token in property or stored independently
     */
    const handleLoginSuccess = (payload) => {
        if (!payload) return;

        const token = payload.token || payload.auth_token;
        if (token) {
            localStorage.setItem('token', token);
            localStorage.setItem('auth_token', token);
        }

        const userData = payload.user || payload;
        setUser(userData);
    };

    const handleLogout = async () => {
        try {
            await api.post('/auth/logout');
        } catch (err) {
            console.error('Logout request error:', err);
        } finally {
            clearTokens();
            navigate('/login', { replace: true });
        }
    };

    // Fullscreen loader while validating the current session and loading its texts
    if (checkingSession || loadedSession !== session) {
        return (
            <Box sx={{ display: 'flex', minHeight: '100vh', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.default' }}>
                <CircularProgress />
            </Box>
        );
    }

    // Dynamic Redirection Rule
    return user ? (
        <CurrentUserContext.Provider value={user}>
            {/* A new version of the texts starts the screens again, so nothing stays in the old language */}
            <DashboardRoot key={version} user={user} onLogout={handleLogout} />
        </CurrentUserContext.Provider>
    ) : (
        <Login key={version} onLoginSuccess={handleLoginSuccess} />
    );
}

export default App;
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { createAppTheme, DEFAULT_THEME_MODE, THEME_MODES } from './appTheme';
import { useLanguage } from '../i18n/LanguageProvider';
import api from '../api';

/*
 * Holds the active theme mode ("dark" / "light"). The signed-in user's choice is saved on their user
 * record; the last mode is also cached in the browser so the login screen and first paint match it.
 */

const STORAGE_KEY = 'themeMode';

const readCachedMode = () => {
    try {
        const cached = localStorage.getItem(STORAGE_KEY);
        return THEME_MODES.includes(cached) ? cached : DEFAULT_THEME_MODE;
    } catch (e) {
        return DEFAULT_THEME_MODE;
    }
};

const cacheMode = (mode) => {
    try {
        localStorage.setItem(STORAGE_KEY, mode);
    } catch (e) {
        // Storage unavailable: the login screen just uses the default mode
    }
};

const ThemeModeContext = createContext({ mode: DEFAULT_THEME_MODE, applyMode: () => {}, saveMode: async () => {} });

export function ThemeModeProvider({ children }) {
    const [mode, setMode] = useState(readCachedMode);
    const { language } = useLanguage();

    // Shows `nextMode` without saving it to the server (e.g. the mode loaded with the user's session)
    const applyMode = useCallback((nextMode) => {
        const valid = THEME_MODES.includes(nextMode) ? nextMode : DEFAULT_THEME_MODE;
        setMode(valid);
        cacheMode(valid);
    }, []);

    // Shows `nextMode` and saves it as the signed-in user's preference
    const saveMode = useCallback(async (nextMode) => {
        const previous = mode;
        applyMode(nextMode);
        try {
            await api.put('/auth/preferences', { themeMode: nextMode });
        } catch (err) {
            applyMode(previous);
            throw err;
        }
    }, [mode, applyMode]);

    const theme = useMemo(() => createAppTheme(mode, language), [mode, language]);
    const value = useMemo(() => ({ mode, applyMode, saveMode }), [mode, applyMode, saveMode]);

    return (
        <ThemeModeContext.Provider value={value}>
            <ThemeProvider theme={theme}>
                <CssBaseline />
                {children}
            </ThemeProvider>
        </ThemeModeContext.Provider>
    );
}

export const useThemeMode = () => useContext(ThemeModeContext);

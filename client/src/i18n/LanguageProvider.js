import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import api from '../api';
import { setMessages } from './index';

/*
 * Holds the language of the app: the user's own choice (Preferences tab) or, without one, the system
 * language set by an admin. The choice is cached in the browser so the login screen matches it.
 */

const STORAGE_KEY = 'language';

export const readCachedLanguage = () => {
    try {
        return localStorage.getItem(STORAGE_KEY) || '';
    } catch (e) {
        return '';
    }
};

const cacheLanguage = (language) => {
    try {
        localStorage.setItem(STORAGE_KEY, language);
    } catch (e) {
        // Storage unavailable: the login screen just uses the system language
    }
};

// `userLanguage` is empty while following the system language; `version` changes with the texts
const INITIAL = { language: 'en', systemLanguage: 'en', userLanguage: '', languages: [], version: 0 };

const LanguageContext = createContext({ ...INITIAL, loadLanguage: async () => {}, saveLanguage: async () => {}, refresh: async () => {} });

export function LanguageProvider({ children }) {
    const [state, setState] = useState(INITIAL);

    // Shows the app in `userLanguage` (empty = system language) without saving the choice
    const loadLanguage = useCallback(async (userLanguage) => {
        const { data } = await api.get('/i18n', { params: { language: userLanguage || '' } });
        setMessages(data.language, data.messages);
        document.documentElement.lang = data.language;
        cacheLanguage(userLanguage || '');
        setState((previous) => ({
            language: data.language,
            systemLanguage: data.systemLanguage,
            languages: data.languages,
            userLanguage: userLanguage || '',
            version: previous.version + 1
        }));
    }, []);

    // Saves the signed-in user's choice and shows the app in it
    const saveLanguage = useCallback(async (userLanguage) => {
        await api.put('/auth/preferences', { language: userLanguage || null });
        await loadLanguage(userLanguage);
    }, [loadLanguage]);

    // Loads the texts again, e.g. after an admin changed captions or the system language
    const refresh = useCallback(() => loadLanguage(state.userLanguage), [loadLanguage, state.userLanguage]);

    const value = useMemo(() => ({ ...state, loadLanguage, saveLanguage, refresh }), [state, loadLanguage, saveLanguage, refresh]);

    return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export const useLanguage = () => useContext(LanguageContext);

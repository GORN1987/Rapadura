import api from '../../../api';

// [{ key, group, context, source, standard, custom }]
export const fetchCaptions = async (language) => (await api.get(`/i18n/captions/${language}`)).data.captions;

// captions: { key: text }, an empty text goes back to the standard caption
export const saveCaptions = (language, captions) => api.put(`/i18n/captions/${language}`, { captions });

export const saveSystemLanguage = (language) => api.put('/i18n/system-language', { language });

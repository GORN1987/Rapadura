
import axios from 'axios';
import { getLanguage } from '../i18n';

// The server's API address is set at build time (REACT_APP_API_URL, e.g. https://<app>.azurewebsites.net/api)
const api = axios.create({
    baseURL: process.env.REACT_APP_API_URL || 'http://localhost:5000/api',
    withCredentials: true // Ensures cookies are sent if using cookies
});

// Request Interceptor: Attach JWT from localStorage and the language of the app
api.interceptors.request.use(
    (config) => {
        const token = localStorage.getItem('token');
        if (token) {
            config.headers.Authorization = `Bearer ${token}`;
        }
        config.headers['X-Language'] = getLanguage();
        return config;
    },
    (error) => Promise.reject(error)
);

export default api;
import React, { useState, useEffect } from 'react';
import { Container, Paper, TextField, Button, Typography, Box, Alert, Divider } from '@mui/material';
import api from '../../../api';
import { getLanguage, rich, t } from '../../../i18n';

function Login({ onLoginSuccess }) {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    // Temporary password just generated for the root admin (shown once)
    const [temporaryPassword, setTemporaryPassword] = useState('');
    // Set when the password is temporary: the form asks for a new one
    const [changingPassword, setChangingPassword] = useState(false);
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');

    // Google SSO Handler
    const handleGoogleLogin = async (googleResponse) => {
        setError('');
        setLoading(true);
        try {
            // Send the identity token to your backend API
            const response = await api.post('/auth/google-login', {
                token: googleResponse.credential
            });
            
            if (response.data.success) {
                onLoginSuccess({
                    user: response.data.user,
                    token: response.data.token
                });
            }
        } catch (err) {
            setError(err.response?.data?.message || t('Google Authentication failed.'));
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        /* global google */
        if (typeof google !== 'undefined') {
            google.accounts.id.initialize({
                // Replace with your actual Google Cloud Console Client ID
                client_id: "260219835326-m7pgajevjiaedl1pac82sqnc4l1rafsm.apps.googleusercontent.com",
                callback: handleGoogleLogin
            });

            google.accounts.id.renderButton(
                document.getElementById("googleSignInButton"),
                { theme: "outline", size: "large", width: "100%", locale: getLanguage() }
            );
        }
    }, []);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setLoading(true);

        try {
            const response = await api.post('/auth/login', { email, password });
            const data = response.data;

            if (data.rootAdminCreated) {
                setTemporaryPassword(data.temporaryPassword);
                setPassword('');
            } else if (data.success) {
                // Pass both user and token to App.js handler
                onLoginSuccess({
                    user: data.user,
                    token: data.token
                });
            } else {
                setError(data.message || t('Login failed.'));
            }
        } catch (err) {
            if (err.response?.data?.passwordChangeRequired) {
                setChangingPassword(true);
            } else {
                setError(err.response?.data?.message || t('Invalid credentials or server error.'));
            }
        } finally {
            setLoading(false);
        }
    };

    const handleChangePassword = async (e) => {
        e.preventDefault();
        setError('');
        if (newPassword.length < 8) return setError(t('The new password must have at least 8 characters.'));
        if (newPassword !== confirmPassword) return setError(t('The two new passwords do not match.'));

        setLoading(true);
        try {
            const response = await api.post('/auth/change-password', { email, password, newPassword });
            onLoginSuccess({ user: response.data.user, token: response.data.token });
        } catch (err) {
            setError(err.response?.data?.message || t('Failed to change the password.'));
        } finally {
            setLoading(false);
        }
    };

    const cancelPasswordChange = () => {
        setChangingPassword(false);
        setPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setError('');
    };

    return (
        <Container component="main" maxWidth="xs">
            <Box sx={{ marginTop: { xs: 3, sm: 8 }, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                <Paper elevation={3} sx={{ padding: { xs: 2.5, sm: 4 }, display: 'flex', flexDirection: 'column', width: '100%' }}>
                    <Typography component="h1" variant="h5" align="center" fontWeight="700" sx={{ color: 'primary.main' }}>
                        {t('Rapadura CRM')}
                    </Typography>
                    <Typography variant="subtitle1" align="center" color="text.secondary" gutterBottom>
                        {t('Single Sign-On Login')}
                    </Typography>
                    
                    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

                    {temporaryPassword && !changingPassword && (
                        <Alert severity="info" sx={{ mb: 2 }}>
                            {rich('The root admin account was created. Your temporary password is {password}. Copy it now: it is shown only once. Sign in with it to choose your own password.', {
                                password: <Box component="code" sx={{ fontWeight: 700, userSelect: 'all' }}>{temporaryPassword}</Box>
                            })}
                        </Alert>
                    )}

                    {changingPassword ? (
                        <Box component="form" onSubmit={handleChangePassword} noValidate>
                            <Alert severity="warning" sx={{ mb: 1 }}>
                                {t('Your password is temporary. Choose a new password to continue.')}
                            </Alert>
                            <TextField
                                margin="normal"
                                required
                                fullWidth
                                label={t('New Password')}
                                type="password"
                                autoComplete="new-password"
                                helperText={t('At least 8 characters')}
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                            />
                            <TextField
                                margin="normal"
                                required
                                fullWidth
                                label={t('Confirm New Password')}
                                type="password"
                                autoComplete="new-password"
                                value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                            />
                            <Button type="submit" fullWidth variant="contained" disabled={loading} sx={{ mt: 3, mb: 1 }}>
                                {loading ? t('Saving...') : t('Set Password and Sign In')}
                            </Button>
                            <Button fullWidth onClick={cancelPasswordChange} disabled={loading}>
                                {t('Back to Sign In')}
                            </Button>
                        </Box>
                    ) : null}

                    {/* Hidden (not unmounted) while changing the password: Google draws its button once */}
                    <Box sx={{ display: changingPassword ? 'none' : 'block' }}>
                    {/* Render standard Google Sign In Button */}
                    <Box id="googleSignInButton" sx={{ mb: 2, mt: 1 }} />

                    <Divider sx={{ my: 2 }}>{t('OR')}</Divider>

                    <Box component="form" onSubmit={handleSubmit} noValidate>
                        <TextField
                            margin="normal"
                            required
                            fullWidth
                            label={t('Email Address')}
                            autoComplete="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                        />
                        <TextField
                            margin="normal"
                            required
                            fullWidth
                            label={t('Password')}
                            type="password"
                            autoComplete="current-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                        />
                        <Button
                            type="submit"
                            fullWidth
                            variant="contained"
                            disabled={loading}
                            sx={{ mt: 3, mb: 2 }}
                        >
                            {loading ? t('Verifying...') : t('Sign In')}
                        </Button>
                    </Box>
                    </Box>
                </Paper>
            </Box>
        </Container>
    );
}

export default Login;
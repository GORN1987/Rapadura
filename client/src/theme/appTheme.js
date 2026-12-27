import { createTheme, responsiveFontSizes } from '@mui/material/styles';
import { enUS, esES, ptBR } from '@mui/material/locale';

/*
 * App themes. Each user picks "dark" or "light" in their profile (Preferences tab).
 *
 * Besides the standard MUI palette, components can use these palette paths in `sx`:
 *   surface.subtle / surface.muted  - panel headers, table headers, read-only field backgrounds
 *   accent.soft / accent.softer     - light brand-blue highlights (selected / hover)
 *   sidebar.*                       - the app navigation drawer
 * Screens styled with plain inline styles use the CSS variables set below (--app-*).
 */

export const THEME_MODES = ['dark', 'light'];
export const DEFAULT_THEME_MODE = 'dark';

// Texts of the MUI components, e.g. table pagination
const MUI_LOCALES = { en: enUS, es: esES, pt: ptBR };

const PALETTES = {
    light: {
        primary: { main: '#0284c7', dark: '#0369a1', light: '#38bdf8', contrastText: '#ffffff' },
        background: { default: '#f9fafb', paper: '#ffffff' },
        divider: '#e2e8f0',
        text: { primary: '#111827', secondary: '#64748b' },
        surface: { subtle: '#f8fafc', muted: '#f1f5f9' },
        accent: { soft: '#e0f2fe', softer: '#f0f9ff' },
        sidebar: {
            bg: '#ffffff',
            border: '#e5e7eb',
            text: '#4b5563',
            heading: '#6b7280',
            hover: '#f3f4f6',
            selectedBg: '#0284c7',
            selectedText: '#ffffff',
            brand: '#0284c7',
            danger: '#dc2626',
            dangerHoverBg: '#fee2e2',
            backdrop: 'rgba(15, 23, 42, 0.35)'
        }
    },
    dark: {
        primary: { main: '#38bdf8', dark: '#0ea5e9', light: '#7dd3fc', contrastText: '#0f172a' },
        background: { default: '#0f172a', paper: '#1e293b' },
        divider: 'rgba(148, 163, 184, 0.22)',
        text: { primary: '#e2e8f0', secondary: '#94a3b8' },
        surface: { subtle: '#172033', muted: '#233046' },
        accent: { soft: 'rgba(56, 189, 248, 0.18)', softer: 'rgba(56, 189, 248, 0.08)' },
        sidebar: {
            bg: '#111827',
            border: '#1f2937',
            text: '#9ca3af',
            heading: '#6b7280',
            hover: '#1f2937',
            selectedBg: '#0284c7',
            selectedText: '#ffffff',
            brand: '#38bdf8',
            danger: '#f87171',
            dangerHoverBg: '#3b0712',
            backdrop: 'rgba(0, 0, 0, 0.5)'
        }
    }
};

export const createAppTheme = (requestedMode, language) => {
    const mode = THEME_MODES.includes(requestedMode) ? requestedMode : DEFAULT_THEME_MODE;
    const palette = PALETTES[mode];

    const baseTheme = createTheme({ palette: { mode, ...palette } }, MUI_LOCALES[language] || enUS);
    const phone = baseTheme.breakpoints.down('sm');

    // Headings shrink on small screens
    return responsiveFontSizes(createTheme(baseTheme, {
        components: {
            // Long tab rows scroll sideways instead of overflowing the screen
            MuiTabs: {
                defaultProps: { variant: 'scrollable', scrollButtons: 'auto', allowScrollButtonsMobile: true }
            },
            // Dialogs keep a small margin on phones instead of the 32px desktop gutter
            MuiDialog: {
                styleOverrides: {
                    paper: {
                        [phone]: {
                            margin: baseTheme.spacing(1.5),
                            width: `calc(100% - ${baseTheme.spacing(3)})`,
                            maxWidth: `calc(100% - ${baseTheme.spacing(3)}) !important`,
                            maxHeight: `calc(100% - ${baseTheme.spacing(3)})`
                        }
                    }
                }
            },
            MuiDialogContent: {
                styleOverrides: { root: { [phone]: { padding: baseTheme.spacing(1.5, 2) } } }
            },
            // Pagination controls wrap onto two lines on narrow screens
            MuiTablePagination: {
                styleOverrides: {
                    toolbar: { flexWrap: 'wrap', [phone]: { paddingLeft: baseTheme.spacing(1), justifyContent: 'flex-end' } },
                    spacer: { [phone]: { display: 'none' } },
                    selectLabel: { [phone]: { margin: 0 } },
                    displayedRows: { [phone]: { margin: 0 } }
                }
            },
            MuiCssBaseline: {
                styleOverrides: {
                    ':root': {
                        colorScheme: mode,
                        '--app-bg': palette.background.default,
                        '--app-paper': palette.background.paper,
                        '--app-subtle': palette.surface.subtle,
                        '--app-divider': palette.divider,
                        '--app-text': palette.text.primary,
                        '--app-text-secondary': palette.text.secondary,
                        '--app-primary': palette.primary.main,
                        '--app-primary-contrast': palette.primary.contrastText
                    }
                }
            },
            // Dark mode would otherwise tint papers with an elevation gradient
            MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } }
        }
    }));
};

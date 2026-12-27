import { t } from '../i18n';

/*
 * Shows the messages of the workflows that ran when a record was saved (the save response's
 * workflowMessages): toasts are combined into one, dialogs are shown one after another.
 */
const SEVERITY_RANK = { success: 0, info: 1, warning: 2, error: 3 };
const DEFAULT_TITLES = { get success() { return t('Done'); }, get info() { return t('Notice'); }, get warning() { return t('Warning'); }, get error() { return t('Error'); } };

export const showWorkflowMessages = async (dialogs, messages) => {
    if (!Array.isArray(messages) || !messages.length) return;

    const toasts = messages.filter((message) => message.display !== 'dialog');
    if (toasts.length) {
        const severity = toasts.reduce(
            (worst, message) => (SEVERITY_RANK[message.severity] > SEVERITY_RANK[worst] ? message.severity : worst),
            toasts[0].severity || 'info'
        );
        dialogs.notify(toasts.map((message) => message.message).join('\n'), severity);
    }

    for (const message of messages.filter((item) => item.display === 'dialog')) {
        // eslint-disable-next-line no-await-in-loop
        await dialogs.alert({
            title: message.title || DEFAULT_TITLES[message.severity] || t('Notice'),
            message: message.message,
            tone: message.severity || 'info'
        });
    }
};

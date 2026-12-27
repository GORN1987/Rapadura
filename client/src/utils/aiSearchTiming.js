import { t } from '../i18n';

// Timing of an AI search (durationSeconds comes from the server: start to end, or to now while running)

// 45s · 3m 12s · 1h 04m
export const formatDuration = (seconds) => {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
    return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
};

// Average seconds per item read so far (includes loading the model), or null before the first one
export const secondsPerItem = (search) => (
    search?.durationSeconds != null && search.processed > 0 ? search.durationSeconds / search.processed : null
);

const formatPerItem = (seconds) => (seconds < 10 ? `${seconds.toFixed(1)}s` : formatDuration(seconds));

/**
 * "took 3m 12s · 4.1s per email" for a finished search, "1m 03s elapsed · 4.1s per email · ~5m 20s left"
 * while it runs; '' when there is nothing to tell yet. `noun` is the singular of what is read.
 */
export const timingText = (search, noun) => {
    if (search?.durationSeconds == null) return '';
    const running = search.status === 'running';
    const perItem = secondsPerItem(search);
    const parts = [running ? t('{durationSeconds} elapsed', { durationSeconds: formatDuration(search.durationSeconds) }) : t('took {duration}', { duration: formatDuration(search.durationSeconds) })];
    if (perItem != null) parts.push(noun === 'email'
        ? t('{perItem} per email', { perItem: formatPerItem(perItem) })
        : t('{perItem} per document', { perItem: formatPerItem(perItem) }));
    if (running && perItem != null && search.total > search.processed) {
        parts.push(t('~{duration} left', { duration: formatDuration(perItem * (search.total - search.processed)) }));
    }
    return parts.join(' · ');
};

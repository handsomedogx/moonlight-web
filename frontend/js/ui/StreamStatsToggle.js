import { t } from '../i18n/i18n.js';
import { Icons } from './icons.js';

const SETTINGS_KEY = 'mw-streaming-settings';
export const DEFAULT_STATS_VISIBLE = true;

export function performanceStatsEnabled(settings = {}) {
    return typeof settings?.show_performance_stats === 'boolean'
        ? settings.show_performance_stats
        : DEFAULT_STATS_VISIBLE;
}

// Settings saves must preserve the latest choice made by the stream button.
export function storedStatsVisibility(fallback = DEFAULT_STATS_VISIBLE) {
    try {
        const settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
        if (typeof settings?.show_performance_stats === 'boolean')
            return settings.show_performance_stats;
    } catch {
        // A blocked or malformed store still leaves a usable default.
    }
    return fallback;
}

export function rememberStatsVisibility(shown) {
    try {
        const settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return;
        settings.show_performance_stats = shown;
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
        // Display controls keep working when browser storage is unavailable.
    }
}

export function createStreamStatsToggle(shown, onToggle, { fullscreen = false } = {}) {
    const button = document.createElement('button');
    button.type = 'button';
    if (fullscreen) {
        button.className = 'stream-fs-stats';
        button.innerHTML = Icons.stats;
    } else {
        button.id = 'btn-stream-stats';
        button.className = 'btn btn-secondary stream-stats-btn stream-ctl-prestart';
        button.textContent = t('stream.remoteStats');
    }
    button.title = t('settings.showPerfStats');
    button.setAttribute('aria-label', t('stream.remoteStats'));
    button.setAttribute('aria-controls', 'stream-stats-overlay');
    button.setAttribute('aria-pressed', String(shown));
    button.onclick = onToggle;
    return button;
}

export function networkRttLabel(stats, scale = 1) {
    if (!stats || !(stats.count > 0) || !Number.isFinite(stats.avg) || stats.avg < 0) return '–';
    return (stats.avg * scale).toFixed(1) + ' ms';
}

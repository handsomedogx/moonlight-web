import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsView } from '../js/ui/SettingsView.js';
import { BackendClient } from '../js/api/BackendClient.js';
import {
    DEFAULT_STATS_VISIBLE,
    performanceStatsEnabled,
    rememberStatsVisibility,
    storedStatsVisibility,
} from '../js/ui/StreamStatsToggle.js';

vi.mock('../js/api/BackendClient.js', () => ({
    BackendClient: {
        getAuthStatus: vi.fn(async () => ({ is_localhost: false })),
        getStreamingSettings: vi.fn(async () => ({})),
        saveStreamingSettings: vi.fn(async () => ({})),
    },
}));
vi.mock('../js/ui/Toast.js', () => ({ Toast: { success: vi.fn() } }));
const key = 'mw-streaming-settings';
const make = () => new SettingsView(document.createElement('div'), () => {});
afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
});

describe('settings preserve the stream statistics choice', () => {
    it('uses one default in the resolver, settings initialization, and missing settings', async () => {
        const v = make();
        expect(v._showPerformanceStats).toBe(DEFAULT_STATS_VISIBLE);
        v._applySettings({});
        await v._saveToStorage();
        expect(storedStatsVisibility()).toBe(performanceStatsEnabled());
    });
    it.each([true, false])(
        'saving another setting preserves the latest stream choice: %s',
        async (shown) => {
            const v = make();
            v._applySettings({ show_performance_stats: !shown });
            rememberStatsVisibility(shown);
            v._streamFps = 120;
            await v._saveToStorage();
            const saved = JSON.parse(localStorage.getItem(key));
            expect(saved.show_performance_stats).toBe(shown);
            expect(saved.stream_fps).toBe(120);
        },
    );
    it('respects an explicit server default on the first settings visit', async () => {
        BackendClient.getStreamingSettings.mockResolvedValueOnce({ show_performance_stats: false });
        const v = make();
        await v._loadState();
        expect(storedStatsVisibility()).toBe(false);
    });
    it('reset applies the shared default even after a hidden choice', async () => {
        rememberStatsVisibility(false);
        const v = make();
        v.render = vi.fn();
        v.bindEvents = vi.fn();
        await v._resetDefaults();
        expect(storedStatsVisibility()).toBe(DEFAULT_STATS_VISIBLE);
    });
    it('uses the fallback for malformed or inaccessible storage', () => {
        localStorage.setItem(key, '{broken');
        expect(storedStatsVisibility(false)).toBe(false);
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('Denied');
        });
        expect(storedStatsVisibility()).toBe(DEFAULT_STATS_VISIBLE);
    });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { StreamView } from '../js/ui/StreamView.js';
import {
    createStreamStatsToggle,
    networkRttLabel,
    performanceStatsEnabled,
    rememberStatsVisibility,
} from '../js/ui/StreamStatsToggle.js';

const KEY = 'mw-streaming-settings';

afterEach(() => {
    localStorage.removeItem(KEY);
    vi.restoreAllMocks();
});

describe('stream statistics visibility', () => {
    it('adopts the latest visibility choice when a standby stream becomes live', () => {
        for (const shown of [true, false]) {
            rememberStatsVisibility(shown);
            const v = {
                _standby: true,
                _showPerfStats: !shown,
                _firstFrameRendered: true,
                _rootEl: document.createElement('div'),
                _overlayEl: document.createElement('div'),
                _statsToggleBtn: createStreamStatsToggle(!shown, () => {}),
            };
            for (const method of [
                '_revealStreamControls',
                '_acquireWakeLock',
                'bindEvents',
                '_applyVolume',
                '_hideStartupOverlay',
                '_positionStatsOverlay',
            ])
                v[method] = vi.fn();
            StreamView.prototype.activate.call(v);
            expect(v._showPerfStats).toBe(shown);
            expect(v._statsToggleBtn.getAttribute('aria-pressed')).toBe(String(shown));
            expect(v._overlayEl.style.display).toBe(shown ? '' : 'none');
        }
    });
    it('reveals the header control when the stream receives its first frame', () => {
        const button = createStreamStatsToggle(true, () => {});
        const root = document.createElement('div');
        root.appendChild(button);
        const view = { _rootEl: root, _statsToggleBtn: button };
        for (const method of [
            '_mountGamepadButton',
            '_mountTouchPad',
            '_syncFullscreenControls',
            '_mountMicButton',
            '_mountShareMenu',
            '_mountGuestPresence',
            '_mountSupportButton',
        ]) {
            view[method] = vi.fn();
        }
        StreamView.prototype._revealStreamControls.call(view);
        expect(button.classList.contains('stream-ctl-prestart')).toBe(false);
    });

    it('shows statistics on a first visit while respecting an explicit choice to hide them', () => {
        expect(performanceStatsEnabled()).toBe(true);
        expect(performanceStatsEnabled({ show_performance_stats: true })).toBe(true);
        expect(performanceStatsEnabled({ show_performance_stats: false })).toBe(false);
    });

    it('opens, closes and reopens from the header, persisting only the visibility choice', () => {
        localStorage.setItem(KEY, JSON.stringify({ bitrate: 10000, transport_mode: 'auto' }));
        const overlay = document.createElement('div');
        const view = {
            _overlayEl: overlay,
            _showPerfStats: false,
            _statsClosed: false,
            _firstFrameRendered: true,
            _positionStatsOverlay: vi.fn(),
            _updateOverlay: vi.fn(),
            _closeOverlayEl: StreamView.prototype._closeOverlayEl,
        };
        view._statsToggleBtn = createStreamStatsToggle(false, () =>
            StreamView.prototype._toggleStatsFromMenu.call(view),
        );
        expect(view._statsToggleBtn.getAttribute('aria-controls')).toBe('stream-stats-overlay');
        for (const shown of [true, false, true]) {
            view._statsToggleBtn.click();
            expect(view._statsToggleBtn.getAttribute('aria-pressed')).toBe(String(shown));
            expect(overlay.style.display).toBe(shown ? '' : 'none');
            expect(JSON.parse(localStorage.getItem(KEY))).toEqual({
                bitrate: 10000,
                transport_mode: 'auto',
                show_performance_stats: shown,
            });
        }
        view._closeOverlayEl(overlay);
        expect(view._statsToggleBtn.getAttribute('aria-pressed')).toBe('false');
        expect(JSON.parse(localStorage.getItem(KEY)).show_performance_stats).toBe(false);
    });

    it('keeps display controls usable without overwriting malformed browser settings', () => {
        localStorage.setItem(KEY, '{broken');
        expect(() => rememberStatsVisibility(true)).not.toThrow();
        expect(localStorage.getItem(KEY)).toBe('{broken');
        localStorage.setItem(KEY, '{}');
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('Storage unavailable');
        });
        expect(() => rememberStatsVisibility(false)).not.toThrow();
    });
});

describe('network RTT is distinct from frame latency', () => {
    it('shows unavailable measurements as a dash rather than a fabricated zero', () => {
        for (const stats of [
            null,
            { count: 0, avg: 0 },
            { count: 1, avg: NaN },
            { count: 1, avg: -1 },
        ]) {
            expect(networkRttLabel(stats)).toBe('–');
        }
    });

    it('uses measured WSS round trips and converts the media one-way estimate back to RTT', () => {
        expect(networkRttLabel({ count: 3, avg: 8.25 })).toBe('8.3 ms');
        expect(networkRttLabel({ count: 3, avg: 4.125 }, 2)).toBe('8.3 ms');
    });
});

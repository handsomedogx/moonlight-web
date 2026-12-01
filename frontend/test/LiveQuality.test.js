import { afterEach, describe, expect, it, vi } from 'vitest';
import { MoonlightApp } from '../js/app.js';
import { BackendClient } from '../js/api/BackendClient.js';
import { resetStreamLimits, setStreamLimits } from '../js/util/StreamLimits.js';

function app(native = true) {
    const view = {
        _nativeHost: native,
        _firstFrameRendered: true,
        currentFrameHeight: () => 1080,
        sendClientBitrate: vi.fn(),
        hasActiveShare: () => false,
        captureViewState: () => ({ zoom: 1.5 }),
        quit: vi.fn().mockResolvedValue(undefined),
    };
    const a = {
        ...MoonlightApp,
        streamView: view,
        _nav: { overlay: 'streaming' },
        _lastStreamingSettings: {
            stream_resolution: 'fixed',
            stream_height: 1080,
            stream_aspect: '16:9',
            stream_fps: 60,
            stream_bitrate: 20000,
            stream_bitrate_auto: false,
            video_codec: 'h264',
        },
        _lastStreamHost: { uuid: 'host', backendType: native ? 'native' : 'sunshine' },
        _lastStreamApp: { id: 1 },
        _lastStreamNative: native,
        _fpsAuto: false,
        _degradeOverrides: {},
        _degradeLevel: 0,
        _sizeFollowsScreen: false,
        _originalStreamHeight: 1080,
        _manualQuality: null,
        _standbyView: null,
        _standbyLaunching: false,
        _relaunching: false,
        _startupAborted: false,
        _autoCeiling: null,
        _activeSlot: 0,
        _transportIndex: 0,
        _viewerOnLan: false,
        _qualityRelaunch: vi.fn().mockResolvedValue(undefined),
        _relaunchTransport: vi.fn().mockResolvedValue(undefined),
        _armUpgradeTimer: vi.fn(),
        _adoptNativeFormat: vi.fn(),
    };
    a._noteLiveQuality();
    return a;
}

afterEach(() => {
    localStorage.clear();
    resetStreamLimits();
    vi.restoreAllMocks();
});

describe('changing quality in a running stream', () => {
    it('does not mount a late legacy launch after the user has left the stream', async () => {
        const a = app(false);
        a._dualSupported = false;
        a._qualityRelaunch = MoonlightApp._qualityRelaunch;
        a._relaunchTransport = MoonlightApp._relaunchTransport;
        a.streamView.captureLastFrameAsync = vi.fn().mockResolvedValue(null);
        a._showRelaunchLoader = vi.fn();
        a._startStreamView = vi.fn();
        let answer;
        const launch = vi.spyOn(BackendClient, 'launchApp').mockImplementation(
            () =>
                new Promise((resolve) => {
                    answer = resolve;
                }),
        );
        const quit = vi.spyOn(BackendClient, 'quitApp').mockResolvedValue({});
        const done = a._applyStreamQuality(a.streamView, {
            ...a._getStreamQuality(),
            resolution: '720',
        });
        const rejected = expect(done).rejects.toThrow();
        await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
        a._nav.overlay = null;
        a._finishStreamQuality(false);
        answer({ status: 'streaming' });
        await rejected;
        await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
        expect(a._startStreamView).not.toHaveBeenCalled();
        expect(a._lastStreamingSettings.stream_height).toBe(1080);
    });
    it('changes a native bitrate without restarting and preserves unrelated preferences', async () => {
        const a = app();
        localStorage.setItem(
            'mw-streaming-settings',
            JSON.stringify({ show_performance_stats: false, invert_wheel: true }),
        );
        await a._applyStreamQuality(a.streamView, { ...a._getStreamQuality(), bitrateMbps: 35 });
        expect(a.streamView.sendClientBitrate).toHaveBeenCalledWith(35000);
        expect(a._qualityRelaunch).not.toHaveBeenCalled();
        expect(a._lastStreamingSettings.stream_bitrate).toBe(35000);
        expect(JSON.parse(localStorage.getItem('mw-streaming-settings'))).toMatchObject({
            show_performance_stats: false,
            invert_wheel: true,
            stream_bitrate: 35000,
        });
    });

    it('restores automatic bitrate from the active frame without reconnecting a native host', async () => {
        const a = app();
        a._autoBitrateFor = vi.fn(() => 27000);
        await a._applyStreamQuality(a.streamView, { ...a._getStreamQuality(), bitrateAuto: true });
        expect(a.streamView.sendClientBitrate).toHaveBeenCalledWith(27000);
        expect(a._lastStreamingSettings.stream_bitrate_auto).toBe(true);
        expect(a._qualityRelaunch).not.toHaveBeenCalled();
    });

    it('waits for a successful first frame before saving a GameStream bitrate', async () => {
        const a = app(false);
        const done = a._applyStreamQuality(a.streamView, {
            ...a._getStreamQuality(),
            bitrateMbps: 15,
        });
        expect(a._qualityRelaunch).toHaveBeenCalledOnce();
        expect(a.streamView.sendClientBitrate).not.toHaveBeenCalled();
        expect(localStorage.getItem('mw-streaming-settings')).toBeNull();
        a._finishStreamQuality(true);
        await done;
        expect(JSON.parse(localStorage.getItem('mw-streaming-settings')).stream_bitrate).toBe(
            15000,
        );
    });

    it('resolves size and frame rate and rejects duplicate applies during a switch', async () => {
        const a = app();
        const next = { ...a._getStreamQuality(), resolution: '720', fps: 120, bitrateAuto: true };
        const done = a._applyStreamQuality(a.streamView, next);
        expect(a._lastStreamingSettings).toMatchObject({
            stream_resolution: 'fixed',
            stream_height: 720,
            stream_fps: 120,
        });
        await expect(a._applyStreamQuality(a.streamView, next)).rejects.toThrow();
        expect(a._qualityRelaunch).toHaveBeenCalledOnce();
        a._finishStreamQuality(true);
        await done;
    });

    it('restores previous settings and flags when a standby fails without changing the live view', async () => {
        const a = app();
        const original = { ...a._lastStreamingSettings };
        const view = a.streamView;
        const done = a._applyStreamQuality(view, {
            ...a._getStreamQuality(),
            resolution: 'auto',
            fps: 0,
        });
        const rejected = expect(done).rejects.toThrow();
        a._failStreamQuality();
        await rejected;
        expect(a._lastStreamingSettings).toEqual(original);
        expect(a._fpsAuto).toBe(false);
        expect(a._sizeFollowsScreen).toBe(false);
        expect(a.streamView).toBe(view);
        expect(a._relaunchTransport).not.toHaveBeenCalled();
        expect(localStorage.getItem('mw-streaming-settings')).toBeNull();
    });

    it('reconnects with the previous configuration after a legacy switch fails', async () => {
        const a = app(false);
        const done = a._applyStreamQuality(a.streamView, {
            ...a._getStreamQuality(),
            resolution: '720',
        });
        const rejected = expect(done).rejects.toThrow();
        a.streamView = null;
        a._onTransportFailed('launch_failed');
        await rejected;
        expect(a._lastStreamingSettings.stream_height).toBe(1080);
        expect(a._relaunchTransport).toHaveBeenCalledWith(0);
        expect(localStorage.getItem('mw-streaming-settings')).toBeNull();
    });

    it('keeps the original live stream when a standby launch is refused', async () => {
        const a = app();
        a._qualityRelaunch = MoonlightApp._qualityRelaunch;
        vi.spyOn(BackendClient, 'launchApp').mockRejectedValue(new Error('offline'));
        const source = a.streamView;
        await expect(
            a._applyStreamQuality(source, { ...a._getStreamQuality(), resolution: '720' }),
        ).rejects.toThrow();
        expect(source.quit).not.toHaveBeenCalled();
        expect(a._lastStreamingSettings.stream_height).toBe(1080);
        expect(a._relaunchTransport).not.toHaveBeenCalled();
    });

    it('falls back to a legacy reconnect when the host explicitly has no second session', async () => {
        const a = app();
        a._qualityRelaunch = MoonlightApp._qualityRelaunch;
        vi.spyOn(BackendClient, 'launchApp').mockResolvedValue({ status: 'dual_unavailable' });
        const done = a._applyStreamQuality(a.streamView, {
            ...a._getStreamQuality(),
            resolution: '720',
        });
        await vi.waitFor(() => expect(a._relaunchTransport).toHaveBeenCalledWith(0));
        expect(a._manualQuality).not.toBeNull();
        a._finishStreamQuality(true);
        await done;
    });

    it('only commits a seamless switch when the standby actually produces a frame', async () => {
        const a = app();
        a._qualityRelaunch = MoonlightApp._qualityRelaunch;
        const next = {
            activate: vi.fn(),
            restoreViewState: vi.fn(),
            quit: vi.fn().mockResolvedValue(undefined),
        };
        a._createStreamView = vi.fn(() => next);
        vi.spyOn(BackendClient, 'launchApp').mockResolvedValue({ status: 'streaming', slot: 1 });
        const done = a._applyStreamQuality(a.streamView, {
            ...a._getStreamQuality(),
            resolution: '720',
        });
        await vi.waitFor(() => expect(a._standbyView).toBe(next));
        expect(localStorage.getItem('mw-streaming-settings')).toBeNull();
        next.onFirstFrame();
        await done;
        expect(a.streamView).toBe(next);
        expect(next.activate).toHaveBeenCalledOnce();
        expect(JSON.parse(localStorage.getItem('mw-streaming-settings')).stream_height).toBe(720);
    });

    it('does not replace the stream after a late standby result for a cancelled change', async () => {
        const a = app();
        a._qualityRelaunch = MoonlightApp._qualityRelaunch;
        let answer;
        vi.spyOn(BackendClient, 'launchApp').mockImplementation(
            () =>
                new Promise((resolve) => {
                    answer = resolve;
                }),
        );
        const quit = vi.spyOn(BackendClient, 'quitApp').mockResolvedValue({});
        const done = a._applyStreamQuality(a.streamView, {
            ...a._getStreamQuality(),
            resolution: '720',
        });
        const rejected = expect(done).rejects.toThrow();
        a._finishStreamQuality(false);
        answer({ status: 'streaming' });
        await rejected;
        await vi.waitFor(() => expect(quit).toHaveBeenCalledOnce());
        expect(a._standbyView).toBeNull();
    });

    it('holds resolution and rate changes while sharing, but permits native bitrate updates', async () => {
        const a = app();
        a.streamView.hasActiveShare = () => true;
        await expect(
            a._applyStreamQuality(a.streamView, { ...a._getStreamQuality(), resolution: '720' }),
        ).rejects.toThrow();
        expect(a._lastStreamingSettings.stream_height).toBe(1080);
        await a._applyStreamQuality(a.streamView, { ...a._getStreamQuality(), bitrateMbps: 25 });
        expect(a.streamView.sendClientBitrate).toHaveBeenCalledWith(25000);
    });

    it('validates values and obeys administrator limits, including a nonstandard rate ceiling', async () => {
        const a = app();
        setStreamLimits({ max_allowed_frame_rate: 50, max_allowed_bitrate: 30 });
        for (const choice of [
            { bitrateMbps: NaN },
            { bitrateMbps: 31 },
            { resolution: 'bad' },
            { fps: -1 },
            { resolution: 'custom', width: 9000 },
        ])
            await expect(
                a._applyStreamQuality(a.streamView, { ...a._getStreamQuality(), ...choice }),
            ).rejects.toThrow();
        const done = a._applyStreamQuality(a.streamView, { ...a._getStreamQuality(), fps: 50 });
        expect(a._lastStreamingSettings.stream_fps).toBe(50);
        a._finishStreamQuality(true);
        await done;
    });

    it('refuses guests, stale views and changes after Stop', async () => {
        const a = app();
        const choice = a._getStreamQuality();
        await expect(a._applyStreamQuality({}, choice)).rejects.toThrow();
        a.streamView._playerMode = true;
        await expect(a._applyStreamQuality(a.streamView, choice)).rejects.toThrow();
        a.streamView._playerMode = false;
        a.streamView._quitting = true;
        await expect(a._applyStreamQuality(a.streamView, choice)).rejects.toThrow();
        expect(a._qualityRelaunch).not.toHaveBeenCalled();
    });
});

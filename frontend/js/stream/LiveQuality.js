import { t } from '../i18n/i18n.js';
import { IS_HANDHELD, IS_TV } from '../util/BrowserDetect.js';
import { knownHardwareDecodeLimit } from '../util/DecoderLimit.js';
import {
    FIXED_HEIGHTS,
    CUSTOM_SIZE_MIN,
    CUSTOM_SIZE_MAX,
    readResolutionChoice,
    resolveStreamSize,
    autoMaxHeightFor,
} from '../util/StreamResolution.js';
import {
    bitrateSliderMax,
    limitBitrateKbps,
    limitFps,
    streamLimits,
} from '../util/StreamLimits.js';

const FPS = [15, 30, 60, 75, 90, 120, 144, 165, 240];

export function qualityPreferences(settings, fpsAuto = false) {
    const choice = readResolutionChoice(settings);
    return {
        resolution: choice.mode === 'fixed' ? String(settings.stream_height) : choice.mode,
        width: choice.customWidth,
        height: choice.customHeight,
        fps: fpsAuto ? 0 : Number(settings.stream_fps) || 0,
        bitrateAuto: settings.stream_bitrate_auto !== false,
        bitrateMbps: Math.max(
            1,
            Math.min(bitrateSliderMax(), (settings.stream_bitrate || 20000) / 1000),
        ),
    };
}

function validate(choice, current) {
    const p = { ...choice };
    if (
        !['auto', 'device', 'custom', ...FIXED_HEIGHTS.map(String), current.resolution].includes(
            p.resolution,
        )
    )
        throw new Error(t('stream.qualityInvalid'));
    p.fps = Number(p.fps);
    if (![0, ...FPS, current.fps, streamLimits().fps].includes(p.fps) || !Number.isFinite(p.fps))
        throw new Error(t('stream.qualityInvalid'));
    p.fps = limitFps(p.fps);
    if (
        p.resolution === 'custom' &&
        ![p.width, p.height].every(
            (v) =>
                Number.isInteger(Number(v)) &&
                Number(v) >= CUSTOM_SIZE_MIN &&
                Number(v) <= CUSTOM_SIZE_MAX,
        )
    )
        throw new Error(t('stream.qualityInvalid'));
    p.width = Number(p.width);
    p.height = Number(p.height);
    p.bitrateAuto = p.bitrateAuto === true;
    p.bitrateMbps = Number(p.bitrateMbps);
    if (
        !p.bitrateAuto &&
        (!Number.isFinite(p.bitrateMbps) || p.bitrateMbps < 1 || p.bitrateMbps > bitrateSliderMax())
    )
        throw new Error(t('stream.qualityInvalid'));
    return p;
}

function persist(settings) {
    try {
        const saved = JSON.parse(localStorage.getItem('mw-streaming-settings') || '{}');
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return;
        Object.assign(saved, settings);
        localStorage.setItem('mw-streaming-settings', JSON.stringify(saved));
    } catch {
        /* The active stream also works without browser storage. */
    }
}

/** App actions shared by the header and fullscreen quality controls. */
export const liveQualityActions = {
    _getStreamQuality() {
        const effective = { ...this._lastStreamingSettings, ...this._degradeOverrides };
        return qualityPreferences(
            effective,
            this._fpsAuto === true && !this._degradeOverrides?.stream_fps,
        );
    },

    async _applyStreamQuality(view, choice) {
        if (
            view !== this.streamView ||
            view._playerMode ||
            view._quitting ||
            this._nav.overlay !== 'streaming'
        )
            throw new Error(t('stream.qualityUnavailable'));
        if (this._manualQuality || this._relaunching || this._standbyView || this._standbyLaunching)
            throw new Error(t('stream.qualityBusy'));
        const current = this._getStreamQuality();
        const p = validate(choice, current);
        const formatChanged =
            p.resolution !== current.resolution ||
            p.fps !== current.fps ||
            (p.resolution === 'custom' &&
                (p.width !== current.width || p.height !== current.height));
        const next = { ...this._lastStreamingSettings, ...this._degradeOverrides };
        next.stream_bitrate_auto = p.bitrateAuto;
        if (!p.bitrateAuto)
            next.stream_bitrate = limitBitrateKbps(Math.round(p.bitrateMbps * 1000));
        let followsScreen = this._sizeFollowsScreen;
        if (formatChanged) {
            const fixed = /^\d+$/.test(p.resolution);
            next.stream_resolution = fixed ? 'fixed' : p.resolution;
            if (fixed) next.stream_height = Number(p.resolution);
            next.stream_custom_width = p.width;
            next.stream_custom_height = p.height;
            next.stream_fps = p.fps;
            this._applyResolvedFps(next);
            const size = resolveStreamSize(
                {
                    mode: next.stream_resolution,
                    height: next.stream_height,
                    customWidth: p.width,
                    customHeight: p.height,
                },
                {
                    nativeHost: this._lastStreamHost?.backendType === 'native',
                    touch: IS_HANDHELD,
                    tv: IS_TV,
                    virtualDisplay: this._sizeOnVirtualDisplay === true,
                    autoMaxHeight: autoMaxHeightFor(this._autoCeilingBudget()),
                },
            );
            const bounded = this._capToDecoder(
                this._applyPixelBudget(next, size, next.stream_resolution, p.fps === 0),
                knownHardwareDecodeLimit(next.video_codec),
            );
            this._applyResolvedSize(next, bounded);
            followsScreen = size.followsScreen && this._lastStreamApp?.isGamescope !== true;
        } else if (p.bitrateAuto) {
            next.stream_bitrate = this._autoBitrateFor(
                next,
                view.currentFrameHeight() || next.stream_height || 1080,
                next.stream_aspect || '16:9',
            );
        }
        const before = { ...this._lastStreamingSettings, ...this._degradeOverrides };
        const restart =
            formatChanged || (!view._nativeHost && next.stream_bitrate !== before.stream_bitrate);
        if (restart && this._sharePinsQuality()) throw new Error(t('stream.qualityShared'));
        const stored = {
            stream_resolution: next.stream_resolution,
            stream_height: /^\d+$/.test(p.resolution) ? Number(p.resolution) : next.stream_height,
            stream_custom_width: p.width,
            stream_custom_height: p.height,
            stream_fps: p.fps,
            stream_bitrate_auto: p.bitrateAuto,
            stream_bitrate: next.stream_bitrate,
        };
        if (!restart) {
            if (next.stream_bitrate !== before.stream_bitrate)
                view.sendClientBitrate(next.stream_bitrate);
            Object.assign(this._lastStreamingSettings, next);
            this._degradeOverrides = {};
            this._degradeLevel = 0;
            this._originalStreamHeight = next.stream_height;
            this._climbBack = null;
            this._fpsAuto = p.fps === 0;
            this._noteLiveQuality();
            persist(stored);
            return;
        }
        const snapshot = {
            settings: { ...this._lastStreamingSettings },
            overrides: this._degradeOverrides,
            fpsAuto: this._fpsAuto,
            followsScreen: this._sizeFollowsScreen,
            level: this._degradeLevel,
            originalHeight: this._originalStreamHeight,
            liveQuality: this._liveQuality,
        };
        const done = new Promise((resolve, reject) => {
            this._manualQuality = {
                source: view,
                snapshot,
                stored,
                resolve,
                reject,
                index: this._transportIndex || 0,
            };
        });
        this._climbBack = null;
        Object.assign(this._lastStreamingSettings, next);
        this._degradeOverrides = {};
        this._degradeLevel = 0;
        this._originalStreamHeight = next.stream_height;
        this._fpsAuto = p.fps === 0;
        this._sizeFollowsScreen = followsScreen;
        try {
            Promise.resolve(this._qualityRelaunch(this._transportIndex || 0)).catch(() =>
                this._failStreamQuality(),
            );
        } catch {
            this._failStreamQuality();
        }
        return done;
    },

    _finishStreamQuality(success) {
        const change = this._manualQuality;
        if (!change) return;
        this._manualQuality = null;
        if (success) {
            this._noteLiveQuality();
            persist(change.stored);
            change.resolve();
        } else {
            const s = change.snapshot;
            for (const key of Object.keys(this._lastStreamingSettings))
                delete this._lastStreamingSettings[key];
            Object.assign(this._lastStreamingSettings, s.settings);
            this._degradeOverrides = s.overrides;
            this._fpsAuto = s.fpsAuto;
            this._sizeFollowsScreen = s.followsScreen;
            this._degradeLevel = s.level;
            this._originalStreamHeight = s.originalHeight;
            this._liveQuality = s.liveQuality;
            change.reject(new Error(t('stream.qualityFailed')));
        }
    },

    _failStreamQuality(reconnect = false) {
        const change = this._manualQuality;
        if (!change) return;
        this._abortStandby('quality change failed');
        this._finishStreamQuality(false);
        // A legacy switch already retired the old view: reconnect with its
        // previous settings. A failed standby leaves that view playing.
        if (
            (reconnect || this.streamView !== change.source) &&
            this._nav.overlay === 'streaming' &&
            !this._startupAborted
        )
            this._relaunchTransport(change.index);
    },
};

export const QUALITY_FPS = FPS;

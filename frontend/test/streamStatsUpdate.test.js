import { describe, expect, it, vi } from 'vitest';
import { StreamView } from '../js/ui/StreamView.js';
import { StreamStatsPanel } from '../js/ui/StreamStatsPanel.js';

function view(transport = 'webrtc') {
    const overlay = document.createElement('div');
    const v = Object.assign(Object.create(StreamView.prototype), {
        _overlayEl: overlay,
        _statsPanel: new StreamStatsPanel(overlay, () => {}),
        _updateGamingOverlay() {},
        _byteRate: { sample() {}, mbps: () => 20 },
        _showPerfStats: true,
        _firstFrameRendered: true,
        _transport: transport,
        _transportMode: transport,
        _useWorker: true,
        _mediaFps: 60,
        _mediaBitrateMbps: 20,
        _mediaDecodedFrames: NaN,
        _mediaDroppedFrames: NaN,
        _decodedFps: () => 60,
        _sampleDiagRates() {},
        _resolutionStat: () => '1920×1080',
        autoCeilingLine: () => null,
        videoCodec: 'hevc',
        _diag: { snapshot: () => ({ dropStale: 2 }) },
        stats: { decoded: 100, networkLost: 3 },
        _firstFrameId: 0,
        _lastFrameId: 99,
        _statsGraph: { sample: vi.fn() },
        _drawStatsGraph: vi.fn(),
    });
    for (const key of [
        '_hostProcStats',
        '_hostRttStats',
        '_decodeLatencyStats',
        '_browserRttStats',
        '_clientArriveStats',
        '_clientDecodeStats',
        '_clientQueueStats',
        '_clientRenderStats',
        '_mediaNetStats',
        '_mediaJitterStats',
        '_mediaDecodeStats',
    ])
        v[key] = { count: 0 };
    return v;
}

describe('live stream statistics updates', () => {
    it('renders four compact values, retaining detailed loss and sampled history', () => {
        const v = view();
        v._updateOverlay();
        const panel = v._statsPanel;
        expect(
            [...panel.body.querySelectorAll(':scope > :not([hidden])')].map(
                (el) => el.dataset.stat,
            ),
        ).toEqual(['fps', 'bitrate', 'rtt', 'drops']);
        expect(panel.body.querySelector('[data-stat=drops] .stats-value').textContent).toBe(
            '2.00%',
        );
        expect(panel.body.querySelector('[data-stat=rtt] .stats-value').textContent).toBe('–');
        expect(panel.rows.find((row) => row.id === 'lossNetwork').value).toBe('3.00%');
        expect(v._statsGraph.sample).toHaveBeenCalledOnce();
        const fps = panel.body.firstChild;
        v._decodedFps = () => 59;
        v._updateOverlay();
        expect(panel.body.firstChild).toBe(fps);
        expect(fps.querySelector('.stats-value').textContent).toBe('59 fps');
    });

    it('shows unavailable browser drop counters as a dash, then uses actual media counters', () => {
        const v = view('webrtc-media');
        v._updateOverlay();
        const drops = () => v._statsPanel.rows.find((row) => row.id === 'drops').value;
        expect(drops()).toBe('–');
        v._mediaDecodedFrames = 98;
        v._mediaDroppedFrames = 2;
        v._updateOverlay();
        expect(drops()).toBe('2.00%');
        expect(v._statsPanel.rows.some((row) => row.id === 'lossNetwork')).toBe(false);
    });
});

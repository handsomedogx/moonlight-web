import { afterEach, describe, expect, it, vi } from 'vitest';
import { StreamQualityPanel } from '../js/ui/StreamQualityPanel.js';
import { StreamViewQuality } from '../js/ui/StreamViewQuality.js';
import { StreamView } from '../js/ui/StreamView.js';
import { StreamRemoteMenu } from '../js/ui/StreamRemoteMenu.js';
import { Toast } from '../js/ui/Toast.js';
import { resetStreamLimits, setStreamLimits } from '../js/util/StreamLimits.js';

vi.mock('../js/ui/Toast.js', () => ({ Toast: { success: vi.fn(), warning: vi.fn() } }));
const panels = [];
function panel(over = {}) {
    const p = new StreamQualityPanel({
        container: document.body,
        value: {
            resolution: '1080',
            width: 1920,
            height: 1080,
            fps: 60,
            bitrateAuto: true,
            bitrateMbps: 20,
        },
        onApply: vi.fn().mockResolvedValue(undefined),
        onClose: vi.fn(),
        ...over,
    });
    panels.push(p);
    p.open();
    return p;
}
const field = (p, name) => p.el.querySelector(`[name="${name}"]`);
function change(p, name, value) {
    const input = field(p, name);
    input.value = String(value);
    input.dispatchEvent(new Event('change', { bubbles: true }));
}
function submit(p) {
    p.el
        .querySelector('form')
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

afterEach(() => {
    for (const p of panels.splice(0)) p.close({ dispose: true });
    document.body.innerHTML = '';
    resetStreamLimits();
    vi.clearAllMocks();
});

describe('stream quality dialog', () => {
    it('contains keystrokes even when a busy form loses input focus', async () => {
        let finish;
        const p = panel({
            onApply: () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        });
        const remote = vi.fn();
        document.addEventListener('keydown', remote);
        document.addEventListener('keyup', remote);
        try {
            submit(p);
            document.body.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
            );
            expect(document.activeElement).toBe(p.el.querySelector('[data-close]'));
            document.body.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', bubbles: true }));
            expect(remote).not.toHaveBeenCalled();
            p.close({ dispose: true });
            document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
            expect(remote).toHaveBeenCalledOnce();
            finish();
            await Promise.resolve();
        } finally {
            document.removeEventListener('keydown', remote);
            document.removeEventListener('keyup', remote);
        }
    });
    it('labels every input, keeps focus inside and returns it to the opener on Escape', () => {
        const opener = document.createElement('button');
        document.body.appendChild(opener);
        opener.focus();
        const p = panel();
        expect(p.el.querySelector('[role=dialog]').getAttribute('aria-modal')).toBe('true');
        for (const el of p.el.querySelectorAll('input, select'))
            expect(el.closest('label')).not.toBeNull();
        expect(document.activeElement).toBe(field(p, 'resolution'));
        const buttons = p.el.querySelectorAll('button');
        buttons[buttons.length - 1].focus();
        document.activeElement.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
        );
        expect(document.activeElement).toBe(field(p, 'resolution'));
        document.activeElement.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
        expect(p.el).toBeNull();
        expect(document.activeElement).toBe(opener);
        expect(p.onApply).not.toHaveBeenCalled();
    });

    it('only applies on submit and suppresses repeated submissions while switching', async () => {
        let complete;
        const onApply = vi.fn(
            () =>
                new Promise((resolve) => {
                    complete = resolve;
                }),
        );
        const p = panel({ onApply });
        change(p, 'resolution', '720');
        change(p, 'fps', '120');
        change(p, 'bitrateMode', 'manual');
        change(p, 'bitrate', 15);
        expect(onApply).not.toHaveBeenCalled();
        expect(field(p, 'bitrate').disabled).toBe(false);
        submit(p);
        submit(p);
        expect(onApply).toHaveBeenCalledOnce();
        expect(onApply).toHaveBeenCalledWith(
            expect.objectContaining({
                resolution: '720',
                fps: 120,
                bitrateAuto: false,
                bitrateMbps: 15,
            }),
        );
        expect(p.el.querySelector('fieldset').disabled).toBe(true);
        complete();
        await vi.waitFor(() => expect(p.el).toBeNull());
        expect(Toast.success).toHaveBeenCalledOnce();
    });

    it('shows errors and allows correcting the settings after a refused change', async () => {
        const p = panel({ onApply: vi.fn().mockRejectedValue(new Error('Refused')) });
        submit(p);
        await vi.waitFor(() => expect(p.busy).toBe(false));
        const error = p.el.querySelector('[role=alert]');
        expect(error.hidden).toBe(false);
        expect(error.textContent).toBe('Refused');
        expect(p.el.querySelector('fieldset').disabled).toBe(false);
        expect(Toast.success).not.toHaveBeenCalled();
    });

    it('keeps custom size fields and manual bitrate validation out of the Auto form', () => {
        const p = panel();
        expect(field(p, 'width').disabled).toBe(true);
        expect(field(p, 'bitrate').disabled).toBe(true);
        change(p, 'resolution', 'custom');
        change(p, 'width', 100);
        expect(field(p, 'width').checkValidity()).toBe(false);
        change(p, 'resolution', 'auto');
        expect(p.el.querySelector('form').checkValidity()).toBe(true);
    });

    it('offers the administrator’s resolution, FPS and bitrate ceilings', () => {
        setStreamLimits({
            max_allowed_stream_height: 1080,
            max_allowed_frame_rate: 50,
            max_allowed_bitrate: 25,
        });
        const p = panel();
        expect(field(p, 'resolution').querySelector('[value="2160"]')).toBeNull();
        expect(field(p, 'fps').querySelector('[value="120"]')).toBeNull();
        expect(field(p, 'fps').querySelector('[value="50"]')).not.toBeNull();
        expect(field(p, 'bitrate').max).toBe('25');
    });

    it('keeps pointer, touch and wheel events local without cancelling native controls', () => {
        const root = document.createElement('div');
        document.body.appendChild(root);
        const p = panel({ container: root });
        const remote = vi.fn();
        for (const type of [
            'pointerdown',
            'mousedown',
            'touchstart',
            'touchmove',
            'touchend',
            'wheel',
        ]) {
            root.addEventListener(type, remote);
            const event = new Event(type, { bubbles: true, cancelable: true });
            field(p, 'resolution').dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
        }
        expect(remote).not.toHaveBeenCalled();
        expect(StreamView.isLocalKeyboardTarget(field(p, 'resolution'))).toBe(true);
    });

    it('does not show a late success toast after the stream has stopped', async () => {
        let finish;
        const p = panel({
            onApply: () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        });
        submit(p);
        p.close({ dispose: true });
        finish();
        await Promise.resolve();
        expect(Toast.success).not.toHaveBeenCalled();
    });
});

describe('stream quality entry points', () => {
    it('also exposes the quality control in the TV remote menu', () => {
        const quality = vi.fn();
        const menu = new StreamRemoteMenu({
            container: document.body,
            statsOn: () => false,
            onResume() {},
            onStats() {},
            onStop() {},
            onQuality: quality,
        });
        try {
            menu.open();
            document.querySelector('[data-act=quality]').click();
            expect(quality).toHaveBeenCalledOnce();
        } finally {
            menu.close();
        }
    });
    it('mounts once in the header and fullscreen group, and releases game input while open', () => {
        const v = Object.assign(Object.create(StreamViewQuality.prototype), {
            _rootEl: document.createElement('div'),
            onQualityChange: vi.fn(),
            getStreamQuality: () => ({
                resolution: 'auto',
                width: 1920,
                height: 1080,
                fps: 0,
                bitrateAuto: true,
                bitrateMbps: 20,
            }),
            _releaseAllPhysKeys: vi.fn(),
            _disarmPointerCapture: vi.fn(),
            _holdPads: vi.fn(),
            _releasePads: vi.fn(),
        });
        v._rootEl.innerHTML =
            '<div class="stream-header"><button id="btn-stream-quit"></button></div><div class="stream-fs-controls"><button class="stream-fs-gamepad"></button><button class="stream-fs-exit"></button></div>';
        document.body.appendChild(v._rootEl);
        v._fullscreenControlsEl = v._rootEl.querySelector('.stream-fs-controls');
        v._mountQualityControls();
        v._mountQualityControls();
        expect(v._rootEl.querySelectorAll('.stream-quality-btn')).toHaveLength(1);
        expect(v._rootEl.querySelectorAll('.stream-fs-quality')).toHaveLength(1);
        v._qualityFsBtn.click();
        panels.push(v._qualityPanel);
        expect(v._releaseAllPhysKeys).toHaveBeenCalledOnce();
        expect(v._disarmPointerCapture).toHaveBeenCalledOnce();
        expect(v._holdPads).toHaveBeenCalledWith('quality');
        v._qualityPanel.close();
        expect(v._releasePads).toHaveBeenCalledWith('quality');
    });

    it('offers no controls for a share guest', () => {
        const v = Object.assign(Object.create(StreamViewQuality.prototype), {
            _playerMode: true,
            onQualityChange: vi.fn(),
        });
        expect(() => v._mountQualityControls()).not.toThrow();
        expect(v._qualityBtn).toBeUndefined();
    });
});

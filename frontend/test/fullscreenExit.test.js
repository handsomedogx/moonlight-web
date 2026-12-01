import { afterEach, describe, expect, it, vi } from 'vitest';
import { StreamViewFullscreen } from '../js/ui/StreamViewFullscreen.js';
import { StreamViewTouchPad } from '../js/ui/StreamViewTouchPad.js';
import { StreamView } from '../js/ui/StreamView.js';

function view() {
    const v = Object.create(StreamViewFullscreen.prototype);
    v._rootEl = document.createElement('div');
    v._rootEl.innerHTML = '<div class="stream-canvas-area"></div>';
    v.inputEl = document.createElement('div');
    v._updateMobileFsButtonVisibility = vi.fn();
    v._mountFullscreenExitButton();
    return v;
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const key of [
        'fullscreenElement',
        'pointerLockElement',
        'exitFullscreen',
        'exitPointerLock',
    ]) {
        delete document[key];
    }
});

describe('fullscreen exit button', () => {
    it('keeps the touch gamepad beside Exit and follows its availability', () => {
        const v = view();
        v._touchPadAvailable = vi.fn(() => true);
        v._wireTouchPadToggle = StreamViewTouchPad.prototype._wireTouchPadToggle;
        v._toggleTouchPad = vi.fn();
        v._syncFullscreenControls();
        const gamepad = v._rootEl.querySelector('.stream-fs-gamepad');
        expect(gamepad.nextElementSibling.classList.contains('stream-fs-exit')).toBe(true);
        gamepad.click();
        expect(v._toggleTouchPad).toHaveBeenCalledOnce();
        v._touchPadShown = true;
        v._syncFullscreenControls();
        expect(gamepad.getAttribute('aria-pressed')).toBe('true');
        v._touchPadAvailable.mockReturnValue(false);
        v._syncFullscreenControls();
        expect(gamepad.hidden).toBe(true);
    });

    it('opens a guest gamepad control without toggling an unavailable touchpad', () => {
        const v = view();
        v._padBtn = document.createElement('button');
        const open = vi.fn();
        v._padBtn.addEventListener('click', open);
        v._wireTouchPadToggle = StreamViewTouchPad.prototype._wireTouchPadToggle;
        v._toggleTouchPad = vi.fn();
        v._syncFullscreenControls();
        v._rootEl.querySelector('.stream-fs-gamepad').click();
        expect(open).toHaveBeenCalledOnce();
        expect(v._toggleTouchPad).not.toHaveBeenCalled();
    });

    it('isolates fullscreen gestures without cancelling native button behavior', () => {
        const v = view();
        const bubble = vi.fn();
        const button = v._rootEl.querySelector('.stream-fs-exit');
        for (const type of [
            'pointerdown',
            'mousedown',
            'touchstart',
            'touchmove',
            'touchend',
            'wheel',
        ]) {
            v._rootEl.addEventListener(type, bubble);
            const event = new Event(type, { bubbles: true, cancelable: true });
            button.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
        }
        expect(bubble).not.toHaveBeenCalled();
    });

    it('leaves keys on the fullscreen controls and statistics buttons to the browser', () => {
        const v = view();
        const stats = document.createElement('div');
        stats.className = 'stream-stats-overlay';
        stats.innerHTML = '<button>Details</button>';
        for (const button of [v._rootEl.querySelector('button'), stats.querySelector('button')]) {
            expect(StreamView.isLocalKeyboardTarget(button)).toBe(true);
            const send = vi.fn();
            for (const type of ['handleKeyDown', 'handleKeyUp', 'handleKeyPress']) {
                const event = {
                    target: button,
                    key: 'Enter',
                    code: 'Enter',
                    preventDefault: vi.fn(),
                };
                StreamView.prototype[type].call({ _sendKeyEvent: send }, event);
                expect(event.preventDefault).not.toHaveBeenCalled();
            }
            expect(send).not.toHaveBeenCalled();
        }
    });
    it('provides one accessible button even without a virtual gamepad', () => {
        const v = view();
        v._mountFullscreenExitButton();
        const buttons = v._rootEl.querySelectorAll('.stream-fs-exit');
        expect(buttons).toHaveLength(1);
        expect(buttons[0].getAttribute('aria-label')).toBeTruthy();
        expect(buttons[0].querySelector('svg')).not.toBeNull();
    });

    it('leaves native fullscreen and releases keyboard and pointer capture', () => {
        const v = view();
        const unlock = vi.fn();
        const exitPointerLock = vi.fn();
        const exitFullscreen = vi.fn().mockResolvedValue(undefined);
        v.inputEl = document.createElement('div');
        v._keyboardLocked = true;
        Object.defineProperty(document, 'fullscreenElement', {
            configurable: true,
            value: v._rootEl,
        });
        Object.defineProperty(document, 'pointerLockElement', {
            configurable: true,
            value: v.inputEl,
        });
        // jsdom does not implement these browser APIs.
        vi.stubGlobal('navigator', { keyboard: { unlock } });
        Object.defineProperty(document, 'exitPointerLock', {
            configurable: true,
            value: exitPointerLock,
        });
        Object.defineProperty(document, 'exitFullscreen', {
            configurable: true,
            value: exitFullscreen,
        });
        try {
            const bubble = vi.fn();
            v._rootEl.addEventListener('click', bubble);
            v._rootEl.querySelector('.stream-fs-exit').click();
            expect(exitPointerLock).toHaveBeenCalledOnce();
            expect(unlock).toHaveBeenCalledOnce();
            expect(exitFullscreen).toHaveBeenCalledOnce();
            expect(bubble).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllGlobals();
            delete document.exitPointerLock;
            delete document.exitFullscreen;
        }
    });

    it('restores the header when leaving CSS fullscreen', () => {
        const v = view();
        v._cssFullscreen = true;
        v._rootEl.classList.add('stream-css-fs', 'stream-fs-bar');
        v._rootEl.querySelector('.stream-fs-exit').click();
        expect(v._cssFullscreen).toBe(false);
        expect(v._rootEl.classList.contains('stream-css-fs')).toBe(false);
        expect(v._rootEl.classList.contains('stream-fs-bar')).toBe(false);
    });
});

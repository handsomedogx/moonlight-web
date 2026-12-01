import { afterEach, describe, expect, it, vi } from 'vitest';
import { StreamViewFullscreen } from '../js/ui/StreamViewFullscreen.js';
import { Toast } from '../js/ui/Toast.js';

vi.mock('../js/ui/Toast.js', () => ({ Toast: { warning: vi.fn() } }));
vi.mock('../js/util/BrowserDetect.js', async (importOriginal) => ({
    ...(await importOriginal()),
    IS_MOBILE_OR_TABLET: false,
}));

const views = [];
function view() {
    const v = Object.assign(Object.create(StreamViewFullscreen.prototype), {
        _gamingMode: false,
        _mouseFocused: false,
        _keyboardLocked: false,
    });
    views.push(v);
    return v;
}

function keyboard() {
    const kb = { lock: vi.fn().mockResolvedValue(undefined), unlock: vi.fn() };
    Object.defineProperty(navigator, 'keyboard', { configurable: true, value: kb });
    return kb;
}

function fullscreen(element) {
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: element });
}

afterEach(() => {
    for (const v of views.splice(0)) v._releaseKeyboardLock();
    vi.clearAllMocks();
    delete navigator.keyboard;
    delete document.fullscreenElement;
});

describe('stream keyboard capture', () => {
    it('hands capture to a seamless successor before the old view retires', async () => {
        const kb = keyboard();
        const grants = [];
        kb.lock.mockImplementation(() => new Promise((resolve) => grants.push(resolve)));
        fullscreen(document.documentElement);
        const old = view();
        const next = view();
        old._syncKeyboardLock();
        next._syncKeyboardLock();
        expect(kb.unlock).toHaveBeenCalledOnce();
        old._releaseKeyboardLock();
        grants[0]();
        grants[1]();
        await Promise.resolve();
        expect(kb.unlock).toHaveBeenCalledOnce();
        expect(old._keyboardLocked).toBe(false);
        expect(next._keyboardLocked).toBe(true);
    });
    it('shows pending until capture is granted, then exposes an accessible status', async () => {
        const kb = keyboard();
        let grant;
        kb.lock.mockImplementation(
            () =>
                new Promise((resolve) => {
                    grant = resolve;
                }),
        );
        fullscreen(document.documentElement);
        const v = view();
        v._rootEl = document.createElement('div');
        v._rootEl.innerHTML = '<div class="stream-canvas-area"></div>';
        v._mountFullscreenExitButton();
        v._syncKeyboardLock();
        const status = v._rootEl.querySelector('.stream-keyboard-status');
        expect(status.dataset.state).toBe('pending');
        expect(v._keyboardLocked).toBe(false);
        grant();
        await Promise.resolve();
        expect(status.dataset.state).toBe('locked');
        expect(status.getAttribute('aria-label')).toBeTruthy();
        expect(v._keyboardLocked).toBe(true);
    });

    it('does not revive capture when a pending permission is granted after exit', async () => {
        const kb = keyboard();
        let grant;
        kb.lock.mockImplementation(
            () =>
                new Promise((resolve) => {
                    grant = resolve;
                }),
        );
        fullscreen(document.documentElement);
        const v = view();
        v._syncKeyboardLock();
        fullscreen(null);
        v._syncKeyboardLock();
        grant();
        await Promise.resolve();
        expect(v._keyboardLocked).toBe(false);
        expect(v._keyboardLockState).toBe('idle');
        expect(kb.unlock).toHaveBeenCalledOnce();
    });

    it('ignores a stale response after a newer fullscreen request', async () => {
        const kb = keyboard();
        const grants = [];
        kb.lock.mockImplementation(() => new Promise((resolve) => grants.push(resolve)));
        const v = view();
        fullscreen(document.documentElement);
        v._syncKeyboardLock();
        fullscreen(null);
        v._syncKeyboardLock();
        fullscreen(document.documentElement);
        v._syncKeyboardLock();
        grants[0]();
        await Promise.resolve();
        expect(v._keyboardLockState).toBe('pending');
        grants[1]();
        await Promise.resolve();
        expect(v._keyboardLockState).toBe('locked');
    });

    it('reports refusal once per view and never claims capture succeeded', async () => {
        const kb = keyboard();
        kb.lock.mockRejectedValue(new Error('Denied'));
        fullscreen(document.documentElement);
        const v = view();
        v._syncKeyboardLock();
        await Promise.resolve();
        expect(v._keyboardLocked).toBe(false);
        expect(v._keyboardLockState).toBe('denied');
        v._syncKeyboardLock();
        await Promise.resolve();
        expect(Toast.warning).toHaveBeenCalledOnce();
    });

    it('does not acquire capture for a standby or retired stream', () => {
        const kb = keyboard();
        fullscreen(document.documentElement);
        for (const state of [{ _standby: true }, { _quitting: true }]) {
            Object.assign(view(), state)._syncKeyboardLock();
        }
        expect(kb.lock).not.toHaveBeenCalled();
    });
    it('captures system keys in desktop fullscreen without capturing the mouse', () => {
        const kb = keyboard();
        fullscreen(document.documentElement);
        view()._syncKeyboardLock();
        // No key list means Win and system shortcuts are included, not just Esc.
        expect(kb.lock).toHaveBeenCalledWith();
    });

    it('keeps system keys captured when the mouse is released in fullscreen', () => {
        const kb = keyboard();
        fullscreen(document.documentElement);
        const v = view();
        v._gamingMode = true;
        v._mouseFocused = true;
        v._syncKeyboardLock();
        v._mouseFocused = false;
        v._syncKeyboardLock();
        expect(kb.lock.mock.calls).toEqual([[]]);
        expect(kb.unlock).not.toHaveBeenCalled();
    });

    it('releases system keys when desktop streaming leaves fullscreen', () => {
        const kb = keyboard();
        const v = view();
        fullscreen(document.documentElement);
        v._syncKeyboardLock();
        fullscreen(null);
        v._syncKeyboardLock();
        expect(kb.unlock).toHaveBeenCalledOnce();
    });

    it('does not request keyboard capture for a windowed desktop', () => {
        const kb = keyboard();
        fullscreen(null);
        view()._syncKeyboardLock();
        expect(kb.lock).not.toHaveBeenCalled();
    });

    it('still registers all keys while gaming with the mouse captured', () => {
        const kb = keyboard();
        fullscreen(null);
        const v = view();
        v._gamingMode = true;
        v._mouseFocused = true;
        v._syncKeyboardLock();
        expect(kb.lock).toHaveBeenCalledWith();
    });

    it('supports browsers without Keyboard Lock', () => {
        Object.defineProperty(navigator, 'keyboard', { configurable: true, value: undefined });
        fullscreen(document.documentElement);
        expect(() => view()._syncKeyboardLock()).not.toThrow();
    });

    it('leaves streaming usable if keyboard permission is denied', async () => {
        const kb = keyboard();
        kb.lock.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));
        fullscreen(document.documentElement);
        expect(() => view()._syncKeyboardLock()).not.toThrow();
        await Promise.resolve();
    });
});

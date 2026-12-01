import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FullscreenToolbar } from '../js/ui/FullscreenToolbar.js';
import { StreamView } from '../js/ui/StreamView.js';
import { createStreamStatsToggle } from '../js/ui/StreamStatsToggle.js';

const PIN_KEY = 'mw-fullscreen-toolbar-pinned';
const controllers = [];

function pointer(target, type, pointerType = 'mouse') {
    const event = new Event(type, { bubbles: false });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    target.dispatchEvent(event);
}

function toolbar(options = {}) {
    const element = document.createElement('div');
    const actions = document.createElement('div');
    actions.innerHTML = '<button>Action</button>';
    element.appendChild(actions);
    document.body.appendChild(element);
    const control = new FullscreenToolbar({ element, actions, ...options });
    controllers.push(control);
    control.setActive(true);
    return control;
}

function stream() {
    const root = document.createElement('div');
    root.innerHTML =
        '<div class="stream-header"></div><div class="stream-canvas-area"><div id="remote"></div></div><div id="stream-stats-overlay"></div>';
    document.body.appendChild(root);
    const view = Object.assign(Object.create(StreamView.prototype), {
        _rootEl: root,
        inputEl: root.querySelector('#remote'),
        _showPerfStats: false,
        _statsClosed: true,
        _firstFrameRendered: true,
        _overlayEl: root.querySelector('#stream-stats-overlay'),
        _releaseAllPhysKeys: vi.fn(),
        _disarmPointerCapture: vi.fn(),
        _positionStatsOverlay: vi.fn(),
        _updateOverlay: vi.fn(),
        _touchPadAvailable: () => false,
        _reconcileModifiers: vi.fn(),
        _markAltGrCtrl: vi.fn(),
        _locksSynced: true,
        _sendKeyEvent: vi.fn(),
    });
    view._overlayEl.style.display = 'none';
    view._statsToggleBtn = createStreamStatsToggle(false, () => view._toggleStatsFromMenu());
    root.querySelector('.stream-header').appendChild(view._statsToggleBtn);
    view._mountFullscreenExitButton();
    controllers.push(view._fullscreenToolbar);
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: root });
    view._syncFullscreenControls();
    return view;
}

beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
});

afterEach(() => {
    for (const control of controllers.splice(0)) control.destroy();
    document.body.replaceChildren();
    delete document.fullscreenElement;
    delete document.pointerLockElement;
    delete document.exitPointerLock;
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('fullscreen toolbar', () => {
    it('shows on entry, then removes the actions and their tab stops after three seconds', () => {
        const control = toolbar();
        expect(control.actions.hidden).toBe(false);
        expect(control.toggleButton.getAttribute('aria-expanded')).toBe('true');
        vi.advanceTimersByTime(3000);
        expect(control.actions.hidden).toBe(true);
        expect(control.toggleButton.getAttribute('aria-expanded')).toBe('false');
        control.toggleButton.click();
        expect(control.actions.hidden).toBe(false);
        control.toggleButton.click();
        expect(control.actions.hidden).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('reveals after a deliberate mouse hover, cancelling a brief pass over the handle', () => {
        const onReveal = vi.fn();
        const control = toolbar({ onReveal });
        vi.advanceTimersByTime(3000);
        pointer(control.toggleButton, 'pointerenter');
        vi.advanceTimersByTime(200);
        pointer(control.toggleButton, 'pointerleave');
        vi.advanceTimersByTime(100);
        expect(control.expanded).toBe(false);
        pointer(control.toggleButton, 'pointerenter');
        vi.advanceTimersByTime(250);
        expect(control.expanded).toBe(true);
        expect(onReveal).toHaveBeenCalledOnce();
    });

    it('keeps the actions up while hovered, but never turns a touch into a sticky hover', () => {
        const control = toolbar();
        pointer(control.element, 'pointerenter');
        vi.advanceTimersByTime(6000);
        expect(control.expanded).toBe(true);
        pointer(control.element, 'pointerleave');
        vi.advanceTimersByTime(3000);
        expect(control.expanded).toBe(false);
        pointer(control.toggleButton, 'pointerenter', 'touch');
        vi.advanceTimersByTime(300);
        expect(control.expanded).toBe(false);
        control.toggleButton.click();
        pointer(control.element, 'pointerenter', 'touch');
        vi.advanceTimersByTime(3000);
        expect(control.expanded).toBe(false);
    });

    it('waits for a pointer gesture to end, including a release outside the toolbar', () => {
        const control = toolbar();
        pointer(control.element, 'pointerdown', 'touch');
        vi.advanceTimersByTime(6000);
        expect(control.expanded).toBe(true);
        pointer(window, 'pointerup', 'touch');
        vi.advanceTimersByTime(3000);
        expect(control.expanded).toBe(false);
    });

    it('clears a mouse hover when the user switches to touch controls', () => {
        const control = toolbar();
        pointer(control.element, 'pointerenter');
        pointer(control.element, 'pointerdown', 'touch');
        pointer(window, 'pointerup', 'touch');
        vi.advanceTimersByTime(3000);
        expect(control.expanded).toBe(false);
    });

    it('keeps keyboard navigation available while focus is in the menu', () => {
        const control = toolbar();
        const action = control.actions.querySelector('button');
        action.focus();
        vi.advanceTimersByTime(6000);
        expect(control.expanded).toBe(true);
        action.blur();
        vi.advanceTimersByTime(3000);
        expect(control.expanded).toBe(false);
    });

    it('allows a pointer-clicked control to lose focus when the row automatically retracts', () => {
        const control = toolbar();
        pointer(control.element, 'pointerdown');
        control.actions.querySelector('button').focus();
        pointer(window, 'pointerup');
        vi.advanceTimersByTime(3000);
        expect(control.expanded).toBe(false);
        control.show();
        vi.advanceTimersByTime(3000);
        expect(control.expanded).toBe(false);
    });

    it('waits while an attached menu is being used and retracts after it closes', () => {
        let held = true;
        const control = toolbar({ isHeld: () => held });
        vi.advanceTimersByTime(9000);
        expect(control.expanded).toBe(true);
        held = false;
        control.refresh();
        vi.advanceTimersByTime(2999);
        expect(control.expanded).toBe(true);
        vi.advanceTimersByTime(1);
        expect(control.expanded).toBe(false);
    });

    it('persists the pin, while still allowing an explicit collapse', () => {
        const control = toolbar();
        control.pinButton.click();
        expect(control.pinButton.getAttribute('aria-pressed')).toBe('true');
        expect(localStorage.getItem(PIN_KEY)).toBe('true');
        vi.advanceTimersByTime(30000);
        expect(control.expanded).toBe(true);
        control.toggleButton.click();
        expect(control.expanded).toBe(false);
        control.toggleButton.click();
        control.pinButton.click();
        vi.advanceTimersByTime(3000);
        expect(control.expanded).toBe(false);
        localStorage.setItem(PIN_KEY, 'true');
        const next = toolbar();
        vi.advanceTimersByTime(6000);
        expect(next.expanded).toBe(true);
    });

    it('keeps a working session pin even when browser storage is blocked', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        const control = toolbar();
        expect(() => control.pinButton.click()).not.toThrow();
        control.setActive(false);
        control.setActive(true);
        vi.advanceTimersByTime(6000);
        expect(control.expanded).toBe(true);
    });

    it('cancels timers and listeners when fullscreen ends or the view is retired', () => {
        const control = toolbar();
        control.setActive(false);
        expect(vi.getTimerCount()).toBe(0);
        control.show(true);
        expect(control.expanded).toBe(false);
        control.setActive(true);
        control.destroy();
        pointer(control.element, 'pointerdown');
        expect(vi.getTimerCount()).toBe(0);
    });
});

describe('fullscreen statistics and input', () => {
    it('keeps fullscreen, header and close-button statistics choices in sync', () => {
        const view = stream();
        for (const entry of [view._statsFsBtn, view._statsToggleBtn, view._statsFsBtn]) {
            entry.click();
            const shown = view._showPerfStats && !view._statsClosed;
            expect(view._statsFsBtn.getAttribute('aria-pressed')).toBe(String(shown));
            expect(view._statsToggleBtn.getAttribute('aria-pressed')).toBe(String(shown));
            expect(view._overlayEl.style.display).toBe(shown ? '' : 'none');
        }
        view._closeOverlayEl(view._overlayEl);
        expect(view._statsFsBtn.getAttribute('aria-pressed')).toBe('false');
        view._statsFsBtn.click();
        expect(view._overlayEl.style.display).toBe('');
        expect(view._rootEl.querySelectorAll('.stream-fs-stats')).toHaveLength(1);
    });

    it('keeps pointer and click events on the menu away from remote input', () => {
        const view = stream();
        const remote = vi.fn();
        for (const type of ['pointerdown', 'touchstart', 'click', 'wheel']) {
            view._rootEl.addEventListener(type, remote);
            view._statsFsBtn.dispatchEvent(new Event(type, { bubbles: true }));
        }
        expect(remote).not.toHaveBeenCalled();
    });

    it('lets the shortcut reveal controls and release a captured mouse without leaving fullscreen', () => {
        const view = stream();
        const exitPointerLock = vi.fn();
        Object.defineProperty(document, 'pointerLockElement', {
            configurable: true,
            value: view.inputEl,
        });
        Object.defineProperty(document, 'exitPointerLock', {
            configurable: true,
            value: exitPointerLock,
        });
        vi.advanceTimersByTime(3000);
        const event = {
            target: view.inputEl,
            key: 'T',
            code: 'KeyT',
            ctrlKey: true,
            altKey: true,
            shiftKey: true,
            metaKey: false,
            repeat: false,
            preventDefault: vi.fn(),
        };
        view.handleKeyDown(event);
        expect(event.preventDefault).toHaveBeenCalled();
        expect(view._fullscreenToolbar.expanded).toBe(true);
        expect(view._disarmPointerCapture).toHaveBeenCalledOnce();
        expect(exitPointerLock).toHaveBeenCalledOnce();
        expect(document.fullscreenElement).toBe(view._rootEl);
        expect(view._sendKeyEvent).not.toHaveBeenCalled();
    });
});

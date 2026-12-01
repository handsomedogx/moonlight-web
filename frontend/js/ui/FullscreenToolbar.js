import { t } from '../i18n/i18n.js';
import { Icons } from './icons.js';

const PIN_KEY = 'mw-fullscreen-toolbar-pinned';
const HIDE_MS = 3000;
const HOVER_MS = 250;
let nextId = 0;

function storedPin(fallback = false) {
    try {
        const value = localStorage.getItem(PIN_KEY);
        return value === null ? fallback : value === 'true';
    } catch {
        return fallback;
    }
}

/** Keeps the fullscreen controls out of the remote desktop's hit area. */
export class FullscreenToolbar {
    constructor({ element, actions, isHeld = () => false, onReveal = () => {} }) {
        this.element = element;
        this.actions = actions;
        this.isHeld = isHeld;
        this.onReveal = onReveal;
        this.active = false;
        this.expanded = false;
        this.pinned = storedPin();
        this.hovered = false;
        this.pressed = false;
        this.keyboardFocus = false;
        this.hideTimer = null;
        this.hoverTimer = null;
        this.listeners = [];

        actions.id = 'stream-fs-actions-' + ++nextId;
        this.toggleButton = document.createElement('button');
        this.toggleButton.type = 'button';
        this.toggleButton.className = 'stream-fs-toggle';
        this.toggleButton.innerHTML = Icons.chevronDown;
        this.toggleButton.setAttribute('aria-controls', actions.id);
        element.prepend(this.toggleButton);

        this.pinButton = document.createElement('button');
        this.pinButton.type = 'button';
        this.pinButton.className = 'stream-fs-pin';
        this.pinButton.innerHTML = Icons.pin;
        actions.prepend(this.pinButton);

        this.listen(this.toggleButton, 'click', () => {
            if (this.expanded) this.hide();
            else this.show(true);
        });
        this.listen(this.pinButton, 'click', () => {
            this.pinned = !this.pinned;
            try {
                localStorage.setItem(PIN_KEY, String(this.pinned));
            } catch {
                // The pin still works for this session without browser storage.
            }
            this.render();
            this.refresh();
        });
        this.listen(this.toggleButton, 'pointerenter', (event) => {
            if (event.pointerType !== 'mouse' || !this.active || this.expanded) return;
            clearTimeout(this.hoverTimer);
            this.hoverTimer = setTimeout(() => this.show(true), HOVER_MS);
        });
        this.listen(this.toggleButton, 'pointerleave', () => {
            clearTimeout(this.hoverTimer);
            this.hoverTimer = null;
        });
        this.listen(element, 'pointerenter', (event) => {
            if (event.pointerType === 'mouse') this.hovered = true;
        });
        this.listen(element, 'pointerleave', (event) => {
            if (event.pointerType !== 'mouse') return;
            this.hovered = false;
            this.refresh();
        });
        this.listen(element, 'pointerdown', (event) => {
            if (event.pointerType !== 'mouse') this.hovered = false;
            this.pressed = true;
            this.keyboardFocus = false;
            this.refresh();
        });
        const released = () => {
            if (!this.pressed) return;
            this.pressed = false;
            this.refresh();
        };
        this.listen(window, 'pointerup', released, true);
        this.listen(window, 'pointercancel', released, true);
        this.listen(window, 'blur', () => {
            this.hovered = false;
            released();
            this.refresh();
        });
        this.listen(element, 'keydown', () => {
            this.keyboardFocus = true;
            this.refresh();
        });
        this.listen(element, 'focusin', (event) => {
            if (!this.pressed) this.keyboardFocus = event.target.matches(':focus-visible');
            this.refresh();
        });
        this.listen(element, 'focusout', () => this.refresh());
        this.render();
    }

    listen(target, type, listener, capture = false) {
        target.addEventListener(type, listener, capture);
        this.listeners.push(() => target.removeEventListener(type, listener, capture));
    }

    setActive(active) {
        if (this.active === active) return;
        this.active = active;
        this.hovered = false;
        this.pressed = false;
        this.keyboardFocus = false;
        if (active) {
            this.pinned = storedPin(this.pinned);
            this.show();
        } else {
            this.hide();
        }
    }

    show(interactive = false) {
        if (!this.active) return;
        clearTimeout(this.hoverTimer);
        this.hoverTimer = null;
        this.expanded = true;
        this.render();
        if (interactive) this.onReveal();
        this.refresh();
    }

    hide() {
        clearTimeout(this.hideTimer);
        clearTimeout(this.hoverTimer);
        this.hideTimer = null;
        this.hoverTimer = null;
        this.expanded = false;
        if (this.actions.contains(document.activeElement)) {
            if (this.keyboardFocus) this.toggleButton.focus({ preventScroll: true });
            else document.activeElement.blur();
        }
        this.render();
    }

    refresh() {
        clearTimeout(this.hideTimer);
        this.hideTimer = null;
        if (!this.active || !this.expanded || this.pinned) return;
        this.hideTimer = setTimeout(() => {
            this.hideTimer = null;
            const focused = this.keyboardFocus && this.element.contains(document.activeElement);
            if (this.hovered || this.pressed || focused || this.isHeld()) this.refresh();
            else this.hide();
        }, HIDE_MS);
    }

    render() {
        // hidden removes both pointer targets and tab stops, rather than just
        // making an invisible row continue to intercept remote clicks.
        this.actions.hidden = !this.expanded;
        this.element.dataset.expanded = String(this.expanded);
        this.toggleButton.setAttribute('aria-expanded', String(this.expanded));
        const key = this.expanded ? 'stream.hideFullscreenMenu' : 'stream.showFullscreenMenu';
        const shortcut = /Mac/.test(navigator.platform) ? 'Ctrl+Option+Cmd+T' : 'Ctrl+Alt+Shift+T';
        this.toggleButton.setAttribute('aria-label', t(key));
        this.toggleButton.title = t(key) + ' (' + shortcut + ')';
        const pinLabel = t(this.pinned ? 'stream.unpinFullscreenMenu' : 'stream.pinFullscreenMenu');
        this.pinButton.setAttribute('aria-pressed', String(this.pinned));
        this.pinButton.setAttribute('aria-label', pinLabel);
        this.pinButton.title = pinLabel;
    }

    destroy() {
        this.active = false;
        this.hide();
        for (const remove of this.listeners) remove();
        this.listeners = [];
    }
}

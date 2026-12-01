/*
 * MoonlightWeb — browser-based Sunshine/GameStream client.
 * Copyright (C) 2026 Bruno Martin <brunoocto@gmail.com>
 *
 * This program is free software: you can redistribute it and/or modify it
 * under the terms of the GNU General Public License as published by the Free
 * Software Foundation, either version 3 of the License, or (at your option)
 * any later version.
 *
 * This program is distributed in the hope that it will be useful, but WITHOUT
 * ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License along with
 * this program. If not, see <https://www.gnu.org/licenses/>.
 */

import { t } from '../i18n/i18n.js';
import { Icons } from './icons.js';
import { Toast } from './Toast.js';
import { FullscreenToolbar } from './FullscreenToolbar.js';
import { createStreamStatsToggle } from './StreamStatsToggle.js';
import { IS_MOBILE_OR_TABLET, IS_IOS, IS_STANDALONE } from '../util/BrowserDetect.js';

/** @typedef {import('./StreamView.js').StreamView} StreamViewInstance */

/**
 * When to re-read the device orientation after a rotation signal, in ms.
 * Rotation animations run ~300ms; the last probe is the safety net for slow
 * devices. See _scheduleOrientationSync().
 */
const ORIENTATION_SYNC_DELAYS = [60, 160, 320, 600];

/**
 * How long the header stays down over a CSS-fullscreen picture, in ms (#62).
 * Each press in it starts the count again.
 */
const FS_BAR_MS = 4000;

// Keyboard Lock belongs to the document. A seamless successor takes ownership
// before the old view retires, so the old teardown must not unlock it again.
let keyboardLockOwner = null;

/**
 * Whether this device can be held in landscape by the page itself.
 *
 * screen.orientation.lock() works on Android browsers, and only while the page
 * is fullscreen. WebKit defines the method and refuses every call, so iOS and
 * iPadOS are left out by name rather than by trying: a refusal there would
 * arrive after the page had already gone fullscreen in portrait.
 */
export function canLockLandscape() {
    // `lock` is missing from TypeScript's DOM types (removed in lib.dom 4.x).
    const orientation = /** @type {any} */ ((window.screen || {}).orientation);
    return (
        IS_MOBILE_OR_TABLET && !IS_IOS && !!orientation && typeof orientation.lock === 'function'
    );
}

/**
 * Fullscreen on a phone is landscape, fixed: the stream fills the screen
 * sideways and turning the phone no longer turns the picture. Asked whenever
 * the page goes fullscreen — the browser releases the lock by itself when it
 * leaves. Resolves false when the lock was refused.
 * @returns {Promise<boolean>}
 */
export function lockLandscape() {
    if (!canLockLandscape() || !document.fullscreenElement) return Promise.resolve(false);
    const orientation = /** @type {any} */ (window.screen.orientation);
    return orientation.lock('landscape').then(
        () => true,
        (err) => {
            console.warn('[StreamView] Landscape lock refused:', err && err.message);
            return false;
        },
    );
}

/**
 * Fullscreen / wake-lock / gaming-mode-exit subsystem for StreamView.
 *
 * Covers the standard Fullscreen API, the iOS CSS fallback, the Screen Wake
 * Lock, mobile orientation handling and the transient on-screen hints.
 *
 * Extracted from StreamView; plain prototype methods (`this` = the StreamView
 * instance), copied onto StreamView.prototype at the bottom of StreamView.js.
 */
export class StreamViewFullscreen {
    /** @this {StreamViewInstance} */
    _mountFullscreenExitButton() {
        const area = this._rootEl?.querySelector('.stream-canvas-area');
        if (!area || area.querySelector('.stream-fs-exit')) return;
        const controls = document.createElement('div');
        controls.className = 'stream-fs-controls';
        controls.setAttribute('role', 'group');
        controls.setAttribute('aria-label', t('stream.fullscreenControls'));
        const actions = document.createElement('div');
        actions.className = 'stream-fs-actions';
        controls.appendChild(actions);
        // These gestures belong to the controls, never to the remote desktop.
        for (const type of [
            'pointerdown',
            'pointerup',
            'mousedown',
            'mouseup',
            'touchstart',
            'touchmove',
            'touchend',
            'touchcancel',
            'click',
            'dblclick',
            'contextmenu',
            'wheel',
        ]) {
            controls.addEventListener(type, (event) => event.stopPropagation());
        }
        const status = document.createElement('span');
        status.className = 'stream-keyboard-status';
        status.tabIndex = 0;
        status.setAttribute('role', 'img');
        status.innerHTML = Icons.keyboard;
        actions.appendChild(status);
        this._keyboardStatusEl = status;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'stream-fs-exit';
        button.innerHTML = Icons.exitFullscreen;
        button.title = t('stream.exitFullscreen');
        button.setAttribute('aria-label', t('stream.exitFullscreen'));
        button.addEventListener('click', (e) => {
            e.stopPropagation();
            this._exitGamingMode();
            button.blur();
        });
        actions.appendChild(button);
        area.appendChild(controls);
        this._fullscreenControlsEl = controls;
        this._fullscreenActionsEl = actions;
        this._fullscreenToolbar = new FullscreenToolbar({
            element: controls,
            actions,
            isHeld: () => !!this._qualityPanel?.el || this._fsBarHeld(),
            onReveal: () => {
                this._releaseAllPhysKeys?.();
                this._disarmPointerCapture?.();
                if (this.inputEl && document.pointerLockElement === this.inputEl)
                    document.exitPointerLock?.();
            },
        });
        this._updateKeyboardLockStatus();
        this._syncFullscreenControls();
    }

    /** The fullscreen gamepad control shares a layout with Exit on every device.
     * @this {StreamViewInstance} */
    _syncFullscreenControls() {
        const group = this._fullscreenActionsEl || this._fullscreenControlsEl;
        if (!group) return;
        if (!this._statsFsBtn) {
            this._statsFsBtn = createStreamStatsToggle(
                !!(this._showPerfStats && !this._statsClosed),
                () => this._toggleStatsFromMenu?.(),
                { fullscreen: true },
            );
            group.insertBefore(this._statsFsBtn, group.querySelector('.stream-fs-exit'));
        }
        this._statsFsBtn.setAttribute(
            'aria-pressed',
            String(!!(this._showPerfStats && !this._statsClosed)),
        );
        const native = document.fullscreenElement || document.webkitFullscreenElement;
        const active =
            !this._standby && !!(this._cssFullscreen || (native && native.contains(this._rootEl)));
        this._fullscreenToolbar?.setActive(active);
        const available = this._touchPadAvailable?.() === true;
        const offered = available || !!this._padBtn;
        let button = group.querySelector('.stream-fs-gamepad');
        if (!button && offered) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = 'stream-fs-gamepad';
            button.innerHTML = Icons.gamepad;
            button.title = t('stream.gamepadButton');
            button.setAttribute('aria-label', t('stream.gamepadButton'));
            button.addEventListener('pointerdown', (event) => {
                if (!this._touchPadAvailable?.()) event.stopImmediatePropagation();
            });
            button.addEventListener('click', (event) => {
                if (this._touchPadAvailable?.()) return;
                event.stopImmediatePropagation();
                this._padBtn?.click();
            });
            this._wireTouchPadToggle(button);
            group.insertBefore(button, group.querySelector('.stream-fs-exit'));
        }
        if (button) {
            button.hidden = !offered;
            const on = available && this._touchPadShown === true;
            button.setAttribute('aria-pressed', String(on));
        }
    }

    /** @this {StreamViewInstance} */
    _updateKeyboardLockStatus() {
        const el = this._keyboardStatusEl;
        if (!el) return;
        const state = this._keyboardLockState || 'idle';
        const key = {
            locked: 'keyboardCaptured',
            pending: 'keyboardCapturePending',
            denied: 'keyboardCaptureDenied',
            unavailable: 'keyboardCaptureUnavailable',
            idle: 'keyboardCaptureIdle',
        }[state];
        const label = t('stream.' + key);
        el.dataset.state = state;
        el.title = label;
        el.setAttribute('aria-label', label);
    }

    /** @this {StreamViewInstance} */
    _initMobileFullscreen() {
        // Mobile or tablet only (excludes touchscreen laptops via User-Agent detection)
        if (!IS_MOBILE_OR_TABLET) return;

        // Baseline for the rotation diffing in _syncOrientationState(): the
        // orientation the stream starts in. Every later sync compares against
        // it, so a read taken before the rotation settled is a no-op instead of
        // a wrong decision.
        this._lastLandscape = this._isDeviceLandscape();

        // Orientation change: three signals, all funnelled into one deferred
        // re-check (see _scheduleOrientationSync() for why it is deferred).
        this._onOrientationChange = () => this._scheduleOrientationSync();

        // 1. Media query — fires on every viewport reshape, rotation included.
        this._orientationMql = window.matchMedia('(orientation: landscape)');
        this._orientationMql.addEventListener('change', this._onOrientationChange);
        // 2. screen.orientation — the device signal, and the source
        //    _isDeviceLandscape() actually reads. Absent on iOS before 16.4.
        const screenOrientation = (window.screen || {}).orientation;
        if (screenOrientation && typeof screenOrientation.addEventListener === 'function') {
            try {
                screenOrientation.addEventListener('change', this._onOrientationChange);
                this._screenOrientation = screenOrientation;
            } catch (e) {
                /* older WebKit exposes the object without the event */
            }
        }
        // 3. window.orientationchange — legacy fallback for those iOS versions.
        window.addEventListener('orientationchange', this._onOrientationChange);

        // Fullscreen change listener (button visibility, and the landscape
        // lock that goes with fullscreen on a phone).
        this._onFullscreenChange = () => {
            if (document.fullscreenElement) this._holdLandscape();
            else this._releaseLandscape();
            this._updateMobileFsButtonVisibility();
        };
        // The launch click may have gone fullscreen before this view existed
        // ("Start streams in fullscreen", app.js _enterLaunchFullscreen).
        if (document.fullscreenElement) this._holdLandscape();
        document.addEventListener('fullscreenchange', this._onFullscreenChange);
        if (this.videoEl) {
            this.videoEl.addEventListener('webkitbeginfullscreen', this._onFullscreenChange);
            this.videoEl.addEventListener('webkitendfullscreen', this._onFullscreenChange);
        }

        // No auto-fullscreen on launch: the user enters fullscreen only by
        // tapping the button (shown in landscape). Just set the initial state.
        this._updateMobileFsButtonVisibility();
    }

    /**
     * Re-check the device orientation after a rotation signal — deferred, and
     * more than once.
     *
     * The media query flips as soon as the viewport is reshaped, and the
     * viewport is reshaped BEFORE `screen.orientation.type` is updated. Reading
     * it straight from the handler therefore answers with the orientation the
     * device has just left, which is how the Fullscreen button ended up one
     * rotation behind: still hidden after turning to landscape, then shown
     * after turning back to portrait. Re-reading over the next few hundred
     * milliseconds catches the settled value whichever signal fired first, and
     * _syncOrientationState() discards the reads that still show the old one.
     * @this {StreamViewInstance}
     */
    _scheduleOrientationSync() {
        this._clearOrientationSync();

        const step = () => {
            // Applied: the remaining probes have nothing left to do.
            if (this._syncOrientationState()) this._clearOrientationSync();
        };

        this._orientationSyncTimers = ORIENTATION_SYNC_DELAYS.map((ms) => setTimeout(step, ms));
        if (typeof requestAnimationFrame === 'function') {
            this._orientationSyncRaf = requestAnimationFrame(step);
        }
    }

    /**
     * Drop any pending orientation re-check.
     * @this {StreamViewInstance}
     */
    _clearOrientationSync() {
        if (this._orientationSyncRaf) {
            cancelAnimationFrame(this._orientationSyncRaf);
            this._orientationSyncRaf = null;
        }
        for (const id of this._orientationSyncTimers || []) clearTimeout(id);
        this._orientationSyncTimers = null;
    }

    /**
     * Apply the device orientation — but only when it actually changed since
     * the last one we applied, so a probe that fired too early (still reading
     * the previous orientation) does nothing.
     *
     * Landscape: do NOT auto-enter fullscreen — just reveal the button so the
     * user keeps the header until they explicitly tap it. Portrait: always
     * leave fullscreen.
     *
     * @returns {boolean} true when the orientation changed and was applied.
     * @this {StreamViewInstance}
     */
    _syncOrientationState() {
        const landscape = this._isDeviceLandscape();
        if (landscape === this._lastLandscape) return false;
        this._lastLandscape = landscape;

        if (!landscape) this._exitMobileFullscreen();
        else if (this._fullscreenOnStart && this._fullscreenOnStartDone) {
            // An iPhone has no lock and no Fullscreen API: with "Start streams
            // in fullscreen" on, landscape IS fullscreen there — filling the
            // page needs no gesture — and portrait leaves it, above.
            if (typeof document.documentElement.requestFullscreen !== 'function') {
                this._enterCssFallbackFullscreen();
            }
        }
        this._updateMobileFsButtonVisibility();
        return true;
    }

    /**
     * Hold the phone's picture in landscape while fullscreen (see
     * lockLandscape). Where it cannot be held — refused, or a device that has
     * no lock — a phone upright does not stay fullscreen: portrait is always
     * the page with its header.
     * @this {StreamViewInstance}
     */
    _holdLandscape() {
        if (!IS_MOBILE_OR_TABLET || this._standby) return;
        lockLandscape().then((held) => {
            if (!held && !this._isDeviceLandscape()) this._exitMobileFullscreen();
        });
    }

    /** @this {StreamViewInstance} */
    _releaseLandscape() {
        if (!canLockLandscape()) return;
        try {
            window.screen.orientation.unlock();
        } catch (e) {
            /* already released with the fullscreen */
        }
    }

    /**
     * Drop the orientation listeners and any pending re-check. Called from both
     * teardown paths (quit and standby retire).
     * @this {StreamViewInstance}
     */
    _teardownOrientation() {
        this._clearOrientationSync();
        if (this._onOrientationChange) {
            if (this._orientationMql) {
                this._orientationMql.removeEventListener('change', this._onOrientationChange);
            }
            if (this._screenOrientation) {
                try {
                    this._screenOrientation.removeEventListener(
                        'change',
                        this._onOrientationChange,
                    );
                } catch (e) {
                    /* silently ignored */
                }
            }
            window.removeEventListener('orientationchange', this._onOrientationChange);
        }
        this._orientationMql = null;
        this._screenOrientation = null;
        this._onOrientationChange = null;
        this._lastLandscape = null;
    }

    /**
     * "Start streams in fullscreen" (settings), once the stream is up.
     *
     * The real fullscreen was asked on the launch click (app.js
     * _enterLaunchFullscreen) — here it is too late for one, no gesture is
     * left. What remains:
     *   - already fullscreen: take Escape into the host, as when entered here;
     *   - no Fullscreen API (iPhone): fill the page, the CSS fallback the
     *     button gives there too;
     *   - refused elsewhere (a fallback relaunch, a click too long ago): the
     *     header button stays, nothing forced.
     * The standby view of a dual stream leaves it to the live one.
     * @this {StreamViewInstance}
     */
    _applyFullscreenOnStart() {
        if (!this._fullscreenOnStart || this._standby || this._fullscreenOnStartDone) return;
        this._fullscreenOnStartDone = true;
        if (document.fullscreenElement) {
            this._syncKeyboardLock();
            this._updateMobileFsButtonVisibility();
            return;
        }
        if (typeof document.documentElement.requestFullscreen !== 'function') {
            this._enterCssFallbackFullscreen();
        }
    }

    /**
     * Mobile auto-fullscreen (orientation change / landscape launch).
     * Delegates to _requestFullscreen(): same chain, same CSS fallback.
     * @this {StreamViewInstance}
     */
    _requestMobileFullscreen() {
        this._requestFullscreen();
    }

    /**
     * Acquire a Screen Wake Lock so the device screen stays on while streaming
     * (prevents iPhone auto-lock and PC display sleep). The lock is auto-released
     * by the browser when the page is hidden, so we re-acquire it on visibility
     * change. No-op when the API is unavailable.
     * @this {StreamViewInstance}
     */
    async _acquireWakeLock() {
        if (!('wakeLock' in navigator)) return;
        // Cleared by _releaseWakeLock() so an intentional release doesn't loop.
        this._wakeReleased = false;

        try {
            this._wakeLock = await navigator.wakeLock.request('screen');
            // The lock can be dropped by the system without a visibility change
            // (notably iOS Safari auto-releases after a while). Clear our reference
            // and immediately re-request while still streaming and visible, so the
            // screen never sleeps mid-session.
            this._wakeLock.addEventListener('release', () => {
                this._wakeLock = null;
                if (!this._wakeReleased && document.visibilityState === 'visible') {
                    this._acquireWakeLock();
                }
            });
        } catch (err) {
            console.warn('[StreamView] Wake Lock request failed:', err.message);
        }

        // Re-acquire when the page becomes visible again (lock is released on hide).
        if (!this._onWakeLockVisibility) {
            this._onWakeLockVisibility = () => {
                if (document.visibilityState === 'visible' && !this._wakeLock) {
                    this._acquireWakeLock();
                }
            };
            document.addEventListener('visibilitychange', this._onWakeLockVisibility);
        }
    }

    /**
     * Release the wake lock and drop the visibility handler.
     *
     * @this {StreamViewInstance}
     */
    _releaseWakeLock() {
        // Mark intentional so the release handler doesn't re-acquire.
        this._wakeReleased = true;
        if (this._onWakeLockVisibility) {
            document.removeEventListener('visibilitychange', this._onWakeLockVisibility);
            this._onWakeLockVisibility = null;
        }
        if (this._wakeLock) {
            this._wakeLock.release().catch(() => {});
            this._wakeLock = null;
        }
    }

    /**
     * Request fullscreen for any transport mode, with CSS fallback on failure.
     *
     * IMPORTANT: never use webkitEnterFullscreen() (iOS native video player).
     * The native player swallows ALL touch/keyboard input — the user can see
     * the stream but cannot control the host. The CSS fallback keeps our DOM
     * (and therefore our input handlers) on screen, which is the only viable
     * fullscreen on iOS.
     *
     * Priority:
     *   1. document.documentElement.requestFullscreen() — standard Fullscreen API.
     *   2. _enterCssFallbackFullscreen() — fake fullscreen via CSS when the API
     *      is unavailable or rejected (iOS Safari, non-user-gesture calls).
     * @this {StreamViewInstance}
     */
    _requestFullscreen() {
        if (this._cssFullscreen) return;

        if (document.documentElement.requestFullscreen) {
            document.documentElement
                .requestFullscreen()
                .then(() => {
                    // Success — button visibility handled by fullscreenchange
                })
                .catch((err) => {
                    console.warn('[StreamView] requestFullscreen failed:', err.message);
                    this._enterCssFallbackFullscreen();
                });
            return;
        }

        // ── No fullscreen API available — CSS fallback ───────────────────────
        this._enterCssFallbackFullscreen();
    }

    /**
     * Enter CSS-based "fake" fullscreen when the Fullscreen API is unavailable
     * (iOS Safari canvas mode). Hides the header and stretches the canvas to
     * cover the viewport. The fullscreen controls provide an explicit exit.
     * @this {StreamViewInstance}
     */
    _enterCssFallbackFullscreen() {
        if (this._cssFullscreen || this._quitting) return;
        // Portrait is never fullscreen on a phone, and the page cannot turn
        // it: the stream waits for the device to be turned (_syncOrientationState).
        if (IS_MOBILE_OR_TABLET && !this._isDeviceLandscape()) return;
        this._cssFullscreen = true;

        // Add CSS class to the stream-view container
        const streamView = this._rootEl || document.getElementById('stream-view');
        if (streamView) streamView.classList.add('stream-css-fs');

        // Hide the header fullscreen button
        if (this._mobileFsBtn) this._mobileFsBtn.style.display = 'none';

        // iOS blocks the Fullscreen API on canvas, so the browser chrome stays
        // visible. Hint the user that an installed PWA is the only true path.
        const installHint = IS_IOS && !IS_STANDALONE && !this._installHintShown;
        if (installHint) this._showInstallHint();

        this._mountFsHandle();
        this._syncFullscreenControls();
        // The handle hidden by choice: say once per entry where the header went,
        // after the install hint when that one has the spot.
        if (this._hideFsHandle && IS_MOBILE_OR_TABLET) {
            const say = () => {
                if (this._cssFullscreen) {
                    this._showTransientHint(t('stream.fsThreeFingerHint'), FS_BAR_MS);
                }
            };
            if (installHint) setTimeout(say, 4500);
            else say();
        }
    }

    /**
     * The way back to the header in CSS fullscreen (#62): a small see-through
     * tab at the top of the picture, unless the settings hide it. A tap on it,
     * or a three-finger tap anywhere, brings the header down (_showFsBar).
     * @this {StreamViewInstance}
     */
    _mountFsHandle() {
        const area = this._rootEl && this._rootEl.querySelector('.stream-canvas-area');
        if (!area) return;
        if (!this._fsBarWired) {
            this._fsBarWired = true;
            // Each press in the header gives it its 4 s again.
            const header = this._rootEl.querySelector('.stream-header');
            if (header) {
                header.addEventListener('pointerdown', () => {
                    if (this._fsBarShown()) this._armFsBarTimer();
                });
            }
        }
        if (this._hideFsHandle || this._fsHandleEl) return;
        const handle = document.createElement('button');
        handle.type = 'button';
        handle.className = 'stream-fs-handle';
        handle.title = t('stream.fsHandle');
        handle.setAttribute('aria-label', t('stream.fsHandle'));
        if (this._fullscreenActionsEl) handle.innerHTML = Icons.menu;
        handle.addEventListener('click', (e) => {
            e.stopPropagation();
            this._showFsBar();
        });
        (this._fullscreenActionsEl || this._fullscreenControlsEl || area).prepend(handle);
        this._fsHandleEl = handle;
    }

    /**
     * Whether the header is down over the picture.
     * @this {StreamViewInstance}
     */
    _fsBarShown() {
        return !!(this._rootEl && this._rootEl.classList.contains('stream-fs-bar'));
    }

    /**
     * Bring the header down over the CSS-fullscreen picture for FS_BAR_MS.
     * @this {StreamViewInstance}
     */
    _showFsBar() {
        if (!this._cssFullscreen || !this._rootEl) return;
        this._rootEl.classList.add('stream-fs-bar');
        this._fullscreenToolbar?.hide();
        this._armFsBarTimer();
    }

    /**
     * (Re)start the countdown that puts the header away. It stays while the
     * soft keyboard or one of the header's menus is open, and looks again later.
     * @this {StreamViewInstance}
     */
    _armFsBarTimer() {
        if (this._fsBarTimer) clearTimeout(this._fsBarTimer);
        this._fsBarTimer = setTimeout(() => {
            this._fsBarTimer = null;
            if (!this._cssFullscreen) return this._hideFsBar();
            if (this._fsBarHeld()) this._armFsBarTimer();
            else this._hideFsBar();
        }, FS_BAR_MS);
    }

    /**
     * The header must stay: the keyboard is up, or a menu of it is open.
     * @this {StreamViewInstance}
     */
    _fsBarHeld() {
        if (this._kbdVisible) return true;
        const header = this._rootEl && this._rootEl.querySelector('.stream-header');
        return !!(header && header.querySelector('[aria-expanded="true"]'));
    }

    /** @this {StreamViewInstance} */
    _hideFsBar() {
        if (this._fsBarTimer) clearTimeout(this._fsBarTimer);
        this._fsBarTimer = null;
        if (this._rootEl) this._rootEl.classList.remove('stream-fs-bar');
    }

    /**
     * Show a one-shot "Add to Home Screen" hint, then fade it out after 4s.
     * Sits above the CSS fullscreen canvas (z-index) and is shown once per view.
     * @this {StreamViewInstance}
     */
    _showInstallHint() {
        if (this._installHintShown) return;
        this._installHintShown = true;

        const hint = document.createElement('div');
        hint.className = 'install-hint';
        hint.textContent = t('stream.iosFullscreenHint');
        document.body.appendChild(hint);

        // Force reflow so the opacity transition runs on insert.
        void hint.offsetWidth;
        hint.classList.add('install-hint-visible');

        const dismiss = () => {
            hint.classList.remove('install-hint-visible');
            hint.addEventListener('transitionend', () => hint.remove(), { once: true });
        };

        // Dismiss immediately on tap/click.
        hint.addEventListener('click', dismiss, { once: true });

        // Otherwise fade out after 4s.
        setTimeout(dismiss, 4000);
    }

    /**
     * Capture system keys in fullscreen for both desktop and gaming modes.
     * Keyboard Lock needs native fullscreen and browser permission to take
     * effect; unsupported browsers keep their normal keyboard behavior.
     * @this {StreamViewInstance}
     */
    _syncKeyboardLock() {
        if (this._standby || this._quitting) return;
        const kb = navigator.keyboard;
        const native = !!document.fullscreenElement;
        const wanted = native || (this._gamingMode && this._mouseFocused);
        if (!wanted || !kb || typeof kb.lock !== 'function') {
            this._releaseKeyboardLock();
            this._keyboardLockState = kb?.lock ? 'idle' : 'unavailable';
            this._updateKeyboardLockStatus();
            if (native && !kb?.lock) this._keyboardCaptureNotice();
            return;
        }
        // A pending permission prompt and an accepted registration are reused.
        if (
            this._keyboardLockNative === native &&
            (this._keyboardLockRequest || this._keyboardLockRegistered)
        )
            return;
        this._releaseKeyboardLock();
        if (keyboardLockOwner && keyboardLockOwner !== this)
            keyboardLockOwner._releaseKeyboardLock();
        keyboardLockOwner = this;
        const request = {};
        this._keyboardLockRequest = request;
        this._keyboardLockNative = native;
        this._keyboardLockState = native ? 'pending' : 'idle';
        this._updateKeyboardLockStatus();
        const failed = () => {
            if (this._keyboardLockRequest !== request) return;
            this._keyboardLockRequest = null;
            this._keyboardLocked = false;
            this._keyboardLockRegistered = false;
            this._keyboardLockState = 'denied';
            this._updateKeyboardLockStatus();
            if (native && document.fullscreenElement) this._keyboardCaptureNotice();
        };
        try {
            // Keep the browser call synchronous with the fullscreen gesture.
            Promise.resolve(kb.lock()).then(() => {
                if (this._keyboardLockRequest !== request) return;
                this._keyboardLockRequest = null;
                this._keyboardLockRegistered = true;
                this._keyboardLocked = native && !!document.fullscreenElement;
                this._keyboardLockState = this._keyboardLocked ? 'locked' : 'idle';
                this._updateKeyboardLockStatus();
            }, failed);
        } catch {
            failed();
        }
    }

    /** @this {StreamViewInstance} */
    _keyboardCaptureNotice() {
        if (IS_MOBILE_OR_TABLET || this._keyboardLockNoticeShown) return;
        this._keyboardLockNoticeShown = true;
        Toast.warning(t('stream.keyboardCaptureNotice'));
    }

    /** Cancel pending requests too: a late grant must never restore stale UI.
     * @this {StreamViewInstance} */
    _releaseKeyboardLock() {
        if (
            (!keyboardLockOwner || keyboardLockOwner === this) &&
            (this._keyboardLocked || this._keyboardLockRequest || this._keyboardLockRegistered)
        ) {
            try {
                navigator.keyboard?.unlock();
            } catch {
                /* Browser already released it. */
            }
        }
        if (keyboardLockOwner === this) keyboardLockOwner = null;
        this._keyboardLockRequest = null;
        this._keyboardLockRegistered = false;
        this._keyboardLocked = false;
        this._keyboardLockState = 'idle';
        this._updateKeyboardLockStatus();
    }

    /**
     * Single "give me back control" action bound to the gaming-mode exit combo.
     * Releases the mouse pointer lock, drops the full keyboard lock and leaves
     * fullscreen (standard or CSS fallback) — whichever are currently active.
     * @this {StreamViewInstance}
     */
    _exitGamingMode() {
        if (document.pointerLockElement === this.inputEl) {
            document.exitPointerLock();
        }
        this._releaseKeyboardLock();
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        } else if (this._cssFullscreen) {
            this._exitCssFallbackFullscreen();
        }
    }

    /**
     * Show a 2s transient tip explaining how to exit fullscreen, since Escape
     * is now forwarded to the host. Same transparent style as the install hint.
     * @this {StreamViewInstance}
     */
    _showFullscreenExitHint() {
        const isMac = /Mac/.test(navigator.platform);
        const combo = isMac ? 'Ctrl + Option + Cmd + X' : 'Shift + Ctrl + Alt + X';
        this._showTransientHint(t('stream.exitFullscreenHint', { combo }), 2000);
    }

    /**
     * Display a transparent on-screen hint for `ms`, reusing a single element.
     * Repeated calls reset the text and the auto-dismiss timer (no stacking).
     * @this {StreamViewInstance}
     */
    _showTransientHint(text, ms) {
        let hint = this._transientHintEl;
        if (!hint) {
            hint = document.createElement('div');
            hint.className = 'install-hint';
            // Click/tap to dismiss the hint (e.g. the fullscreen-exit reminder).
            hint.addEventListener('click', (e) => {
                e.stopPropagation();
                hint.classList.remove('install-hint-visible');
                if (this._transientHintTimer) clearTimeout(this._transientHintTimer);
            });
            document.body.appendChild(hint);
            this._transientHintEl = hint;
        }
        hint.textContent = text;
        void hint.offsetWidth;
        hint.classList.add('install-hint-visible');
        if (this._transientHintTimer) clearTimeout(this._transientHintTimer);
        this._transientHintTimer = setTimeout(() => {
            hint.classList.remove('install-hint-visible');
        }, ms);
    }

    /**
     * Exit CSS fallback fullscreen. Restores header and canvas area.
     * @this {StreamViewInstance}
     */
    _exitCssFallbackFullscreen() {
        if (!this._cssFullscreen) return;
        this._cssFullscreen = false;

        // Remove CSS class from the stream-view container
        const streamView = this._rootEl || document.getElementById('stream-view');
        if (streamView) streamView.classList.remove('stream-css-fs');
        this._hideFsBar();
        this._syncFullscreenControls();

        // Restore header fullscreen button visibility (per current orientation)
        this._updateMobileFsButtonVisibility();
    }

    /**
     * Exit fullscreen on mobile.
     *
     * Tries both APIs:
     *   1. webkitExitFullscreen() — exits native video player fullscreen (iOS Safari).
     *   2. document.exitFullscreen() — standard Fullscreen API exit.
     *   3. _exitCssFallbackFullscreen() — CSS fallback exit.
     * @this {StreamViewInstance}
     */
    _exitMobileFullscreen() {
        // Also clean up CSS fallback fullscreen if active
        this._exitCssFallbackFullscreen();

        // iOS Safari: exit native video player fullscreen
        if (this.videoEl && typeof this.videoEl.webkitExitFullscreen === 'function') {
            try {
                this.videoEl.webkitExitFullscreen();
            } catch (e) {
                /* silently ignored */
            }
        }

        // Standard Fullscreen API exit
        if (document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
        }
    }

    /**
     * How the device is being held — not the shape of the viewport.
     *
     * `matchMedia('(orientation: landscape)')` compares viewport width to
     * height, and on iOS the soft keyboard shrinks the layout viewport until a
     * phone held upright measures wider than tall. It then answers "landscape"
     * in portrait, which is exactly how the Fullscreen button turned up on a
     * portrait iPhone with the on-screen keyboard open. `screen.orientation`
     * describes the device, so it is the one to ask; the older
     * `window.orientation` angle covers iOS before 16.4, and the media query
     * is the last resort.
     * @this {StreamViewInstance}
     */
    _isDeviceLandscape() {
        const type = ((window.screen && window.screen.orientation) || {}).type;
        if (typeof type === 'string' && type) return type.startsWith('landscape');
        if (typeof window.orientation === 'number') return Math.abs(window.orientation) === 90;
        return !!(window.matchMedia && window.matchMedia('(orientation: landscape)').matches);
    }

    /**
     * Show/hide the header fullscreen button (placed next to the Stop button).
     *
     * Desktop: always visible (unless already in fullscreen).
     * Mobile/tablet: in landscape only. A phone's bar upright has no room
     * for it: centred over the bar, it sat on the keyboard, Share and Stop
     * buttons (realme, Android, 20/10/2026) — even where the page could turn
     * the picture itself (canLockLandscape). The user rotates first.
     * @this {StreamViewInstance}
     */
    _updateMobileFsButtonVisibility() {
        if (!this._mobileFsBtn) return;

        const inFullscreen =
            !!document.fullscreenElement ||
            (this.videoEl && this.videoEl.webkitDisplayingFullscreen) ||
            this._cssFullscreen;
        if (inFullscreen) {
            this._mobileFsBtn.style.display = 'none';
        } else if (!IS_MOBILE_OR_TABLET) {
            // Desktop: always available
            this._mobileFsBtn.style.display = '';
        } else {
            this._mobileFsBtn.style.display = this._isDeviceLandscape() ? '' : 'none';
        }

        // Reposition the reminder (header vs top-center, where it then fades)
        // and the stats card (under the header vs top corner).
        this._updateGamingOverlay();
        this._positionStatsOverlay();
    }
}

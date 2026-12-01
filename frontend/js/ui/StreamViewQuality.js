import { t } from '../i18n/i18n.js';
import { Icons } from './icons.js';
import { StreamQualityPanel } from './StreamQualityPanel.js';

/** @typedef {import('./StreamView.js').StreamView & StreamViewQuality} StreamViewInstance */

export class StreamViewQuality {
    /** @this {StreamViewInstance} */
    _mountQualityControls() {
        if (this._playerMode || !this.onQualityChange || this._qualityBtn) return;
        const header = this._rootEl.querySelector('.stream-header');
        if (!header) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-secondary stream-quality-btn';
        button.innerHTML = Icons.quality;
        const label = document.createElement('span');
        label.className = 'stream-quality-label';
        label.textContent = t('stream.quality');
        button.appendChild(label);
        button.setAttribute('aria-label', t('stream.quality'));
        button.setAttribute('aria-haspopup', 'dialog');
        button.addEventListener('click', () => this._openQualityPanel());
        header.insertBefore(
            button,
            this._statsToggleBtn || header.querySelector('#btn-stream-quit'),
        );
        this._qualityBtn = button;
        const group = this._fullscreenActionsEl || this._fullscreenControlsEl;
        if (group) {
            const fs = document.createElement('button');
            fs.type = 'button';
            fs.className = 'stream-fs-quality';
            fs.innerHTML = Icons.quality;
            fs.title = t('stream.quality');
            fs.setAttribute('aria-label', t('stream.quality'));
            fs.setAttribute('aria-haspopup', 'dialog');
            fs.addEventListener('click', () => this._openQualityPanel());
            group.insertBefore(
                fs,
                group.querySelector('.stream-fs-stats, .stream-fs-gamepad, .stream-fs-exit'),
            );
            this._qualityFsBtn = fs;
        }
    }

    /** @this {StreamViewInstance} */
    _openQualityPanel() {
        if (
            this._quitting ||
            this._manualQuitting ||
            this._qualityPanel?.el ||
            !this.onQualityChange ||
            this._playerMode
        )
            return;
        this._releaseAllPhysKeys();
        this._disarmPointerCapture();
        this._holdPads('quality');
        if (this.inputEl && document.pointerLockElement === this.inputEl)
            document.exitPointerLock();
        this._qualityPanel = new StreamQualityPanel({
            container: this._rootEl,
            value: this.getStreamQuality(),
            onApply: (choice) => this.onQualityChange(choice),
            onClose: () => {
                this._qualityBtn?.setAttribute('aria-expanded', 'false');
                this._qualityFsBtn?.setAttribute('aria-expanded', 'false');
                this._releasePads('quality');
                this._fullscreenToolbar?.refresh();
            },
        });
        this._qualityPanel.open();
        this._qualityBtn?.setAttribute('aria-expanded', 'true');
        this._qualityFsBtn?.setAttribute('aria-expanded', 'true');
    }
}

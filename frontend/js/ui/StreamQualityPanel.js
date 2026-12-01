import { t } from '../i18n/i18n.js';
import { escapeHtml } from '../util/escapeHtml.js';
import { FIXED_HEIGHTS, CUSTOM_SIZE_MIN, CUSTOM_SIZE_MAX } from '../util/StreamResolution.js';
import {
    bitrateSliderMax,
    customSizeMax,
    rungAllowed,
    streamLimits,
} from '../util/StreamLimits.js';
import { QUALITY_FPS } from '../stream/LiveQuality.js';
import { Toast } from './Toast.js';

/** A local dialog: changing its fields never sends game input or starts a switch. */
export class StreamQualityPanel {
    constructor({ container, value, onApply, onClose }) {
        this.container = container;
        this.value = value;
        this.onApply = onApply;
        this.onClose = onClose;
        this.el = null;
        this.busy = false;
    }

    open() {
        if (this.el) return;
        const p = this.value;
        const esc = escapeHtml;
        const option = (value, label, selected) =>
            `<option value="${esc(String(value))}"${String(value) === String(selected) ? ' selected' : ''}>${esc(label)}</option>`;
        const resolution = [
            ['auto', t('settings.resolutionAuto')],
            ['device', t('settings.resolutionDevice')],
            ['custom', t('settings.resolutionCustom')],
            ...FIXED_HEIGHTS.filter(rungAllowed).map((h) => [String(h), h + 'p']),
        ];
        if (!resolution.some(([v]) => v === p.resolution))
            resolution.push([p.resolution, p.resolution + 'p']);
        const cap = streamLimits().fps;
        const rates = [
            ...new Set([...QUALITY_FPS, p.fps, cap].filter((n) => n > 0 && (!cap || n <= cap))),
        ].sort((a, b) => a - b);
        const bounds = customSizeMax(CUSTOM_SIZE_MAX);
        const overlay = document.createElement('div');
        overlay.className = 'share-popin-overlay stream-quality-overlay';
        overlay.innerHTML = `
            <form class="share-popin stream-quality-panel" role="dialog" aria-modal="true" aria-label="${esc(t('stream.quality'))}">
                <h3>${esc(t('stream.quality'))}</h3>
                <fieldset>
                    <label>${esc(t('settings.resolution'))}
                        <select name="resolution" data-nav-initial>${resolution.map(([v, label]) => option(v, label, p.resolution)).join('')}</select>
                    </label>
                    <div class="stream-quality-custom"${p.resolution === 'custom' ? '' : ' hidden'}>
                        <label>${esc(t('settings.resolutionWidth'))}<input name="width" type="number" min="${CUSTOM_SIZE_MIN}" max="${bounds.width}" step="2" value="${p.width}"></label>
                        <label>${esc(t('settings.resolutionHeight'))}<input name="height" type="number" min="${CUSTOM_SIZE_MIN}" max="${bounds.height}" step="2" value="${p.height}"></label>
                    </div>
                    <label>${esc(t('settings.frameRate'))}
                        <select name="fps">${option(0, t('settings.fpsAuto'), p.fps)}${rates.map((f) => option(f, f + ' FPS', p.fps)).join('')}</select>
                    </label>
                    <label>${esc(t('settings.bitrate'))}
                        <select name="bitrateMode">${option('auto', t('settings.resolutionAuto'), p.bitrateAuto ? 'auto' : 'manual')}${option('manual', t('stream.qualityManual'), p.bitrateAuto ? 'auto' : 'manual')}</select>
                    </label>
                    <label class="stream-quality-bitrate"${p.bitrateAuto ? ' hidden' : ''}>Mbps
                        <input name="bitrate" type="number" min="1" max="${bitrateSliderMax()}" step="0.1" value="${p.bitrateMbps}">
                    </label>
                </fieldset>
                <p class="stream-quality-error" role="alert" hidden></p>
                <div class="share-popin-actions">
                    <button type="button" class="btn btn-secondary" data-close>${esc(t('common.cancel'))}</button>
                    <button type="submit" class="btn">${esc(t('stream.qualityApply'))}</button>
                </div>
            </form>`;
        this.el = overlay;
        this.opener = document.activeElement;
        const field = (name) =>
            /** @type {HTMLInputElement|HTMLSelectElement} */ (
                overlay.querySelector(`[name="${name}"]`)
            );
        const customFields = /** @type {HTMLElement} */ (
            overlay.querySelector('.stream-quality-custom')
        );
        const bitrateField = /** @type {HTMLElement} */ (
            overlay.querySelector('.stream-quality-bitrate')
        );
        const sync = () => {
            const custom = field('resolution').value === 'custom';
            customFields.hidden = !custom;
            for (const name of ['width', 'height']) field(name).disabled = !custom;
            const manual = field('bitrateMode').value === 'manual';
            bitrateField.hidden = !manual;
            field('bitrate').disabled = !manual;
        };
        overlay.addEventListener('change', sync);
        sync();
        overlay.querySelector('[data-close]').addEventListener('click', () => this.close());
        overlay.addEventListener('click', (event) => {
            if (event.target === overlay) this.close();
        });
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
            'wheel',
        ])
            overlay.addEventListener(type, (event) => event.stopPropagation());
        this.onKey = (event) => {
            event.stopPropagation();
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopImmediatePropagation();
                this.close();
            } else if (event.key === 'Tab') {
                const focusable = [...overlay.querySelectorAll('select, input, button')]
                    .map(
                        (el) =>
                            /** @type {HTMLInputElement|HTMLSelectElement|HTMLButtonElement} */ (
                                el
                            ),
                    )
                    .filter((el) => !el.matches(':disabled') && !el.closest('[hidden]'));
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (!focusable.some((el) => el === document.activeElement)) {
                    event.preventDefault();
                    (event.shiftKey ? last : first).focus();
                } else if (event.shiftKey && document.activeElement === first) {
                    event.preventDefault();
                    last.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                    event.preventDefault();
                    first.focus();
                }
            }
        };
        document.addEventListener('keydown', this.onKey, true);
        this.onLocalKey = (event) => event.stopPropagation();
        document.addEventListener('keyup', this.onLocalKey, true);
        document.addEventListener('keypress', this.onLocalKey, true);
        overlay.querySelector('form').addEventListener('submit', async (event) => {
            event.preventDefault();
            if (this.busy) return;
            const error = /** @type {HTMLElement} */ (
                overlay.querySelector('.stream-quality-error')
            );
            error.hidden = true;
            const value = {
                resolution: field('resolution').value,
                width: Number(field('width').value),
                height: Number(field('height').value),
                fps: Number(field('fps').value),
                bitrateAuto: field('bitrateMode').value === 'auto',
                bitrateMbps: Number(field('bitrate').value),
            };
            this.busy = true;
            overlay.querySelector('fieldset').disabled = true;
            const submit = /** @type {HTMLButtonElement} */ (
                overlay.querySelector('[type=submit]')
            );
            submit.disabled = true;
            submit.textContent = t('stream.qualityApplying');
            overlay.querySelector('[data-close]').textContent = t('common.close');
            try {
                await this.onApply(value);
                if (this.disposed) return;
                this.close();
                Toast.success(t('stream.qualityApplied'));
            } catch (err) {
                if (this.el?.isConnected) {
                    error.textContent = err.message;
                    error.hidden = false;
                } else if (!this.disposed) Toast.warning(err.message);
            } finally {
                this.busy = false;
                overlay.querySelector('fieldset').disabled = false;
                submit.disabled = false;
                submit.textContent = t('stream.qualityApply');
                overlay.querySelector('[data-close]').textContent = t('common.cancel');
            }
        });
        this.container.appendChild(overlay);
        field('resolution').focus();
    }

    close({ dispose = false } = {}) {
        this.disposed = dispose;
        if (!this.el) return;
        document.removeEventListener('keydown', this.onKey, true);
        document.removeEventListener('keyup', this.onLocalKey, true);
        document.removeEventListener('keypress', this.onLocalKey, true);
        this.el.remove();
        this.el = null;
        if (!dispose && this.opener instanceof HTMLElement && this.opener.isConnected)
            this.opener.focus();
        this.onClose();
    }
}

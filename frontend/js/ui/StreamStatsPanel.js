import { t } from '../i18n/i18n.js';
import { Toast } from './Toast.js';

/** @typedef {{id: string, label: string, value: string|number, compact?: boolean, title?: string, leg?: boolean}} StatsRow */

/** Rows keep their nodes across samples, preserving focus, tooltips and selection. */
export class StreamStatsPanel {
    constructor(container, onDetails) {
        this.container = container;
        this.nodes = new Map();
        this.rows = [];
        this.expanded = false;
        // Let the browser handle scrolling, selection and button activation.
        // StreamView's trackpad otherwise cancels touchend and synthesizes clicks.
        for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
            container.addEventListener(type, (event) => event.stopPropagation());
        }
        this.body = document.createElement('div');
        this.body.id = 'stream-stats-values';
        this.body.className = 'stats-body';
        const actions = document.createElement('div');
        actions.className = 'stats-actions';
        this.detailsButton = document.createElement('button');
        this.detailsButton.type = 'button';
        this.detailsButton.setAttribute('aria-controls', this.body.id);
        this.detailsButton.addEventListener('click', () => onDetails(!this.expanded));
        this.copyButton = document.createElement('button');
        this.copyButton.type = 'button';
        this.copyButton.textContent = t('stream.copyDiagnostics');
        this.copyButton.addEventListener('click', () => this.copyDiagnostics());
        actions.append(this.detailsButton, this.copyButton);
        container.append(this.body, actions);
        this.setExpanded(false);
    }

    setExpanded(expanded) {
        this.expanded = expanded;
        this.detailsButton.textContent = t(expanded ? 'stream.statsLess' : 'stream.statsDetails');
        this.detailsButton.setAttribute('aria-expanded', String(expanded));
        for (const [id, node] of this.nodes) {
            node.el.hidden = !expanded && !this.rows.find((row) => row.id === id)?.compact;
        }
    }

    /** @param {StatsRow[]} rows */
    update(rows) {
        this.rows = rows;
        const live = new Set();
        let previous = null;
        for (const row of rows) {
            live.add(row.id);
            let node = this.nodes.get(row.id);
            if (!node) {
                const el = document.createElement('div');
                el.dataset.stat = row.id;
                const label = document.createElement('span');
                label.className = 'stats-label';
                const value = document.createElement('span');
                value.className = 'stats-value';
                el.append(label, value);
                node = { el, label, value };
                this.nodes.set(row.id, node);
            }
            const cls = row.leg ? 'stats-row stats-detail-row' : 'stats-row';
            if (node.el.className !== cls) node.el.className = cls;
            const label = String(row.label);
            const value = String(row.value);
            // Update the existing Text node; replacing textContent on a span
            // detaches a user's selection even when its element survives.
            for (const [el, text] of [
                [node.label, label],
                [node.value, value],
            ]) {
                if (el.textContent === text) continue;
                if (el.firstChild) el.firstChild.nodeValue = text;
                else el.appendChild(document.createTextNode(text));
            }
            const title = row.title || '';
            if (node.label.title !== title) node.label.title = title;
            const hidden = !this.expanded && !row.compact;
            if (node.el.hidden !== hidden) node.el.hidden = hidden;
            const next = previous ? previous.nextSibling : this.body.firstChild;
            if (next !== node.el) this.body.insertBefore(node.el, next);
            previous = node.el;
        }
        for (const [id, node] of this.nodes) {
            if (live.has(id)) continue;
            node.el.remove();
            this.nodes.delete(id);
        }
    }

    diagnostics() {
        // Only performance data shown by the panel: no URLs, tokens or storage.
        return [
            'MoonlightWeb · ' + new Date().toISOString(),
            ...this.rows.map((row) => row.label + ' ' + row.value),
        ].join('\n');
    }

    async copyDiagnostics() {
        if (this.copyButton.disabled) return;
        // Keep the actual clipboard call in the user gesture for Safari.
        const report = this.diagnostics();
        this.copyButton.disabled = true;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(report);
            } else {
                const field = document.createElement('textarea');
                field.value = report;
                field.className = 'stats-copy-field';
                this.container.appendChild(field);
                const focused = document.activeElement;
                try {
                    field.focus();
                    field.select();
                    if (!document.execCommand('copy')) throw new Error('Copy unavailable');
                } finally {
                    field.remove();
                    if (focused instanceof HTMLElement && focused.isConnected) focused.focus();
                }
            }
            Toast.success(t('stream.diagnosticsCopied'));
        } catch {
            Toast.warning(t('stream.diagnosticsCopyFailed'));
        } finally {
            this.copyButton.disabled = false;
        }
    }
}

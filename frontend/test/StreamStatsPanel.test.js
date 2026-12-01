import { afterEach, describe, expect, it, vi } from 'vitest';
import { StreamStatsPanel } from '../js/ui/StreamStatsPanel.js';
import { Toast } from '../js/ui/Toast.js';

vi.mock('../js/ui/Toast.js', () => ({ Toast: { success: vi.fn(), warning: vi.fn() } }));
const row = (id, value, compact = true) => ({ id, label: id, value, compact });
function panel() {
    const root = document.createElement('div');
    document.body.appendChild(root);
    const p = new StreamStatsPanel(root, (on) => p.setExpanded(on));
    return p;
}
afterEach(() => {
    document.body.innerHTML = '';
    delete navigator.clipboard;
    delete document.execCommand;
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe('stream statistics panel', () => {
    it('keeps native touches inside the panel without feeding the remote trackpad', () => {
        const p = panel();
        const trackpad = vi.fn();
        document.body.addEventListener('touchend', trackpad);
        try {
            const event = new Event('touchend', { bubbles: true, cancelable: true });
            p.detailsButton.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
            expect(trackpad).not.toHaveBeenCalled();
        } finally {
            document.body.removeEventListener('touchend', trackpad);
        }
    });
    it('starts compact and expands details without replacing controls or values', () => {
        const p = panel();
        p.update([
            row('fps', 60),
            row('bitrate', 20),
            row('rtt', 8),
            row('drops', 0),
            row('codec', 'HEVC', false),
        ]);
        expect(p.body.querySelectorAll(':scope > :not([hidden])')).toHaveLength(4);
        const button = p.detailsButton;
        button.focus();
        button.click();
        expect(button.getAttribute('aria-expanded')).toBe('true');
        expect(p.body.querySelector('[data-stat="codec"]').hidden).toBe(false);
        p.update([
            row('fps', 59),
            row('bitrate', 20),
            row('rtt', 8),
            row('drops', 0),
            row('codec', 'HEVC', false),
        ]);
        expect(document.activeElement).toBe(button);
        button.click();
        expect(p.body.querySelector('[data-stat="codec"]').hidden).toBe(true);
    });

    it('mutates only changed text and preserves selected Text nodes across samples', () => {
        const p = panel();
        const rows = [row('fps', 60), row('rtt', 8)];
        p.update(rows);
        const value = p.body.querySelector('[data-stat="fps"] .stats-value');
        const text = value.firstChild;
        const range = document.createRange();
        range.selectNodeContents(value);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        const observer = new MutationObserver(() => {});
        observer.observe(p.body, {
            subtree: true,
            childList: true,
            attributes: true,
            characterData: true,
        });
        p.update(rows);
        expect(observer.takeRecords()).toHaveLength(0);
        p.update([row('fps', 59), row('rtt', 8)]);
        const changes = observer.takeRecords();
        expect(changes).toHaveLength(1);
        expect(changes[0].type).toBe('characterData');
        expect(value.firstChild).toBe(text);
        expect(value.textContent).toBe('59');
        expect(selection.anchorNode.isConnected).toBe(true);
        observer.disconnect();
    });

    it('adds, removes and reorders conditional rows while treating host text as text', () => {
        const p = panel();
        p.update([row('fps', 60), row('encoder', '<img src=x onerror=alert(1)>', false)]);
        expect(p.body.querySelector('img')).toBeNull();
        const fps = p.body.firstChild;
        p.update([row('auto', '1080p', false), row('fps', 60)]);
        expect(p.body.children[1]).toBe(fps);
        expect(p.body.querySelector('[data-stat="encoder"]')).toBeNull();
        expect(p.body.children).toHaveLength(2);
    });

    it('copies detailed diagnostics even while the panel is compact', async () => {
        const p = panel();
        p.update([row('fps', 60), row('encoder', 'NVENC', false)]);
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
        await p.copyDiagnostics();
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining('encoder NVENC'));
        expect(writeText.mock.calls[0][0]).toContain('fps 60');
        expect(Toast.success).toHaveBeenCalledOnce();
        expect(p.copyButton.disabled).toBe(false);
        expect(p.expanded).toBe(false);
    });

    it('reports clipboard denial and allows another attempt', async () => {
        const p = panel();
        Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) },
        });
        await p.copyDiagnostics();
        expect(Toast.warning).toHaveBeenCalledOnce();
        expect(Toast.success).not.toHaveBeenCalled();
        expect(p.copyButton.disabled).toBe(false);
    });

    it('falls back to browser copy and restores local focus without leaving a field behind', async () => {
        const p = panel();
        Object.defineProperty(document, 'execCommand', {
            configurable: true,
            value: vi.fn(() => true),
        });
        p.detailsButton.focus();
        await p.copyDiagnostics();
        expect(document.execCommand).toHaveBeenCalledWith('copy');
        expect(document.activeElement).toBe(p.detailsButton);
        expect(p.container.querySelector('textarea')).toBeNull();
    });
});

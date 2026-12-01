import { describe, it, expect, vi } from 'vitest';
vi.mock('../js/api/BackendClient.js', () => ({
    BackendClient: { getHosts: vi.fn(), getAppList: vi.fn() },
}));
import { accessDesktopChoices, selectAccessDesktop } from '../js/util/AccessDesktop.js';
import { BackendClient } from '../js/api/BackendClient.js';

describe('Password login desktop selection', () => {
    it('only offers native desktops and respects the configured screen', async () => {
        BackendClient.getHosts.mockResolvedValue({
            hosts: [
                { uuid: 'other', backendType: 'sunshine' },
                { uuid: 'dorm', backendType: 'native' },
            ],
        });
        BackendClient.getAppList.mockResolvedValue({
            apps: [
                { id: 1, device: { key: 'display-1' } },
                { id: 2, device: { key: 'display-2' } },
                { id: 3, device: { key: 'moonlightweb-virtual-display' } },
                { id: 4, device: { key: 'host-app-steam' } },
                { id: 5, device: { key: 'gamescope-steam' } },
                { id: 6, device: { key: 'display-6', off: true } },
                { id: 7, name: 'Game' },
            ],
        });
        const { host, displays } = await accessDesktopChoices();
        expect(host.uuid).toBe('dorm');
        expect(displays.map((app) => app.id)).toEqual([1, 2, 3]);
        expect(selectAccessDesktop(displays, 0).id).toBe(1);
        expect(selectAccessDesktop(displays, 2).id).toBe(2);
        expect(selectAccessDesktop(displays, 3).id).toBe(3);
        expect(selectAccessDesktop(displays, 99)).toBeNull();
    });
    it('does not auto-connect another computer when no native host exists', async () => {
        BackendClient.getHosts.mockResolvedValue({
            hosts: [{ uuid: 'other', backendType: 'sunshine' }],
        });
        expect(await accessDesktopChoices()).toEqual({ host: null, displays: [] });
        expect(selectAccessDesktop([], 0)).toBeNull();
    });
});

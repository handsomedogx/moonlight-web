import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MoonlightApp } from '../js/app.js';
import { BackendClient } from '../js/api/BackendClient.js';
import { probeUdp } from '../js/api/UdpProbe.js';

vi.mock('../js/api/UdpProbe.js', () => ({ probeUdp: vi.fn() }));

describe('LAN-only UDP probe policy', () => {
    let context;
    let status;
    const ask = () => MoonlightApp._probeUdpCached.call(context);

    beforeEach(() => {
        context = {};
        localStorage.clear();
        vi.mocked(probeUdp).mockReset().mockResolvedValue(true);
        status = vi.spyOn(BackendClient, 'getInternetStatus');
    });

    afterEach(() => {
        vi.restoreAllMocks();
        localStorage.clear();
    });

    it('contacts no STUN server for direct access, with or without UPnP', async () => {
        for (const enabled of [false, true]) {
            context = {};
            status.mockResolvedValue({ lan_only: true, lan_upnp_enabled: enabled });
            await expect(ask()).resolves.toBe(null);
        }
        expect(probeUdp).not.toHaveBeenCalled();
    });

    it('retries failures from before UPnP was enabled, preserving later failures', async () => {
        localStorage.setItem('mw_udp_failed', '{"host":{"skips":0}}');
        status.mockResolvedValue({ lan_only: true, lan_upnp_enabled: true });
        await ask();
        expect(localStorage.getItem('mw_udp_failed')).toBe(null);
        localStorage.setItem('mw_udp_failed', '{"host":{"skips":1}}');
        context = {};
        await ask();
        expect(localStorage.getItem('mw_udp_failed')).toBe('{"host":{"skips":1}}');
    });

    it('retries once more after local mappings are disabled and enabled again', async () => {
        localStorage.setItem('mw_lan_upnp_seen', '1');
        status.mockResolvedValue({ lan_only: true, lan_upnp_enabled: false });
        await ask();
        localStorage.setItem('mw_udp_failed', '{"host":{"skips":1}}');
        context = {};
        status.mockResolvedValue({ lan_only: true, lan_upnp_enabled: true });
        await ask();
        expect(localStorage.getItem('mw_udp_failed')).toBe(null);
    });

    it('keeps the public-network probe and its one-minute cache', async () => {
        status.mockResolvedValue({ lan_only: false });
        vi.mocked(probeUdp).mockResolvedValue(false);
        await expect(ask()).resolves.toBe(false);
        await expect(ask()).resolves.toBe(false);
        expect(status).toHaveBeenCalledTimes(1);
        expect(probeUdp).toHaveBeenCalledTimes(1);
    });

    it('contacts no fallback when the host policy cannot be read', async () => {
        status.mockRejectedValue(new Error('unavailable'));
        await expect(ask()).resolves.toBe(null);
        expect(probeUdp).not.toHaveBeenCalled();
    });

    it('keeps direct access usable when storage is denied', async () => {
        status.mockResolvedValue({ lan_only: true, lan_upnp_enabled: true });
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        await expect(ask()).resolves.toBe(null);
        expect(probeUdp).not.toHaveBeenCalled();
    });
});

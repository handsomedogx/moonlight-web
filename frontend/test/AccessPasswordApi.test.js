import { describe, it, expect, beforeEach, vi } from 'vitest';
vi.mock('../js/util/pairingCrypto.js', async (original) => ({
    ...(await original()),
    beginTemporaryIdentity: vi.fn(),
    clearTemporaryIdentity: vi.fn(),
    loadOrCreateIdentity: vi.fn(),
    rememberHostIdentity: vi.fn(),
}));
import { BackendClient } from '../js/api/BackendClient.js';
import {
    beginTemporaryIdentity,
    clearTemporaryIdentity,
    loadOrCreateIdentity,
    rememberHostIdentity,
} from '../js/util/pairingCrypto.js';

describe('Password API binding and logout', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        vi.clearAllMocks();
        loadOrCreateIdentity.mockResolvedValue({ publicKeyBase64: 'browser-key' });
        rememberHostIdentity.mockResolvedValue(true);
    });
    it('binds a temporary identity without sending a remember flag', async () => {
        const response = {
            status: 'ok',
            host_public_key: 'host-key',
            host_id: 'host',
            auto_connect_display: 0,
        };
        const post = vi.spyOn(BackendClient, 'post').mockResolvedValue(response);
        expect(await BackendClient.validateAccessPassword('password', 'PC')).toBe(response);
        expect(beginTemporaryIdentity).toHaveBeenCalledOnce();
        expect(post).toHaveBeenCalledWith('/api/auth/password', {
            password: 'password',
            machine_name: 'PC',
            public_key: 'browser-key',
        });
        expect(rememberHostIdentity).toHaveBeenCalledWith('host-key', 'host');
    });
    it('does not send a password when no browser key can be bound', async () => {
        loadOrCreateIdentity.mockResolvedValue(null);
        const post = vi.spyOn(BackendClient, 'post');
        await expect(BackendClient.validateAccessPassword('password', 'PC')).rejects.toThrow();
        expect(post).not.toHaveBeenCalled();
    });
    it('revokes the just-created session if host identity storage refuses it', async () => {
        rememberHostIdentity.mockResolvedValue(false);
        const post = vi
            .spyOn(BackendClient, 'post')
            .mockResolvedValue({ status: 'ok', host_public_key: 'changed', host_id: 'host' });
        await expect(BackendClient.validateAccessPassword('password', 'PC')).rejects.toThrow(
            'Host identity',
        );
        expect(post).toHaveBeenCalledWith('/api/auth/logout');
        expect(clearTemporaryIdentity).toHaveBeenCalledOnce();
    });
    it('clears local identity only after server logout succeeds', async () => {
        vi.spyOn(BackendClient, 'post').mockRejectedValue(new Error('offline'));
        await expect(BackendClient.logout()).rejects.toThrow('offline');
        expect(clearTemporaryIdentity).not.toHaveBeenCalled();
        BackendClient.post.mockResolvedValue({ status: 'ok' });
        await BackendClient.logout();
        expect(clearTemporaryIdentity).toHaveBeenCalledOnce();
    });
});

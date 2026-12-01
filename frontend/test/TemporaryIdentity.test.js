/* MoonlightWeb — GPLv3. */
import { webcrypto } from 'node:crypto';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../js/net/tunnelBridge.js', () => ({ tunnelHostId: () => null }));
import {
    beginTemporaryIdentity,
    clearTemporaryIdentity,
    loadOrCreateIdentity,
    rememberHostIdentity,
} from '../js/util/pairingCrypto.js';

// Keep the IndexedDB request/transaction boundaries, with records visible to
// successive reads as they are after a reload. Keys use real WebCrypto.
function keyStore(records) {
    const db = {
        transaction() {
            const tx = {
                objectStore: () => ({
                    get(key) {
                        const request = {};
                        queueMicrotask(() => {
                            request.result = records.get(key);
                            request.onsuccess();
                        });
                        return request;
                    },
                    put(value, key) {
                        records.set(key, value);
                        queueMicrotask(() => tx.oncomplete());
                    },
                    delete(key) {
                        records.delete(key);
                        queueMicrotask(() => tx.oncomplete());
                    },
                }),
            };
            return tx;
        },
    };
    return {
        open() {
            const request = {};
            queueMicrotask(() => {
                request.result = db;
                request.onsuccess();
            });
            return request;
        },
    };
}

describe('Temporary password identity', () => {
    let records;
    beforeEach(() => {
        records = new Map();
        sessionStorage.clear();
        vi.stubGlobal('location', new URL('https://dorm.example/'));
        vi.stubGlobal('crypto', webcrypto);
        vi.stubGlobal('indexedDB', keyStore(records));
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        sessionStorage.clear();
    });

    it('isolates a password key and retains it for refresh/reconnect', async () => {
        const remembered = await loadOrCreateIdentity();
        beginTemporaryIdentity();
        const temporary = await loadOrCreateIdentity();
        expect(temporary.keyId).not.toBe(remembered.keyId);
        expect(temporary.privateKey.extractable).toBe(false);
        expect(await rememberHostIdentity('host-key', 'dorm')).toBe(true);
        beginTemporaryIdentity();
        const reloaded = await loadOrCreateIdentity();
        expect(reloaded.keyId).toBe(temporary.keyId);
        expect(reloaded.hostPublicKey).toBe('host-key');
    });

    it('logout deletes the temporary key while preserving remembered identities', async () => {
        const remembered = await loadOrCreateIdentity();
        beginTemporaryIdentity();
        await loadOrCreateIdentity();
        expect(records.size).toBe(2);
        await clearTemporaryIdentity();
        expect(records.size).toBe(1);
        expect(sessionStorage.length).toBe(0);
        expect((await loadOrCreateIdentity()).keyId).toBe(remembered.keyId);
    });

    it('a later browser session cannot select the old temporary key', async () => {
        beginTemporaryIdentity();
        const previous = await loadOrCreateIdentity();
        sessionStorage.clear();
        beginTemporaryIdentity();
        expect((await loadOrCreateIdentity()).keyId).not.toBe(previous.keyId);
    });
});

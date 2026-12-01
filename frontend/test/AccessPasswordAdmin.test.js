/* MoonlightWeb — GPLv3. */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('../js/api/BackendClient.js', () => ({
    BackendClient: { get: vi.fn(), post: vi.fn() },
}));
vi.mock('../js/ui/Toast.js', () => ({
    Toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock('../js/util/AccessDesktop.js', () => ({ accessDesktopChoices: vi.fn() }));
import { AdminView } from '../js/ui/AdminView.js';
import { BackendClient } from '../js/api/BackendClient.js';
import { Toast } from '../js/ui/Toast.js';

describe('Access password administration', () => {
    let view;
    const field = (id) => document.getElementById(id);
    const mount = () => { document.body.innerHTML = view._renderAccessPassword(); };
    beforeEach(() => {
        vi.clearAllMocks();
        view = new AdminView(document.body, () => {});
        view._accessDisplays = [{ id: 7, name: 'Display 1' }];
        vi.spyOn(view, 'render').mockImplementation(mount);
        vi.spyOn(view, 'bindEvents').mockImplementation(() => {});
        vi.stubGlobal('confirm', vi.fn(() => true));
        mount();
    });
    afterEach(() => {
        view.destroy();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });
    const typePassword = (password, confirmation = password) => {
        field('admin-access-password-input').value = password;
        field('admin-access-password-confirm').value = confirmation;
    };
    it('rejects a short or mismatched password before sending it', async () => {
        typePassword('short');
        await view._saveAccessPassword();
        typePassword('long enough password', 'another');
        await view._saveAccessPassword();
        expect(BackendClient.post).not.toHaveBeenCalled();
        expect(Toast.warning).toHaveBeenCalledTimes(2);
    });
    it('saves a password and display, then clears the fields', async () => {
        typePassword('long enough password');
        field('admin-access-display').value = '7';
        BackendClient.post.mockResolvedValue({ access_password_enabled: true, access_default_display: 7 });
        await view._saveAccessPassword();
        expect(BackendClient.post).toHaveBeenCalledWith('/api/admin/access-password', { password: 'long enough password', default_display: 7 });
        expect(field('admin-access-password-input').value).toBe('');
        expect(field('admin-access-password-confirm').value).toBe('');
        expect(field('btn-clear-access-password')).not.toBeNull();
    });
    it('can update only the display without changing the password', async () => {
        view._accessPasswordEnabled = true;
        mount();
        BackendClient.post.mockResolvedValue({ access_password_enabled: true, access_default_display: 7 });
        field('admin-access-display').value = '7';
        await view._saveAccessPassword();
        expect(confirm).not.toHaveBeenCalled();
        expect(BackendClient.post).toHaveBeenCalledWith('/api/admin/access-password', { default_display: 7 });
    });
    it('allows cancelling revocation before changing or removing the password', async () => {
        view._accessPasswordEnabled = true;
        mount();
        confirm.mockReturnValue(false);
        typePassword('long enough replacement');
        await view._saveAccessPassword();
        await view._saveAccessPassword(true);
        expect(confirm).toHaveBeenCalledTimes(2);
        expect(BackendClient.post).not.toHaveBeenCalled();
    });
});

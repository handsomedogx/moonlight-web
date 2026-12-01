/* MoonlightWeb — GPLv3. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
vi.mock('../js/api/BackendClient.js', () => ({
    BackendClient: { getAuthStatus: vi.fn(), validateAccessPassword: vi.fn() },
}));
vi.mock('../js/ui/Toast.js', () => ({ Toast: { success: vi.fn() } }));
vi.mock('../js/i18n/i18n.js', () => ({ t: (key) => key }));
import { LoginView } from '../js/ui/LoginView.js';
import { BackendClient } from '../js/api/BackendClient.js';

describe('Fixed password login', () => {
    let view;
    let signedIn;
    const typePassword = (password) => {
        const input = document.querySelector('#login-password-input');
        input.value = password;
        input.dispatchEvent(new Event('input'));
    };
    const submit = () =>
        document
            .querySelector('#login-password-form')
            .dispatchEvent(new Event('submit', { cancelable: true }));
    beforeEach(async () => {
        vi.clearAllMocks();
        localStorage.clear();
        BackendClient.getAuthStatus.mockResolvedValue({
            authenticated: false,
            access_password_enabled: true,
            cert_auth_enabled: true,
            remaining: 3,
        });
        signedIn = vi.fn();
        document.body.innerHTML = '<main></main>';
        view = new LoginView(document.querySelector('main'), signedIn);
        await view.start();
    });
    afterEach(() => view.destroy());

    it('shows one password field with no name, PIN or remember choice', () => {
        expect(document.querySelectorAll('input')).toHaveLength(1);
        expect(document.querySelector('#login-password-input').type).toBe('password');
        expect(document.querySelector('#btn-toggle-auth-method')).toBeNull();
        expect(document.querySelector('#login-remember')).toBeNull();
    });
    it('passes the selected display to the app after successful login', async () => {
        const result = { status: 'ok', remembered: false, auto_connect_display: 7 };
        BackendClient.validateAccessPassword.mockResolvedValue(result);
        typePassword('a reusable password!');
        submit();
        await vi.waitFor(() => expect(signedIn).toHaveBeenCalledWith(result));
        expect(BackendClient.validateAccessPassword).toHaveBeenCalledWith(
            'a reusable password!',
            expect.any(String),
        );
        expect(document.querySelector('#login-password-input').value).toBe('');
        expect(localStorage.getItem('mw-session-name')).toBeNull();
    });
    it('clears a wrong password, shows its error and allows retry', async () => {
        BackendClient.validateAccessPassword.mockRejectedValueOnce(
            Object.assign(new Error('bad'), {
                statusCode: 401,
                responseBody: { error: 'invalid_password', remaining: 2 },
            }),
        );
        typePassword('wrong');
        submit();
        await vi.waitFor(() =>
            expect(document.querySelector('#login-error').textContent).toBe(
                'login.invalidPassword',
            ),
        );
        expect(document.querySelector('#login-password-input').value).toBe('');
        expect(signedIn).not.toHaveBeenCalled();
        BackendClient.validateAccessPassword.mockResolvedValue({
            status: 'ok',
            auto_connect_display: 0,
        });
        typePassword('correct password');
        submit();
        await vi.waitFor(() => expect(signedIn).toHaveBeenCalledOnce());
    });
    it('blocks attempts during the server lockout and restores the form afterwards', async () => {
        BackendClient.validateAccessPassword.mockRejectedValueOnce(
            Object.assign(new Error('bad'), {
                statusCode: 429,
                responseBody: { lockout_seconds: 30, remaining: 0 },
            }),
        );
        typePassword('wrong');
        submit();
        await vi.waitFor(() =>
            expect(document.querySelector('#login-password-input').disabled).toBe(true),
        );
        expect(signedIn).not.toHaveBeenCalled();
        typePassword('correct password');
        submit();
        expect(BackendClient.validateAccessPassword).toHaveBeenCalledTimes(1);
    });
});

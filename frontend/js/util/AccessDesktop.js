/* MoonlightWeb — GPLv3. */
import { BackendClient } from '../api/BackendClient.js';
import { Host } from '../models/Host.js';
import { App } from '../models/App.js';

/** Only desktop cards from this machine; never auto-launch a game or another PC. */
export async function accessDesktopChoices() {
    const result = await BackendClient.getHosts();
    const raw = result.hosts?.find((host) => host.backendType === 'native');
    if (!raw) return { host: null, displays: [] };
    const host = new Host(raw);
    const list = await BackendClient.getAppList(host.uuid);
    const displays = (list.apps || [])
        .map((app) => new App(app, host.uuid))
        .filter(
            (app) =>
                app.device?.key &&
                !app.isGamescope &&
                !app.device.key.startsWith('host-app-') &&
                !app.isOff,
        );
    return { host, displays };
}

/** Zero follows the primary physical display (the backend lists it first). */
export function selectAccessDesktop(displays, appId) {
    if (appId > 0) return displays.find((app) => app.id === appId) || null;
    return displays.find((app) => !app.isVirtualDisplay) || displays[0] || null;
}

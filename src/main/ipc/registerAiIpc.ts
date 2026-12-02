import { app, BrowserWindow, ipcMain } from 'electron';
import { IpcChannel, type AiConnectionInfo, type AiEvent, type AiSnapshot } from '@shared/ipc';
import { addToApp, listApps, setupText, type McpLaunch } from '../bridge/aiApps';
import type { AiLink } from '../bridge/AiLink';

export interface AiIpcDeps {
  link: AiLink;
  launch: () => McpLaunch;
  newKey: () => void;
  /** Receives the open project from the UI. */
  setSnapshot: (snapshot: AiSnapshot) => void;
}

export function broadcastAiEvent(event: AiEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IpcChannel.aiEvent, event);
  }
}

/** Connect screen and AI status for the UI. */
export function registerAiIpc({ link, launch, newKey, setSnapshot }: AiIpcDeps): void {
  const info = (): AiConnectionInfo => {
    const l = launch();
    return { key: l.key, setup: setupText(l), apps: listApps(app.getPath('appData'), l) };
  };

  ipcMain.handle(IpcChannel.aiConnection, (): AiConnectionInfo => info());

  ipcMain.handle(IpcChannel.aiNewKey, (): AiConnectionInfo => {
    newKey();
    return info();
  });

  ipcMain.handle(IpcChannel.aiAddToApp, (_event, id: unknown): AiConnectionInfo => {
    if (typeof id !== 'string') throw new Error('Expected an app id.');
    addToApp(app.getPath('appData'), id, launch());
    return info();
  });

  ipcMain.handle(IpcChannel.aiStatus, () => link.current());

  ipcMain.on(IpcChannel.aiPublish, (_event, snapshot: unknown) => {
    const s = snapshot as AiSnapshot | null;
    if (!s || typeof s !== 'object') return;
    setSnapshot({
      project: s.project && typeof s.project === 'object' ? s.project : null,
      folder: typeof s.folder === 'string' ? s.folder : null,
      missing: Array.isArray(s.missing) ? s.missing.filter((m): m is string => typeof m === 'string') : [],
    });
  });
}

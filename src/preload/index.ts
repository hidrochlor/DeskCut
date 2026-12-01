import { contextBridge, ipcRenderer } from 'electron';
import { API_VERSION, IpcChannel, type AppInfo, type DeskCutApi } from '@shared/ipc';

/** The only door between the UI and the rest of the computer. Keep it small and typed. */
const api: DeskCutApi = {
  apiVersion: API_VERSION,
  app: {
    getInfo: () => ipcRenderer.invoke(IpcChannel.appInfo) as Promise<AppInfo>,
  },
};

contextBridge.exposeInMainWorld('deskcut', api);

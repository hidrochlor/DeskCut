import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import {
  API_VERSION,
  IpcChannel,
  type AppInfo,
  type AppSettings,
  type DeskCutApi,
  type MediaEvent,
} from '@shared/ipc';

/** The only door between the UI and the rest of the computer. Keep it small and typed. */
const api: DeskCutApi = {
  apiVersion: API_VERSION,
  app: {
    getInfo: () => ipcRenderer.invoke(IpcChannel.appInfo) as Promise<AppInfo>,
  },
  media: {
    pickFiles: () => ipcRenderer.invoke(IpcChannel.mediaPick) as Promise<string[]>,
    import: (paths) => ipcRenderer.invoke(IpcChannel.mediaImport, paths) as Promise<void>,
    pathForFile: (file) => webUtils.getPathForFile(file),
    onEvent: (listener) => {
      const handler = (_event: IpcRendererEvent, payload: MediaEvent): void => listener(payload);
      ipcRenderer.on(IpcChannel.mediaEvent, handler);
      return () => ipcRenderer.removeListener(IpcChannel.mediaEvent, handler);
    },
  },
  settings: {
    get: () => ipcRenderer.invoke(IpcChannel.settingsGet) as Promise<AppSettings>,
    pickWatchFolder: () => ipcRenderer.invoke(IpcChannel.settingsPickWatchFolder) as Promise<string | null>,
    setWatchFolder: (path) =>
      ipcRenderer.invoke(IpcChannel.settingsSetWatchFolder, path) as Promise<AppSettings>,
  },
};

contextBridge.exposeInMainWorld('deskcut', api);

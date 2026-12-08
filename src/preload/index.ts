import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import {
  API_VERSION,
  IpcChannel,
  type AppInfo,
  type AiConnectionInfo,
  type AiEvent,
  type AiLinkStatus,
  type AppSettings,
  type DeskCutApi,
  type ExportCapabilities,
  type ExportEvent,
  type MediaEvent,
  type OpenedProject,
  type RecentProject,
  type EngineStatus,
  type SpeechEvent,
} from '@shared/ipc';
import type { Transcript } from '@shared/speech/transcript';
import type { ActionTrack } from '@shared/versions/action';
import type { MediaItem } from '@shared/types/project';
import type { ChatKeyInfo } from '@shared/chat/chat';

/** The only door between the UI and the rest of the computer. Keep it small and typed. */
const api: DeskCutApi = {
  apiVersion: API_VERSION,
  app: {
    getInfo: () => ipcRenderer.invoke(IpcChannel.appInfo) as Promise<AppInfo>,
    onBeforeClose: (listener) => {
      const handler = (): void => listener();
      ipcRenderer.on(IpcChannel.appBeforeClose, handler);
      return () => ipcRenderer.removeListener(IpcChannel.appBeforeClose, handler);
    },
    readyToClose: () => ipcRenderer.send(IpcChannel.appReadyToClose),
  },
  media: {
    pickFiles: () => ipcRenderer.invoke(IpcChannel.mediaPick) as Promise<string[]>,
    actionTrack: (item) => ipcRenderer.invoke(IpcChannel.mediaActionTrack, item) as Promise<ActionTrack>,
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
    pickProjectsFolder: () =>
      ipcRenderer.invoke(IpcChannel.settingsPickProjectsFolder) as Promise<string | null>,
    setProjectsFolder: (path) =>
      ipcRenderer.invoke(IpcChannel.settingsSetProjectsFolder, path) as Promise<AppSettings>,
    setBrandKit: (kit) => ipcRenderer.invoke(IpcChannel.settingsSetBrandKit, kit) as Promise<AppSettings>,
    setRecipes: (recipes) =>
      ipcRenderer.invoke(IpcChannel.settingsSetRecipes, recipes) as Promise<AppSettings>,
    setSpeech: (speech) => ipcRenderer.invoke(IpcChannel.settingsSetSpeech, speech) as Promise<AppSettings>,
    setExportDefaults: (defaults) =>
      ipcRenderer.invoke(IpcChannel.settingsSetExportDefaults, defaults) as Promise<AppSettings>,
  },
  speech: {
    status: () => ipcRenderer.invoke(IpcChannel.speechStatus) as Promise<EngineStatus>,
    install: (model) => ipcRenderer.invoke(IpcChannel.speechInstall, model) as Promise<EngineStatus>,
    cancelInstall: () => ipcRenderer.invoke(IpcChannel.speechCancelInstall) as Promise<void>,
    transcribe: (source, model, language) =>
      ipcRenderer.invoke(IpcChannel.speechTranscribe, source, model, language) as Promise<Transcript>,
    cached: (fingerprint, model, language) =>
      ipcRenderer.invoke(IpcChannel.speechCached, fingerprint, model, language) as Promise<Transcript | null>,
    cancel: (fingerprint) => ipcRenderer.invoke(IpcChannel.speechCancel, fingerprint) as Promise<void>,
    onEvent: (listener) => {
      const handler = (_event: IpcRendererEvent, payload: SpeechEvent): void => listener(payload);
      ipcRenderer.on(IpcChannel.speechEvent, handler);
      return () => ipcRenderer.removeListener(IpcChannel.speechEvent, handler);
    },
  },
  text: {
    store: (key, png, box) => ipcRenderer.invoke(IpcChannel.textStore, key, png, box) as Promise<string>,
  },
  export: {
    capabilities: () => ipcRenderer.invoke(IpcChannel.exportCapabilities) as Promise<ExportCapabilities>,
    start: (request) => ipcRenderer.invoke(IpcChannel.exportStart, request) as Promise<{ output: string }>,
    cancel: () => ipcRenderer.invoke(IpcChannel.exportCancel) as Promise<void>,
    onEvent: (listener) => {
      const handler = (_event: IpcRendererEvent, payload: ExportEvent): void => listener(payload);
      ipcRenderer.on(IpcChannel.exportEvent, handler);
      return () => ipcRenderer.removeListener(IpcChannel.exportEvent, handler);
    },
    defaultOutput: (folder, name) =>
      ipcRenderer.invoke(IpcChannel.exportDefaultOutput, folder, name) as Promise<string>,
    pickOutput: (suggested) =>
      ipcRenderer.invoke(IpcChannel.exportPickOutput, suggested) as Promise<string | null>,
    reveal: (path) => ipcRenderer.invoke(IpcChannel.exportReveal, path) as Promise<void>,
  },
  ai: {
    connection: () => ipcRenderer.invoke(IpcChannel.aiConnection) as Promise<AiConnectionInfo>,
    newKey: () => ipcRenderer.invoke(IpcChannel.aiNewKey) as Promise<AiConnectionInfo>,
    addToApp: (id) => ipcRenderer.invoke(IpcChannel.aiAddToApp, id) as Promise<AiConnectionInfo>,
    publish: (snapshot) => ipcRenderer.send(IpcChannel.aiPublish, snapshot),
    status: () =>
      ipcRenderer.invoke(IpcChannel.aiStatus) as Promise<{ status: AiLinkStatus; client: string | null }>,
    onEvent: (listener) => {
      const handler = (_event: IpcRendererEvent, payload: AiEvent): void => listener(payload);
      ipcRenderer.on(IpcChannel.aiEvent, handler);
      return () => ipcRenderer.removeListener(IpcChannel.aiEvent, handler);
    },
  },
  chat: {
    keyInfo: () => ipcRenderer.invoke(IpcChannel.chatKeyInfo) as Promise<ChatKeyInfo>,
    setKey: (provider, key) =>
      ipcRenderer.invoke(IpcChannel.chatSetKey, provider, key) as Promise<ChatKeyInfo>,
    clearKey: () => ipcRenderer.invoke(IpcChannel.chatClearKey) as Promise<ChatKeyInfo>,
    send: (request) => ipcRenderer.invoke(IpcChannel.chatSend, request) as Promise<{ turn: string }>,
    stop: () => ipcRenderer.invoke(IpcChannel.chatStop) as Promise<void>,
    reset: () => ipcRenderer.invoke(IpcChannel.chatReset) as Promise<void>,
  },
  project: {
    create: (name, type) =>
      ipcRenderer.invoke(IpcChannel.projectCreate, name, type) as Promise<OpenedProject>,
    open: (folder) =>
      ipcRenderer.invoke(IpcChannel.projectOpen, folder ?? null) as Promise<OpenedProject | null>,
    save: (folder, project) =>
      ipcRenderer.invoke(IpcChannel.projectSave, folder, project) as Promise<{ savedAt: string }>,
    recent: () => ipcRenderer.invoke(IpcChannel.projectRecent) as Promise<RecentProject[]>,
    rename: (folder, name) =>
      ipcRenderer.invoke(IpcChannel.projectRename, folder, name) as Promise<RecentProject[]>,
    remove: (folder, trash) =>
      ipcRenderer.invoke(IpcChannel.projectRemove, folder, trash) as Promise<RecentProject[]>,
    locateMedia: (item) =>
      ipcRenderer.invoke(IpcChannel.projectLocateMedia, item) as Promise<Partial<MediaItem> | null>,
  },
};

contextBridge.exposeInMainWorld('deskcut', api);

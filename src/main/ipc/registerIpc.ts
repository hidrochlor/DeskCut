import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import {
  IpcChannel,
  type AppInfo,
  type AppSettings,
  type MediaEvent,
  type OpenedProject,
  type RecentProject,
} from '@shared/ipc';
import { PICKER_FILTERS } from '@shared/media/fileTypes';
import type { MediaItem, ProjectType } from '@shared/types/project';
import type { FolderWatcher } from '../folders/FolderWatcher';
import type { MediaService } from '../media/MediaService';
import type { ProjectService } from '../projects/ProjectService';
import type { SettingsStore } from '../settings/SettingsStore';

export interface IpcDeps {
  media: MediaService;
  settings: SettingsStore;
  watcher: FolderWatcher;
  projects: ProjectService;
}

const PROJECT_TYPES: readonly ProjectType[] = ['talking', 'gaming', 'tutorial', 'event', 'other'];

/** Sends a media event to every open window. */
export function broadcastMediaEvent(event: MediaEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IpcChannel.mediaEvent, event);
  }
}

export function applyWatchFolder(watcher: FolderWatcher, settings: AppSettings): void {
  if (settings.watchFolder) watcher.start(settings.watchFolder);
  else watcher.stop();
}

/** Every request the UI can make. Inputs from the UI are checked before use. */
export function registerIpc({ media, settings, watcher, projects }: IpcDeps): void {
  ipcMain.handle(IpcChannel.appInfo, (): AppInfo => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
  }));

  ipcMain.handle(IpcChannel.mediaPick, async (event): Promise<string[]> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      properties: ['openFile', 'multiSelections'] as Array<'openFile' | 'multiSelections'>,
      filters: PICKER_FILTERS,
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle(IpcChannel.mediaImport, async (_event, paths: unknown): Promise<void> => {
    if (!Array.isArray(paths) || !paths.every((p): p is string => typeof p === 'string')) {
      throw new Error('media:import expects a list of file paths.');
    }
    await media.importPaths(paths, 'import');
  });

  ipcMain.handle(IpcChannel.settingsGet, (): AppSettings => settings.get());

  ipcMain.handle(IpcChannel.settingsPickWatchFolder, async (event): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      properties: ['openDirectory'] as Array<'openDirectory'>,
      title: 'Folder to watch for new recordings',
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle(IpcChannel.settingsSetWatchFolder, (_event, folder: unknown): AppSettings => {
    if (folder !== null && typeof folder !== 'string')
      throw new Error('Watch folder must be a path or null.');
    const next = settings.update({ watchFolder: folder });
    applyWatchFolder(watcher, next);
    return next;
  });

  ipcMain.handle(IpcChannel.settingsPickProjectsFolder, async (event): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'>,
      title: 'Folder for new DeskCut projects',
      defaultPath: settings.get().projectsFolder,
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle(IpcChannel.settingsSetProjectsFolder, (_event, folder: unknown): AppSettings => {
    if (folder !== null && typeof folder !== 'string')
      throw new Error('Projects folder must be a path or null.');
    return settings.update({ projectsFolder: folder });
  });

  ipcMain.handle(IpcChannel.projectCreate, (_event, name: unknown, type: unknown): OpenedProject => {
    if (typeof name !== 'string' || name.length > 200) throw new Error('Project name must be text.');
    const kind = PROJECT_TYPES.includes(type as ProjectType) ? (type as ProjectType) : 'other';
    return projects.create(name, kind);
  });

  ipcMain.handle(IpcChannel.projectOpen, async (event, folder: unknown): Promise<OpenedProject | null> => {
    if (folder !== undefined && folder !== null && typeof folder !== 'string')
      throw new Error('Project folder must be a path.');
    let path = folder ?? null;
    if (!path) {
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = {
        title: 'Open a DeskCut project',
        properties: ['openFile'] as Array<'openFile'>,
        filters: [{ name: 'DeskCut project', extensions: ['json'] }],
      };
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      path = result.canceled ? null : (result.filePaths[0] ?? null);
    }
    return path ? projects.open(path) : null;
  });

  ipcMain.handle(IpcChannel.projectSave, (_event, folder: unknown, project: unknown) => {
    if (typeof folder !== 'string') throw new Error('Project folder must be a path.');
    return projects.save(folder, project);
  });

  ipcMain.handle(IpcChannel.projectRecent, (): RecentProject[] => projects.recent());

  ipcMain.handle(
    IpcChannel.projectLocateMedia,
    async (event, item: unknown): Promise<Partial<MediaItem> | null> => {
      if (!isMediaItem(item)) throw new Error('Expected a media item.');
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = {
        title: `Where is ${item.name ?? 'this file'} now?`,
        properties: ['openFile'] as Array<'openFile'>,
        filters: PICKER_FILTERS,
      };
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
      const path = result.canceled ? null : result.filePaths[0];
      return path ? media.relink(item, path) : null;
    },
  );
}

function isMediaItem(value: unknown): value is MediaItem {
  const v = value as MediaItem | null;
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.id === 'string' &&
    typeof v.path === 'string' &&
    (v.kind === 'video' || v.kind === 'audio' || v.kind === 'image')
  );
}

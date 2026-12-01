import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { IpcChannel, type AppInfo, type AppSettings, type MediaEvent } from '@shared/ipc';
import { PICKER_FILTERS } from '@shared/media/fileTypes';
import type { FolderWatcher } from '../folders/FolderWatcher';
import type { MediaService } from '../media/MediaService';
import type { SettingsStore } from '../settings/SettingsStore';

export interface IpcDeps {
  media: MediaService;
  settings: SettingsStore;
  watcher: FolderWatcher;
}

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
export function registerIpc({ media, settings, watcher }: IpcDeps): void {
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
}

import { dirname } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import {
  IpcChannel,
  type ExportCapabilities,
  type ExportEvent,
  type ExportRequest,
  type AppInfo,
  type AppSettings,
  type MediaEvent,
  type OpenedProject,
  type RecentProject,
} from '@shared/ipc';
import { PICKER_FILTERS } from '@shared/media/fileTypes';
import type { ActionTrack } from '@shared/versions/action';
import type { MediaItem, ProjectType } from '@shared/types/project';
import type { FolderWatcher } from '../folders/FolderWatcher';
import { defaultOutput, type ExportService } from '../export/ExportService';
import type { MediaService } from '../media/MediaService';
import type { ProjectService } from '../projects/ProjectService';
import type { SettingsStore } from '../settings/SettingsStore';
import type { TextCache } from '../text/TextCache';
import { parseRecipes } from '@shared/recipes/recipe';
import { parseKit } from '@shared/style/brandKit';

export interface IpcDeps {
  media: MediaService;
  settings: SettingsStore;
  watcher: FolderWatcher;
  projects: ProjectService;
  exporter: ExportService;
  text: TextCache;
}

const PROJECT_TYPES: readonly ProjectType[] = ['talking', 'gaming', 'tutorial', 'event', 'other'];

/** Sends an export event to every open window. */
export function broadcastExportEvent(event: ExportEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IpcChannel.exportEvent, event);
  }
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
export function registerIpc({ media, settings, watcher, projects, exporter, text }: IpcDeps): void {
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
      ...(settings.get().lastImportFolder ? { defaultPath: settings.get().lastImportFolder } : {}),
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled) return [];
    const first = result.filePaths[0];
    if (first) settings.update({ lastImportFolder: dirname(first) });
    return result.filePaths;
  });

  ipcMain.handle(IpcChannel.mediaImport, async (_event, paths: unknown): Promise<void> => {
    if (!Array.isArray(paths) || !paths.every((p): p is string => typeof p === 'string')) {
      throw new Error('media:import expects a list of file paths.');
    }
    await media.importPaths(paths, 'import');
  });

  ipcMain.handle(IpcChannel.mediaActionTrack, (_event, item: unknown): Promise<ActionTrack> => {
    const i = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    if (typeof i['path'] !== 'string' || typeof i['fingerprint'] !== 'string')
      throw new Error('Expected an imported file.');
    return media.actionTrack({
      path: i['path'],
      fingerprint: i['fingerprint'],
      ...(typeof i['proxyPath'] === 'string' ? { proxyPath: i['proxyPath'] } : {}),
    });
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

  ipcMain.handle(IpcChannel.settingsSetBrandKit, (_event, kit: unknown): AppSettings => {
    return settings.update({ brandKit: parseKit(kit) });
  });
  ipcMain.handle(IpcChannel.settingsSetRecipes, (_event, recipes: unknown): AppSettings => {
    return settings.update({ recipes: parseRecipes(recipes) });
  });

  ipcMain.handle(IpcChannel.textStore, (_event, key: unknown, png: unknown, box: unknown): string => {
    if (typeof key !== 'string' || !(png instanceof Uint8Array))
      throw new Error('Expected a key and PNG bytes.');
    return text.store(key, png, box);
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

  ipcMain.handle(IpcChannel.projectRename, (_event, folder: unknown, name: unknown): RecentProject[] => {
    if (typeof folder !== 'string' || typeof name !== 'string' || name.length > 200)
      throw new Error('Expected a project folder and a name.');
    return projects.rename(folder, name);
  });

  ipcMain.handle(
    IpcChannel.projectRemove,
    (_event, folder: unknown, trash: unknown): Promise<RecentProject[]> => {
      if (typeof folder !== 'string') throw new Error('Expected a project folder.');
      return projects.remove(folder, trash === true, (path) => shell.trashItem(path));
    },
  );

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

  // Export: only paths the app suggested or the user picked in a save dialog may be written.
  const approvedOutputs = new Set<string>();

  ipcMain.handle(IpcChannel.exportCapabilities, (): Promise<ExportCapabilities> => exporter.capabilities());

  ipcMain.handle(IpcChannel.exportDefaultOutput, (_event, folder: unknown, name: unknown): string => {
    if (typeof folder !== 'string' || typeof name !== 'string')
      throw new Error('Expected a folder and a name.');
    const path = defaultOutput(folder, name);
    approvedOutputs.add(path);
    return path;
  });

  ipcMain.handle(IpcChannel.exportPickOutput, async (event, suggested: unknown): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: 'Save the video as',
      defaultPath: typeof suggested === 'string' ? suggested : app.getPath('videos'),
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    };
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    const path = result.filePath.toLowerCase().endsWith('.mp4') ? result.filePath : `${result.filePath}.mp4`;
    approvedOutputs.add(path);
    return path;
  });

  ipcMain.handle(IpcChannel.exportStart, (_event, request: unknown) => {
    const r = request as ExportRequest | null;
    if (!r || typeof r !== 'object' || typeof r.output !== 'string' || typeof r.versionId !== 'string')
      throw new Error('Expected an export request.');
    if (!approvedOutputs.has(r.output)) throw new Error('Pick where to save the video first.');
    if (!['16:9', '9:16', '1:1'].includes(r.aspect)) throw new Error('Unknown video shape.');
    if (!['720p', '1080p', 'original'].includes(r.quality)) throw new Error('Unknown quality.');
    return exporter.start({ ...r, hardware: r.hardware === true });
  });

  ipcMain.handle(IpcChannel.exportCancel, () => exporter.cancel());

  ipcMain.handle(IpcChannel.exportReveal, (_event, path: unknown) => {
    if (typeof path !== 'string' || !approvedOutputs.has(path)) throw new Error('Unknown file.');
    shell.showItemInFolder(path);
  });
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

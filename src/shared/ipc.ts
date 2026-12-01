/**
 * The contract between the UI (renderer) and the main process.
 *
 * Versioned: add new calls and bump API_VERSION; never change the shape of an existing call.
 *   v1  app.getInfo
 *   v2  media.*, settings.*
 */
import type { PrepareJob } from './types/media';
import type { MediaItem } from './types/project';

export const API_VERSION = 2;

export const IpcChannel = {
  appInfo: 'app:info',
  mediaPick: 'media:pick',
  mediaImport: 'media:import',
  mediaEvent: 'media:event',
  settingsGet: 'settings:get',
  settingsPickWatchFolder: 'settings:pick-watch-folder',
  settingsSetWatchFolder: 'settings:set-watch-folder',
} as const;

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
}

/** App-wide settings, saved in the user's app data folder. */
export interface AppSettings {
  schemaVersion: 1;
  /** Folder whose new recordings are imported automatically; null = off. */
  watchFolder: string | null;
}

export type ImportSource = 'import' | 'watch';

/** Pushed from main to the UI while files are imported and prepared. */
export type MediaEvent =
  | { type: 'added'; item: MediaItem; source: ImportSource }
  | { type: 'updated'; id: string; patch: Partial<MediaItem> }
  | { type: 'job'; job: PrepareJob }
  | { type: 'skipped'; path: string; reason: string };

export interface DeskCutApi {
  readonly apiVersion: number;
  app: {
    getInfo(): Promise<AppInfo>;
  };
  media: {
    /** Opens the system file picker; resolves to the chosen paths (empty if cancelled). */
    pickFiles(): Promise<string[]>;
    /** Starts importing; progress arrives through onEvent. */
    import(paths: string[]): Promise<void>;
    /** Path of a file dropped onto the window. */
    pathForFile(file: File): string;
    onEvent(listener: (event: MediaEvent) => void): () => void;
  };
  settings: {
    get(): Promise<AppSettings>;
    /** Opens a folder picker; resolves to the folder or null if cancelled. */
    pickWatchFolder(): Promise<string | null>;
    setWatchFolder(path: string | null): Promise<AppSettings>;
  };
}

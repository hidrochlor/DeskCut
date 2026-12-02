/**
 * The contract between the UI (renderer) and the main process.
 *
 * Versioned: add new calls and bump API_VERSION; never change the shape of an existing call.
 *   v1  app.getInfo
 *   v2  media.*, settings.*
 *   v3  project.*, app.onBeforeClose / app.readyToClose, settings.recentProjects
 */
import type { PrepareJob } from './types/media';
import type { MediaItem, Project, ProjectType } from './types/project';

export const API_VERSION = 3;

export const IpcChannel = {
  appInfo: 'app:info',
  mediaPick: 'media:pick',
  mediaImport: 'media:import',
  mediaEvent: 'media:event',
  settingsGet: 'settings:get',
  settingsPickWatchFolder: 'settings:pick-watch-folder',
  settingsSetWatchFolder: 'settings:set-watch-folder',
  settingsPickProjectsFolder: 'settings:pick-projects-folder',
  settingsSetProjectsFolder: 'settings:set-projects-folder',
  projectCreate: 'project:create',
  projectOpen: 'project:open',
  projectSave: 'project:save',
  projectRecent: 'project:recent',
  projectLocateMedia: 'project:locate-media',
  appBeforeClose: 'app:before-close',
  appReadyToClose: 'app:ready-to-close',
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
  /** Added in v3 (optional, so older settings files still load). Newest first. */
  recentProjects?: RecentProject[];
  /** Where new projects are made (each gets its own folder inside). Always filled in by the app. */
  projectsFolder?: string;
}

/** One entry in the Start screen's Recent list. */
export interface RecentProject {
  /** The project folder (holds project.json). */
  folder: string;
  name: string;
  type: ProjectType;
  /** Length of the active version when it was last saved. */
  durationSec: number;
  /** ISO time of the last save. */
  updatedAt: string;
}

/** A project that was just created or opened. */
export interface OpenedProject {
  folder: string;
  project: Project;
  /** Media ids whose files couldn't be found (moved, renamed or on a missing drive). */
  missing: string[];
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
    /** Called when the window is about to close, so unsaved work can be written first. */
    onBeforeClose(listener: () => void): () => void;
    /** Tells the app it may close now. */
    readyToClose(): void;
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
    /** Folder picker for where new projects go; null if cancelled. */
    pickProjectsFolder(): Promise<string | null>;
    /** null goes back to the default (Videos/DeskCut). */
    setProjectsFolder(path: string | null): Promise<AppSettings>;
  };
  project: {
    /** Makes a new project folder inside the projects folder (see settings) and opens it. */
    create(name: string, type: ProjectType): Promise<OpenedProject>;
    /** Opens a project folder; without one, asks the user to pick it. Null if cancelled. */
    open(folder?: string): Promise<OpenedProject | null>;
    /** Writes project.json in a folder that was created or opened in this session. */
    save(folder: string, project: Project): Promise<{ savedAt: string }>;
    recent(): Promise<RecentProject[]>;
    /** Asks the user where a missing file went. Resolves to the changes to apply, or null if cancelled. */
    locateMedia(item: MediaItem): Promise<Partial<MediaItem> | null>;
  };
}

/**
 * The contract between the UI (renderer) and the main process.
 *
 * Versioned: add new calls and bump API_VERSION; never change the shape of an existing call.
 *   v1  app.getInfo
 *   v2  media.*, settings.*
 *   v3  project.*, app.onBeforeClose / app.readyToClose, settings.recentProjects / projectsFolder
 *   v4  export.*
 *   v5  ai.* (connection, permissions snapshot, status and activity events)
 *   v6  settings.brandKit / setBrandKit, text.store
 */
import type { PrepareJob } from './types/media';
import type { AspectRatio, MediaItem, Project, ProjectType } from './types/project';
import type { BrandKit } from './style/brandKit';
import type { Proposal } from './types/proposals';

export const API_VERSION = 6;

export const IpcChannel = {
  appInfo: 'app:info',
  mediaPick: 'media:pick',
  mediaImport: 'media:import',
  mediaEvent: 'media:event',
  settingsGet: 'settings:get',
  settingsPickWatchFolder: 'settings:pick-watch-folder',
  settingsSetWatchFolder: 'settings:set-watch-folder',
  settingsPickProjectsFolder: 'settings:pick-projects-folder',
  settingsSetBrandKit: 'settings:set-brand-kit',
  textStore: 'text:store',
  settingsSetProjectsFolder: 'settings:set-projects-folder',
  projectCreate: 'project:create',
  projectOpen: 'project:open',
  projectSave: 'project:save',
  projectRecent: 'project:recent',
  projectLocateMedia: 'project:locate-media',
  exportCapabilities: 'export:capabilities',
  exportStart: 'export:start',
  exportCancel: 'export:cancel',
  exportEvent: 'export:event',
  exportPickOutput: 'export:pick-output',
  exportDefaultOutput: 'export:default-output',
  exportReveal: 'export:reveal',
  aiConnection: 'ai:connection',
  aiNewKey: 'ai:new-key',
  aiAddToApp: 'ai:add-to-app',
  aiPublish: 'ai:publish',
  aiStatus: 'ai:status',
  aiEvent: 'ai:event',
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
  /** Added in v6: how every video looks by default. Always filled in by the app. */
  brandKit?: BrandKit;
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

/** 720p / 1080p = short side in pixels; original = the project's resolution. */
export type ExportQuality = '720p' | '1080p' | 'original';

export interface ExportRequest {
  project: Project;
  versionId: string;
  /** Usually the version's own shape; can be changed for this export. */
  aspect: AspectRatio;
  quality: ExportQuality;
  /** Use the graphics chip's video encoder when there is one (faster, a bit larger files). */
  hardware: boolean;
  /** Where the MP4 goes: from export.defaultOutput or export.pickOutput. */
  output: string;
}

export interface ExportCapabilities {
  /** Name of the hardware encoder found (e.g. "Intel Quick Sync"), or null. */
  hardware: string | null;
}

export type ExportEvent =
  | { type: 'progress'; progress: number; etaSec: number | null }
  | { type: 'done'; output: string; elapsedSec: number }
  | { type: 'failed'; error: string }
  | { type: 'cancelled' };

/** An AI app DeskCut knows how to add itself to. */
export interface AiAppTarget {
  id: string;
  name: string;
  /** The app seems to be installed on this PC. */
  found: boolean;
  /** DeskCut is already in its settings (with the current key). */
  added: boolean;
}

export interface AiConnectionInfo {
  /** Secret the MCP program sends with every call. One per PC; works for whichever project is open. */
  key: string;
  /** The "mcpServers" entry to paste into any MCP-capable app. */
  setup: string;
  apps: AiAppTarget[];
}

export type AiLinkStatus = 'disconnected' | 'waiting' | 'connected';

export type AiEvent =
  | { type: 'status'; status: AiLinkStatus; client: string | null }
  | { type: 'activity'; at: string; text: string }
  /** A new or updated proposal from the AI, for Review. */
  | { type: 'proposal'; proposal: Proposal }
  /** The AI drafted a brand kit (kit interview) for the user to look at and save. */
  | { type: 'kit'; kit: BrandKit };

/** What the app shares with the AI side in main: the open project and session details. */
export interface AiSnapshot {
  project: Project | null;
  folder: string | null;
  missing: string[];
}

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
    setBrandKit(kit: BrandKit): Promise<AppSettings>;
  };
  text: {
    /** Keeps a drawn text clip (PNG) so export and the AI's frames can use it. Resolves to its file. */
    store(key: string, png: Uint8Array): Promise<string>;
  };
  export: {
    capabilities(): Promise<ExportCapabilities>;
    /** Resolves when the file is written. Progress arrives through onEvent. */
    start(request: ExportRequest): Promise<{ output: string }>;
    cancel(): Promise<void>;
    onEvent(listener: (event: ExportEvent) => void): () => void;
    /** A free file name for this export inside the project folder. */
    defaultOutput(folder: string, name: string): Promise<string>;
    /** Save dialog; null if cancelled. */
    pickOutput(suggested: string): Promise<string | null>;
    /** Shows the file in Explorer / Finder. */
    reveal(path: string): Promise<void>;
  };
  ai: {
    connection(): Promise<AiConnectionInfo>;
    /** Makes a new key; the old setup stops working. */
    newKey(): Promise<AiConnectionInfo>;
    /** Adds DeskCut to a detected AI app's settings. The app must be restarted after. */
    addToApp(id: string): Promise<AiConnectionInfo>;
    /** Shares the open project with the AI side (called when it changes). */
    publish(snapshot: AiSnapshot): void;
    status(): Promise<{ status: AiLinkStatus; client: string | null }>;
    onEvent(listener: (event: AiEvent) => void): () => void;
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

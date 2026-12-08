import type { Recipe } from './recipes/recipe';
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
 *   v7  speech.* (local speech-to-text), settings.speech / setSpeech
 *   v8  project.rename / project.remove (Recent list on the Start screen)
 *   v9  media.actionTrack (where the action is, for vertical crops)
 *   v10 settings.exportDefaults / setExportDefaults
 *   v11 chat.* (in-app chat with the creator's own key), ai event 'chat'
 */
import type { PrepareJob } from './types/media';
import type { AspectRatio, MediaItem, Project, ProjectBoard, ProjectType } from './types/project';
import type { BrandKit } from './style/brandKit';
import type { SpeechModel, Transcript } from './speech/transcript';
import type { ActionTrack } from './versions/action';
import type { Proposal } from './types/proposals';
import type { ChatEvent, ChatKeyInfo, ChatProvider, ChatSendRequest } from './chat/chat';

export const API_VERSION = 11;

export const IpcChannel = {
  appInfo: 'app:info',
  mediaPick: 'media:pick',
  mediaImport: 'media:import',
  mediaActionTrack: 'media:action-track',
  mediaEvent: 'media:event',
  settingsGet: 'settings:get',
  settingsPickWatchFolder: 'settings:pick-watch-folder',
  settingsSetWatchFolder: 'settings:set-watch-folder',
  settingsPickProjectsFolder: 'settings:pick-projects-folder',
  settingsSetBrandKit: 'settings:set-brand-kit',
  settingsSetRecipes: 'settings:set-recipes',
  textStore: 'text:store',
  settingsSetSpeech: 'settings:set-speech',
  settingsSetExportDefaults: 'settings:set-export-defaults',
  speechStatus: 'speech:status',
  speechInstall: 'speech:install',
  speechCancelInstall: 'speech:cancel-install',
  speechTranscribe: 'speech:transcribe',
  speechCached: 'speech:cached',
  speechCancel: 'speech:cancel',
  speechEvent: 'speech:event',
  settingsSetProjectsFolder: 'settings:set-projects-folder',
  projectCreate: 'project:create',
  projectOpen: 'project:open',
  projectSave: 'project:save',
  projectRecent: 'project:recent',
  projectRename: 'project:rename',
  projectRemove: 'project:remove',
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
  chatKeyInfo: 'chat:key-info',
  chatSetKey: 'chat:set-key',
  chatClearKey: 'chat:clear-key',
  chatSend: 'chat:send',
  chatStop: 'chat:stop',
  chatReset: 'chat:reset',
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
  /** Added in v7: speech-to-text choices. Always filled in by the app. */
  speech?: SpeechSettings;
  /** Added in v10: what the Export panel starts with. Always filled in by the app. */
  exportDefaults?: ExportDefaults;
  /** P9: recipes kept for all projects. */
  recipes?: Recipe[];
  /** The folder files were last imported from; the picker opens there. */
  lastImportFolder?: string;
}

export interface ExportDefaults {
  quality: ExportQuality;
  /** Use the PC's video encoder (Intel Quick Sync) when there is one. */
  hardware: boolean;
}

export interface SpeechSettings {
  model: SpeechModel;
  /** "auto" or a two-letter language code (see SPEECH_LANGUAGES). */
  language: string;
}

/** Whether speech-to-text can run on this computer. */
export interface EngineStatus {
  /** ready · missing (needs the one-time download) · unsupported (no build for this computer). */
  engine: 'ready' | 'missing' | 'unsupported';
  /** Which models are downloaded. */
  models: Record<SpeechModel, boolean>;
}

export interface InstallProgress {
  stage: 'engine' | 'model' | 'checking';
  received: number;
  total: number;
}

/** A media file to write down: where it is and its cache name. */
export interface SpeechSource {
  path: string;
  fingerprint: string;
}

export type SpeechEvent =
  | { type: 'status'; status: EngineStatus }
  | { type: 'install'; progress: InstallProgress }
  | { type: 'progress'; fingerprint: string; percent: number }
  | { type: 'done'; fingerprint: string }
  | { type: 'error'; fingerprint: string | null; message: string };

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
  | { type: 'kit'; kit: BrandKit }
  /** P9: the AI saved a recipe (for this project, or for all projects). */
  | { type: 'recipe'; recipe: Recipe; scope: 'project' | 'all' }
  /** P10: the AI filled in or changed the board. */
  | { type: 'board'; board: ProjectBoard }
  /** P10: progress of an in-app chat reply. */
  | { type: 'chat'; event: ChatEvent };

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
    /** Where the action is in an imported video over time (cached; may take a while the first time). */
    actionTrack(item: Pick<MediaItem, 'path' | 'proxyPath' | 'fingerprint'>): Promise<ActionTrack>;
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
    /** P9: recipes kept for all projects. */
    setRecipes?(recipes: Recipe[]): Promise<AppSettings>;
    setSpeech(speech: SpeechSettings): Promise<AppSettings>;
    setExportDefaults(defaults: ExportDefaults): Promise<AppSettings>;
  };
  speech: {
    status(): Promise<EngineStatus>;
    /** One-time download of the engine and this model. Progress arrives through onEvent. */
    install(model: SpeechModel): Promise<EngineStatus>;
    cancelInstall(): Promise<void>;
    /** Words with times for one imported file (cached). Progress arrives through onEvent. */
    transcribe(source: SpeechSource, model: SpeechModel, language: string): Promise<Transcript>;
    /** A finished transcript, without starting one. */
    cached(fingerprint: string, model: SpeechModel, language: string): Promise<Transcript | null>;
    cancel(fingerprint: string): Promise<void>;
    onEvent(listener: (event: SpeechEvent) => void): () => void;
  };
  text: {
    /** Keeps a drawn text clip (PNG) so export and the AI's frames can use it. Resolves to its file. */
    store(
      key: string,
      png: Uint8Array,
      box?: { left: number; top: number; width: number; height: number },
    ): Promise<string>;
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
  /** v11: the in-app chat. Replies arrive through ai.onEvent as { type: 'chat' }. */
  chat?: {
    keyInfo(): Promise<ChatKeyInfo>;
    /** Checks the key with the provider, then keeps it encrypted on this PC. */
    setKey(provider: ChatProvider, key: string): Promise<ChatKeyInfo>;
    clearKey(): Promise<ChatKeyInfo>;
    /** Resolves when the reply has finished, failed or been stopped. */
    send(request: ChatSendRequest): Promise<{ turn: string }>;
    stop(): Promise<void>;
    /** Forgets the conversation (new chat, or another project opened). */
    reset(): Promise<void>;
  };
  project: {
    /** Makes a new project folder inside the projects folder (see settings) and opens it. */
    create(name: string, type: ProjectType): Promise<OpenedProject>;
    /** Opens a project folder; without one, asks the user to pick it. Null if cancelled. */
    open(folder?: string): Promise<OpenedProject | null>;
    /** Writes project.json in a folder that was created or opened in this session. */
    save(folder: string, project: Project): Promise<{ savedAt: string }>;
    recent(): Promise<RecentProject[]>;
    /** Renames a project on the Recent list (its folder keeps its name). Resolves to the new list. */
    rename(folder: string, name: string): Promise<RecentProject[]>;
    /** Takes a project off the Recent list; with trash, its folder goes to the Recycle Bin. */
    remove(folder: string, trash: boolean): Promise<RecentProject[]>;
    /** Asks the user where a missing file went. Resolves to the changes to apply, or null if cancelled. */
    locateMedia(item: MediaItem): Promise<Partial<MediaItem> | null>;
  };
}

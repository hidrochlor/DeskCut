import type { AppInfo, AppSettings } from '@shared/ipc';
import type { MediaJobs } from '@shared/media/mediaStatus';
import { createProject } from '@shared/project/createProject';
import type { Project } from '@shared/types/project';

/** Ids come from the panel registry (src/renderer/panels/registerPanels.ts). */
export type PanelId = string;

/** Where a floating panel was opened from, for panels placed next to the thing clicked. */
export interface PanelAnchor {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** disconnected = no AI set up · waiting = set up, AI app not talking yet · connected */
export type AiStatus = 'disconnected' | 'waiting' | 'connected';

export interface UiState {
  openPanel: PanelId | null;
  anchor: PanelAnchor | null;
  /** Files are being dragged over the window. */
  dropActive: boolean;
}

export interface AiState {
  status: AiStatus;
  /** Name the AI app reports about itself (e.g. its product name). Shown only as connection info. */
  clientName: string | null;
  /** New things from the AI the user hasn't looked at; drives the dot on the ✦ icon. */
  unread: number;
}

export interface SkippedFile {
  path: string;
  reason: string;
}

/** Runtime state of importing; the media items themselves live in project.media. */
export interface MediaState {
  /** False when the UI runs outside the app (plain browser) and can't reach files. */
  available: boolean;
  /** Preparation jobs per media id. */
  jobs: Record<string, MediaJobs>;
  /** Most recent files that couldn't be imported, newest first. */
  skipped: SkippedFile[];
}

export interface AppState {
  ui: UiState;
  ai: AiState;
  project: Project;
  media: MediaState;
  settings: AppSettings | null;
  appInfo: AppInfo | null;
}

export function createInitialState(): AppState {
  return {
    ui: { openPanel: null, anchor: null, dropActive: false },
    ai: { status: 'disconnected', clientName: null, unread: 0 },
    project: createProject('Untitled project'),
    media: { available: false, jobs: {}, skipped: [] },
    settings: null,
    appInfo: null,
  };
}

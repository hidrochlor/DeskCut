import type { AppInfo } from '@shared/ipc';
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
}

export interface AiState {
  status: AiStatus;
  /** Name the AI app reports about itself (e.g. its product name). Shown only as connection info. */
  clientName: string | null;
  /** New things from the AI the user hasn't looked at; drives the dot on the ✦ icon. */
  unread: number;
}

export interface AppState {
  ui: UiState;
  ai: AiState;
  project: Project;
  appInfo: AppInfo | null;
}

export function createInitialState(): AppState {
  return {
    ui: { openPanel: null, anchor: null },
    ai: { status: 'disconnected', clientName: null, unread: 0 },
    project: createProject('Untitled project'),
    appInfo: null,
  };
}

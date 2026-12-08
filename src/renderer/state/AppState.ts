import { emptyHistory, type HistoryState } from '@shared/commands/history';
import type { AppInfo, AppSettings, RecentProject } from '@shared/ipc';
import type { BrandKit } from '@shared/style/brandKit';
import type { InstallProgress } from '@shared/ipc';
import type { SpeechModel } from '@shared/speech/transcript';
import type { MediaJobs } from '@shared/media/mediaStatus';
import { createProject } from '@shared/project/createProject';
import type { Project, Version, ProjectBoard } from '@shared/types/project';
import { emptyChat, type ChatState } from '../chat/chatState';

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

/** Sides of the work area a panel can be docked to. */
export type DockSide = 'left' | 'right';

/** Panels docked beside the canvas: they stay open next to the floating one. */
export type PanelDocks = Record<DockSide, PanelId | null>;

export interface UiState {
  /** The floating panel (at most one). */
  openPanel: PanelId | null;
  docks: PanelDocks;
  anchor: PanelAnchor | null;
  /** Files are being dragged over the window. */
  dropActive: boolean;
  /** Version work running in the background ("Finding the action…"), or null. */
  versionBusy?: string | null;
}

export interface AiState {
  status: AiStatus;
  /** Name the AI app reports about itself (e.g. its product name). Shown only as connection info. */
  clientName: string | null;
  /** New things from the AI the user hasn't looked at; drives the dot on the ✦ icon. */
  unread: number;
  /** What the AI did, newest last (kept short). */
  activity: Array<{ at: string; text: string }>;
  /** A brand kit the AI drafted, waiting for the user to save or skip it. */
  kitDraft: BrandKit | null;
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

/** Timeline and preview state. Not saved with the project. */
export interface EditorState {
  playheadSec: number;
  playing: boolean;
  /** Playback speed: 0.5, 1, 1.5, 2. */
  rate: number;
  muted: boolean;
  /** Timeline zoom in pixels per second. */
  zoom: number;
  selectedClipIds: string[];
  /** A short message after an edit that couldn't happen (e.g. the row is locked). */
  notice: string | null;
  /** Where the step picked in History changed the timeline; drawn while History is open. */
  mark?: ReadonlyArray<{ from: number; to: number }>;
  /** P10: the board is showing in place of the preview frame. */
  board?: boolean;
  /** P10: the AI changed the board and you haven't looked yet (dot on the Board button). */
  boardNew?: boolean;
  /** P10: the board from before the AI's last change, for "Undo AI change". */
  boardBefore?: ProjectBoard | null;
}

export const DEFAULT_ZOOM = 40;

export type Screen = 'start' | 'editor';

/** unsaved = changes not written yet · saving · saved · failed = the last write went wrong */
export type SaveState = 'unsaved' | 'saving' | 'saved' | 'failed';

/** Which project is open and whether it's saved. */
export interface SessionState {
  screen: Screen;
  /** The project's folder on disk; null when it isn't saved anywhere (browser preview, tests). */
  folder: string | null;
  save: SaveState;
  saveError: string | null;
  /** Media ids whose original files couldn't be found. */
  missing: string[];
  /** Start screen list, newest first. */
  recent: RecentProject[];
  /** Files picked or dropped on the Start screen; imported once the project exists. */
  pending: string[];
}

export type ExportStatus = 'idle' | 'running' | 'done' | 'failed' | 'cancelled';

/** The current (or last) export. */
export interface ExportState {
  status: ExportStatus;
  /** 0..1 */
  progress: number;
  etaSec: number | null;
  output: string | null;
  error: string | null;
  /** Hardware encoder found on this computer (e.g. "Intel Quick Sync"); null = none or not checked yet. */
  hardware: string | null;
}

/** Reviewing an AI proposal (screen 6). */
export interface ReviewState {
  proposalId: string | null;
  /** Change ids ticked in Review. */
  selected: string[];
  /** While "Play preview" is on, the edited version is shown in place of this original. */
  original: Version | null;
}

/** Speech-to-text on this PC (P6b). */
export interface SpeechState {
  engine: 'unknown' | 'missing' | 'ready' | 'unsupported';
  models: Record<SpeechModel, boolean>;
  /** The one-time download, while it runs. */
  install: InstallProgress | null;
  /** Captions being made for a row. */
  working: { rowId: string; file: string; index: number; count: number; percent: number } | null;
  error: string | null;
}

export interface AppState {
  speech: SpeechState;
  ui: UiState;
  ai: AiState;
  /** P10: the in-app chat (not saved; a new one starts for each project). */
  chat: ChatState;
  project: Project;
  editor: EditorState;
  history: HistoryState;
  session: SessionState;
  exporting: ExportState;
  review: ReviewState;
  media: MediaState;
  settings: AppSettings | null;
  appInfo: AppInfo | null;
}

export function createInitialState(): AppState {
  return {
    speech: {
      engine: 'unknown',
      models: { base: false, small: false },
      install: null,
      working: null,
      error: null,
    },
    ui: { openPanel: null, docks: { left: null, right: null }, anchor: null, dropActive: false },
    ai: { status: 'disconnected', clientName: null, unread: 0, activity: [], kitDraft: null },
    chat: emptyChat(),
    project: createProject('Untitled project'),
    editor: initialEditor(),
    history: emptyHistory(),
    session: {
      screen: 'editor',
      folder: null,
      save: 'unsaved',
      saveError: null,
      missing: [],
      recent: [],
      pending: [],
    },
    review: { proposalId: null, selected: [], original: null },
    exporting: { status: 'idle', progress: 0, etaSec: null, output: null, error: null, hardware: null },
    media: { available: false, jobs: {}, skipped: [] },
    settings: null,
    appInfo: null,
  };
}

/** The side a panel is docked to, or null when it isn't docked. */
export function dockOf(ui: Readonly<UiState>, id: PanelId): DockSide | null {
  if (ui.docks.left === id) return 'left';
  if (ui.docks.right === id) return 'right';
  return null;
}

/** True when the panel is on screen, floating or docked. */
/**
 * Review is on screen: a proposal is open and the AI panel (where Review shows) or the old
 * standalone Review panel is showing.
 */
export function isReviewShown(state: Pick<AppState, 'ui' | 'review'>): boolean {
  return (
    state.review.proposalId !== null && (isPanelShown(state.ui, 'ai') || isPanelShown(state.ui, 'review'))
  );
}

export function isPanelShown(ui: Readonly<UiState>, id: PanelId): boolean {
  return ui.openPanel === id || dockOf(ui, id) !== null;
}

export function initialEditor(): EditorState {
  return {
    playheadSec: 0,
    playing: false,
    rate: 1,
    muted: false,
    zoom: DEFAULT_ZOOM,
    selectedClipIds: [],
    notice: null,
  };
}

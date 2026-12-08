import type { Recipe } from '@shared/recipes/recipe';
import { CommandError, type Command } from '@shared/commands/Command';
import { cleanBoard, isEmptyBoard } from '@shared/board/board';
import {
  execute,
  executeVersions,
  redo,
  undo,
  type ExecuteOptions,
  type HistoryMeta,
} from '@shared/commands/history';
import type { BrandKit, StyleOverrides } from '@shared/style/brandKit';
import type { Proposal, ProposalStatus } from '@shared/types/proposals';
import { SetAspect } from '@shared/commands/rowCommands';
import type { AppInfo, AppSettings, RecentProject } from '@shared/ipc';
import { activeVersion } from '@shared/project/createProject';
import { findClip, versionDuration } from '@shared/timeline/timeline';
import type { PrepareJob } from '@shared/types/media';
import type {
  AiPermissions,
  AspectRatio,
  MediaItem,
  Project,
  ProjectSettings,
  ProjectType,
  Version,
  ProjectBoard,
} from '@shared/types/project';
import { DEFAULT_AI_PERMISSIONS } from '@shared/types/project';
import { emptyHistory } from '@shared/commands/history';
import type { Store } from '../core/Store';
import type { ChatEvent, ChatKeyInfo, ChatModel, ChatTag } from '@shared/chat/chat';
import { applyChatEvent, chatFailed, chatSent, emptyChat } from '../chat/chatState';
import {
  dockOf,
  initialEditor,
  isPanelShown,
  type AiStatus,
  type DockSide,
  type PanelDocks,
  type AppState,
  type ExportState,
  type SpeechState,
  type PanelAnchor,
  type ReviewState,
  type PanelId,
  type SaveState,
} from './AppState';

const SKIPPED_KEPT = 5;
const AI_ACTIVITY_KEPT = 30;
export const CLIP_PANEL_ID = 'clip';
/** Pixels per second. Low enough that Fit can show many hours at once. */
const MIN_ZOOM = 0.02;
const MAX_ZOOM = 400;

/** The AI panel's id; opening it marks AI activity as seen. */
export const AI_PANEL_ID = 'ai';
export const REVIEW_PANEL_ID = 'review';
const PROPOSALS_KEPT = 10;
const REQUESTS_KEPT = 50;

/**
 * Every way the UI state can change. Components call these; nothing else calls store.update.
 * Each action name ("area/what") appears in the dev log.
 */
export class Actions {
  constructor(private readonly store: Store<AppState>) {}

  /** Shows a panel floating. A docked panel stays where it is (it is already on screen). */
  openPanel(id: PanelId, anchor: PanelAnchor | null = null): void {
    this.store.update('panel/open', (s) => ({
      ...s,
      ui: dockOf(s.ui, id) ? s.ui : { ...s.ui, openPanel: id, anchor },
      ai: id === AI_PANEL_ID ? { ...s.ai, unread: 0 } : s.ai,
    }));
  }

  /** Closes the floating panel; docked panels stay. */
  closePanel(): void {
    if (this.store.get().ui.openPanel === null) return;
    this.store.update('panel/close', (s) => ({ ...s, ui: { ...s.ui, openPanel: null, anchor: null } }));
  }

  /** Left-bar buttons: shows the panel, or hides it when it is already showing (floating or docked). */
  togglePanel(id: PanelId, anchor: PanelAnchor | null = null): void {
    const ui = this.store.get().ui;
    const side = dockOf(ui, id);
    if (side) this.closeDock(side);
    else if (ui.openPanel === id) this.closePanel();
    else this.openPanel(id, anchor);
  }

  /** Docks a panel to one side (replacing what was docked there). If it was floating, it moves. */
  dockPanel(id: PanelId, side: DockSide): void {
    this.store.update('panel/dock', (s) => {
      const docks: PanelDocks = { left: s.ui.docks.left, right: s.ui.docks.right, [side]: id };
      const other: DockSide = side === 'left' ? 'right' : 'left';
      if (docks[other] === id) docks[other] = null;
      const wasFloating = s.ui.openPanel === id;
      return {
        ...s,
        ui: {
          ...s.ui,
          docks,
          openPanel: wasFloating ? null : s.ui.openPanel,
          anchor: wasFloating ? null : s.ui.anchor,
        },
        ai: id === AI_PANEL_ID ? { ...s.ai, unread: 0 } : s.ai,
      };
    });
  }

  /** Takes a docked panel out of its dock and shows it floating. */
  floatPanel(id: PanelId): void {
    const side = dockOf(this.store.get().ui, id);
    if (!side) return;
    this.store.update('panel/float', (s) => ({
      ...s,
      ui: { ...s.ui, docks: { ...s.ui.docks, [side]: null }, openPanel: id, anchor: null },
    }));
  }

  closeDock(side: DockSide): void {
    if (this.store.get().ui.docks[side] === null) return;
    this.store.update('panel/dock-close', (s) => ({
      ...s,
      ui: { ...s.ui, docks: { ...s.ui.docks, [side]: null } },
    }));
  }

  /** Brings back the docks from the last session. */
  restoreDocks(docks: PanelDocks): void {
    this.store.update('panel/docks-restore', (s) => ({
      ...s,
      ui: { ...s.ui, docks: { left: docks.left, right: docks.right } },
    }));
  }

  /** Changes the shape of the active version (16:9, 9:16, 1:1). Undoable. */
  setAspect(aspect: AspectRatio): void {
    this.execute(new SetAspect(aspect));
  }

  /**
   * Runs an edit and records it for undo. If the edit can't happen (locked row, nothing to split…)
   * nothing changes and the reason is shown to the user. Returns whether it applied.
   */
  execute(command: Command, options: ExecuteOptions = {}): boolean {
    if (this.store.get().review.original) {
      this.notify('Stop the preview first (Review → Stop preview).');
      return false;
    }
    try {
      this.store.update(`edit/${command.label}`, (s) => {
        const result = execute(s.project, s.history, command, options);
        return {
          ...s,
          project: result.project,
          history: result.history,
          editor: pruneSelection(s.editor, result.project),
        };
      });
      return true;
    } catch (error) {
      if (error instanceof CommandError) {
        this.notify(error.message);
        return false;
      }
      throw error;
    }
  }

  /* Board (P10) */

  /** Shows the board in place of the preview frame, or the frame again. */
  showBoard(on: boolean): void {
    this.store.update('editor/board', (s) => {
      const editor = { ...s.editor };
      if (on) {
        editor.board = true;
        delete editor.boardNew;
      } else delete editor.board;
      return { ...s, editor };
    });
  }

  /** Saves the board with your change (a field typed on the board). Not part of undo. */
  editBoard(patch: Partial<ProjectBoard>): void {
    this.store.update('project/board', (s) => {
      const board = cleanBoard({
        ...cleanBoard(s.project.board),
        ...patch,
        updatedAt: new Date().toISOString(),
        updatedBy: 'you',
      });
      const project = { ...s.project };
      if (isEmptyBoard(board)) delete project.board;
      else project.board = board;
      return { ...s, project };
    });
  }

  /**
   * Review is done: board steps "waiting for review" move on once no AI edit is waiting any
   * more (done when applied, back to next when discarded), so the board doesn't lag behind.
   */
  settleBoardSteps(outcome: 'applied' | 'discarded'): void {
    const project = this.store.get().project;
    const steps = project.board?.steps;
    if (!steps?.some((s) => s.state === 'review')) return;
    if ((project.proposals ?? []).some((p) => p.status === 'pending')) return;
    const state = outcome === 'applied' ? ('done' as const) : ('next' as const);
    this.editBoard({ steps: steps.map((s) => (s.state === 'review' ? { ...s, state } : s)) });
  }

  /** The AI filled in or changed the board: save it, keep the old one for undo, show the dot. */
  receiveAiBoard(raw: ProjectBoard): void {
    this.store.update('project/board-ai', (s) => {
      const board = cleanBoard({ ...raw, updatedBy: 'ai' });
      const editor = { ...s.editor, boardBefore: s.project.board ?? null };
      if (!s.editor.board) editor.boardNew = true;
      return { ...s, project: { ...s.project, board }, editor };
    });
  }

  /** Puts the board back to how it was before the AI's last change. */
  undoAiBoard(): void {
    this.store.update('project/board-undo', (s) => {
      if (s.editor.boardBefore === undefined) return s;
      const project = { ...s.project };
      if (s.editor.boardBefore) project.board = s.editor.boardBefore;
      else delete project.board;
      const editor = { ...s.editor };
      delete editor.boardBefore;
      return { ...s, project, editor };
    });
  }

  /** Marks where the step picked in History changed the timeline (null clears it). */
  setMark(spans: ReadonlyArray<{ from: number; to: number }> | null): void {
    this.store.update('editor/mark', (s) => {
      const editor = { ...s.editor };
      if (spans && spans.length > 0) editor.mark = spans;
      else delete editor.mark;
      return { ...s, editor };
    });
  }

  undo(): void {
    this.store.update('edit/undo', (s) => {
      if (s.history.past.length === 0 || s.review.original) return s;
      const result = undo(s.project, s.history);
      return {
        ...s,
        project: result.project,
        history: result.history,
        editor: pruneSelection(s.editor, result.project),
      };
    });
  }

  redo(): void {
    this.store.update('edit/redo', (s) => {
      if (s.history.future.length === 0 || s.review.original) return s;
      const result = redo(s.project, s.history);
      return {
        ...s,
        project: result.project,
        history: result.history,
        editor: pruneSelection(s.editor, result.project),
      };
    });
  }

  setPlayhead(seconds: number): void {
    this.store.update(
      'editor/playhead',
      (s) => {
        const end = versionDuration(activeVersion(s.project));
        const t = Math.max(0, Math.min(seconds, Math.max(end, 0)));
        return t === s.editor.playheadSec ? s : { ...s, editor: { ...s.editor, playheadSec: t } };
      },
      { quiet: true },
    );
  }

  setPlaying(playing: boolean): void {
    this.store.update('editor/playing', (s) =>
      s.editor.playing === playing ? s : { ...s, editor: { ...s.editor, playing } },
    );
  }

  setRate(rate: number): void {
    this.store.update('editor/rate', (s) => ({ ...s, editor: { ...s.editor, rate } }));
  }

  setMuted(muted: boolean): void {
    this.store.update('editor/muted', (s) => ({ ...s, editor: { ...s.editor, muted } }));
  }

  setZoom(pixelsPerSecond: number): void {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pixelsPerSecond));
    this.store.update('editor/zoom', (s) =>
      s.editor.zoom === zoom ? s : { ...s, editor: { ...s.editor, zoom } },
    );
  }

  /**
   * Selects clips. With `openPanel` (double-click), also shows the clip's properties: the Sound
   * panel for clips on sound rows, the Clip panel for the rest. A single click only selects,
   * but when a properties panel is already floating it follows the new clip.
   */
  selectClips(clipIds: string[], options: { openPanel?: boolean } = {}): void {
    this.store.update('editor/select', (s) => ({ ...s, editor: { ...s.editor, selectedClipIds: clipIds } }));
    const open = this.store.get().ui.openPanel;
    const showingProperties = open === CLIP_PANEL_ID || open === 'sound';
    if (clipIds.length === 1 && (options.openPanel || showingProperties)) {
      const version = activeVersion(this.store.get().project);
      const row = version.rows.find((r) => r.clips.some((c) => c.id === clipIds[0]));
      const id = row?.kind === 'sound' ? 'sound' : CLIP_PANEL_ID;
      if (open !== id) this.openPanel(id);
    }
    if (clipIds.length === 0 && showingProperties) this.closePanel();
  }

  notify(message: string): void {
    this.store.update('editor/notice', (s) => ({ ...s, editor: { ...s.editor, notice: message } }));
  }

  clearNotice(): void {
    this.store.update('editor/notice-clear', (s) =>
      s.editor.notice === null ? s : { ...s, editor: { ...s.editor, notice: null } },
    );
  }

  setActiveVersion(versionId: string): void {
    this.store.update('version/select', (s) => ({
      ...s,
      project: { ...s.project, activeVersionId: versionId },
    }));
  }

  /* Projects: open, save state, Start screen */

  /** Shows a project in the editor, with fresh undo history and playhead. */
  openProject(project: Project, folder: string | null, missing: readonly string[] = []): void {
    this.store.update('session/open', (s) => ({
      ...s,
      project,
      history: emptyHistory(),
      editor: initialEditor(),
      ui: { ...s.ui, openPanel: null, anchor: null },
      media: { ...s.media, jobs: {}, skipped: [] },
      session: {
        ...s.session,
        screen: 'editor',
        folder,
        save: folder ? 'saved' : 'unsaved',
        saveError: null,
        missing: [...missing],
        pending: [],
      },
    }));
  }

  showStart(): void {
    this.store.update('session/start', (s) => ({
      ...s,
      ui: { ...s.ui, openPanel: null, anchor: null },
      editor: { ...s.editor, playing: false },
      session: { ...s.session, screen: 'start' },
    }));
  }

  setSaveState(save: SaveState, error: string | null = null): void {
    this.store.update(
      'session/save',
      (s) =>
        s.session.save === save && s.session.saveError === error
          ? s
          : { ...s, session: { ...s.session, save, saveError: error } },
      { quiet: save === 'saving' || save === 'saved' },
    );
  }

  setRecent(recent: RecentProject[]): void {
    this.store.update('session/recent', (s) => ({ ...s, session: { ...s.session, recent } }));
  }

  addPending(paths: readonly string[]): void {
    this.store.update('session/pending', (s) => ({
      ...s,
      session: { ...s.session, pending: [...new Set([...s.session.pending, ...paths])] },
    }));
  }

  clearPending(): void {
    this.store.update('session/pending-clear', (s) => ({ ...s, session: { ...s.session, pending: [] } }));
  }

  /** A missing file was found again. */
  mediaFound(id: string, patch: Partial<MediaItem>): void {
    this.mediaUpdated(id, patch);
    this.store.update('session/found', (s) => ({
      ...s,
      session: { ...s.session, missing: s.session.missing.filter((m) => m !== id) },
    }));
  }

  renameProject(name: string): void {
    const clean = name.trim().slice(0, 120);
    if (!clean) return;
    this.store.update('project/rename', (s) => ({ ...s, project: { ...s.project, name: clean } }));
  }

  setProjectType(type: ProjectType): void {
    this.store.update('project/type', (s) => ({ ...s, project: { ...s.project, type } }));
  }

  /** Resolution and frame rate used for export. */
  setProjectSettings(patch: Partial<ProjectSettings>): void {
    this.store.update('project/settings', (s) => ({
      ...s,
      project: { ...s.project, settings: { ...s.project.settings, ...patch } },
    }));
  }

  /** This video's changes to the brand kit. Saved with the project. */
  setStyle(style: StyleOverrides): void {
    this.store.update('project/style', (s) => {
      const project: Project = { ...s.project, style };
      if (Object.keys(style).length === 0) delete project.style;
      return { ...s, project };
    });
  }

  setKitDraft(kit: BrandKit | null): void {
    this.store.update('ai/kit-draft', (s) => ({ ...s, ai: { ...s.ai, kitDraft: kit } }));
  }

  setSpeech(patch: Partial<SpeechState>): void {
    this.store.update('speech/update', (s) => ({ ...s, speech: { ...s.speech, ...patch } }));
  }

  setExport(patch: Partial<ExportState>): void {
    this.store.update('export/update', (s) => ({ ...s, exporting: { ...s.exporting, ...patch } }), {
      quiet: patch.status === undefined,
    });
  }

  /* AI proposals and Review */

  /** Adds a proposal from the AI, or replaces it when the AI updated it. Saved with the project. */
  upsertProposal(proposal: Proposal): void {
    this.store.update('ai/proposal', (s) => {
      const list = (s.project.proposals ?? []).filter((p) => p.id !== proposal.id);
      const requested = proposal.unsupported.map((u) => ({
        text: `${u.title}: ${u.reason}`,
        at: proposal.createdAt,
      }));
      return {
        ...s,
        project: {
          ...s.project,
          proposals: [...list, proposal].slice(-PROPOSALS_KEPT),
          ...(requested.length
            ? {
                requestedFeatures: [...(s.project.requestedFeatures ?? []), ...requested].slice(
                  -REQUESTS_KEPT,
                ),
              }
            : {}),
        },
        review:
          s.review.proposalId === proposal.id
            ? { ...s.review, selected: proposal.changes.map((c) => c.id) }
            : s.review,
      };
    });
  }

  setProposalStatus(id: string, status: ProposalStatus): void {
    this.store.update('ai/proposal-status', (s) => ({
      ...s,
      project: {
        ...s.project,
        proposals: (s.project.proposals ?? []).map((p) => (p.id === id ? { ...p, status } : p)),
      },
    }));
  }

  setReview(patch: Partial<ReviewState>): void {
    this.store.update('review/set', (s) => ({ ...s, review: { ...s.review, ...patch } }));
  }

  /** Shows `shown` in place of the version with the same id, without recording it (preview). */
  swapVersion(shown: Version, original: Version | null): void {
    this.store.update('review/swap', (s) => ({
      ...s,
      project: { ...s.project, versions: s.project.versions.map((v) => (v.id === shown.id ? shown : v)) },
      review: { ...s.review, original },
      editor: { ...s.editor, playing: false, selectedClipIds: [] },
    }));
  }

  /** Replaces the whole list of versions in one undo step (rename, delete, bring in changes). */
  setVersions(versions: Version[], activeVersionId: string, label: string): void {
    if (this.store.get().review.original) {
      this.notify('Stop the preview first (Review → Stop preview).');
      return;
    }
    this.store.update(`edit/${label}`, (s) => {
      const result = executeVersions(s.project, s.history, label, versions, activeVersionId);
      return {
        ...s,
        project: result.project,
        history: result.history,
        editor: { ...s.editor, selectedClipIds: [] },
      };
    });
  }

  setVersionBusy(busy: string | null): void {
    this.store.update('ui/version-busy', (s) => ({ ...s, ui: { ...s.ui, versionBusy: busy } }));
  }

  /** "As new version": adds a version (undoable) and switches to it. */
  addVersion(version: Version, label: string, meta: HistoryMeta = {}): void {
    this.store.update(`edit/${label}`, (s) => {
      const result = executeVersions(
        s.project,
        s.history,
        label,
        [...s.project.versions, version],
        version.id,
        Date.now(),
        meta,
      );
      return {
        ...s,
        project: result.project,
        history: result.history,
        editor: { ...s.editor, selectedClipIds: [] },
      };
    });
  }

  setAiStatus(status: AiStatus, clientName: string | null = null): void {
    this.store.update('ai/status', (s) => ({ ...s, ai: { ...s.ai, status, clientName } }));
  }

  /** One line from the AI side; counts as unread unless the AI panel is open. */
  addAiActivity(at: string, text: string): void {
    this.store.update('ai/activity', (s) => ({
      ...s,
      ai: {
        ...s.ai,
        activity: [...s.ai.activity, { at, text }].slice(-AI_ACTIVITY_KEPT),
        unread: isPanelShown(s.ui, AI_PANEL_ID) ? 0 : s.ai.unread + 1,
      },
    }));
  }

  /** What a connected AI may do in this project (Connect screen switches). Saved with the project. */
  setAiPermissions(patch: Partial<AiPermissions>): void {
    this.store.update('project/ai', (s) => ({
      ...s,
      project: { ...s.project, ai: { ...DEFAULT_AI_PERMISSIONS, ...s.project.ai, ...patch } },
    }));
  }

  addAiUnread(count = 1): void {
    this.store.update('ai/unread', (s) => ({ ...s, ai: { ...s.ai, unread: s.ai.unread + count } }));
  }

  setAppInfo(info: AppInfo): void {
    this.store.update('app/info', (s) => ({ ...s, appInfo: info }));
  }

  /** P9: this project's recipes (saved with the project). */
  setProjectRecipes(recipes: Recipe[]): void {
    this.store.update('project/recipes', (s) => {
      const project = { ...s.project };
      if (recipes.length) project.recipes = recipes;
      else delete project.recipes;
      return { ...s, project };
    });
  }

  /* In-app chat (P10) */

  setChatKey(key: ChatKeyInfo): void {
    this.store.update('chat/key', (s) => ({ ...s, chat: { ...s.chat, key } }));
  }

  setChatModel(model: ChatModel): void {
    this.store.update('chat/model', (s) => ({ ...s, chat: { ...s.chat, model } }));
  }

  /** Adds chips to the message box (a chip already there isn't added twice). */
  addChatTags(tags: readonly ChatTag[]): void {
    this.store.update('chat/tag', (s) => {
      const fresh = tags.filter((t) => !s.chat.tags.some((o) => o.detail === t.detail));
      return { ...s, chat: { ...s.chat, tags: [...s.chat.tags, ...fresh].slice(0, 8) } };
    });
  }

  removeChatTag(index: number): void {
    this.store.update('chat/untag', (s) => ({
      ...s,
      chat: { ...s.chat, tags: s.chat.tags.filter((_, i) => i !== index) },
    }));
  }

  chatSent(text: string, id: string): void {
    this.store.update('chat/send', (s) => ({ ...s, chat: chatSent(s.chat, text, id) }));
  }

  /** A piece of the reply; a finished reply counts as unread while the AI panel is hidden. */
  chatEvent(event: ChatEvent): void {
    const finished = event.kind === 'done' || event.kind === 'error';
    this.store.update('chat/event', (s) => ({
      ...s,
      chat: applyChatEvent(s.chat, event),
      ai: finished && !isPanelShown(s.ui, AI_PANEL_ID) ? { ...s.ai, unread: s.ai.unread + 1 } : s.ai,
    }));
  }

  chatFailed(message: string): void {
    this.store.update('chat/failed', (s) => ({ ...s, chat: chatFailed(s.chat, message) }));
  }

  /** A new, empty chat; keeps the key and the model choice. */
  resetChat(): void {
    this.store.update('chat/reset', (s) => ({
      ...s,
      chat: { ...emptyChat(s.chat.model), key: s.chat.key },
    }));
  }

  setSettings(settings: AppSettings): void {
    this.store.update('settings/set', (s) => ({ ...s, settings }));
  }

  setMediaAvailable(available: boolean): void {
    this.store.update('media/available', (s) => ({ ...s, media: { ...s.media, available } }));
  }

  setDropActive(active: boolean): void {
    if (this.store.get().ui.dropActive === active) return;
    this.store.update('ui/drop-active', (s) => ({ ...s, ui: { ...s.ui, dropActive: active } }));
  }

  mediaAdded(item: MediaItem): void {
    this.store.update('media/added', (s) => {
      if (s.project.media.some((m) => m.id === item.id)) return s;
      return { ...s, project: { ...s.project, media: [...s.project.media, item] } };
    });
  }

  mediaUpdated(id: string, patch: Partial<MediaItem>): void {
    this.store.update('media/updated', (s) => ({
      ...s,
      project: { ...s.project, media: s.project.media.map((m) => (m.id === id ? { ...m, ...patch } : m)) },
    }));
  }

  mediaJob(job: PrepareJob): void {
    this.store.update('media/job', (s) => ({
      ...s,
      media: {
        ...s.media,
        jobs: { ...s.media.jobs, [job.mediaId]: { ...s.media.jobs[job.mediaId], [job.step]: job } },
      },
    }));
  }

  mediaSkipped(path: string, reason: string): void {
    this.store.update('media/skipped', (s) => ({
      ...s,
      media: { ...s.media, skipped: [{ path, reason }, ...s.media.skipped].slice(0, SKIPPED_KEPT) },
    }));
  }

  clearSkipped(): void {
    this.store.update('media/clear-skipped', (s) => ({ ...s, media: { ...s.media, skipped: [] } }));
  }
}

/** Drops selected clips that no longer exist (after delete, undo, redo). */
function pruneSelection(editor: AppState['editor'], project: AppState['project']): AppState['editor'] {
  const version = activeVersion(project);
  const kept = editor.selectedClipIds.filter((id) => findClip(version, id));
  return kept.length === editor.selectedClipIds.length ? editor : { ...editor, selectedClipIds: kept };
}

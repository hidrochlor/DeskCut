import { CommandError, type Command } from '@shared/commands/Command';
import { execute, redo, undo, type ExecuteOptions } from '@shared/commands/history';
import { SetAspect } from '@shared/commands/rowCommands';
import type { AppInfo, AppSettings } from '@shared/ipc';
import { activeVersion } from '@shared/project/createProject';
import { findClip, versionDuration } from '@shared/timeline/timeline';
import type { PrepareJob } from '@shared/types/media';
import type { AspectRatio, MediaItem } from '@shared/types/project';
import type { Store } from '../core/Store';
import type { AiStatus, AppState, PanelAnchor, PanelId } from './AppState';

const SKIPPED_KEPT = 5;
export const CLIP_PANEL_ID = 'clip';
const MIN_ZOOM = 2;
const MAX_ZOOM = 400;

/** The AI panel's id; opening it marks AI activity as seen. */
export const AI_PANEL_ID = 'ai';

/**
 * Every way the UI state can change. Components call these; nothing else calls store.update.
 * Each action name ("area/what") appears in the dev log.
 */
export class Actions {
  constructor(private readonly store: Store<AppState>) {}

  openPanel(id: PanelId, anchor: PanelAnchor | null = null): void {
    this.store.update('panel/open', (s) => ({
      ...s,
      ui: { ...s.ui, openPanel: id, anchor },
      ai: id === AI_PANEL_ID ? { ...s.ai, unread: 0 } : s.ai,
    }));
  }

  closePanel(): void {
    if (this.store.get().ui.openPanel === null) return;
    this.store.update('panel/close', (s) => ({ ...s, ui: { ...s.ui, openPanel: null, anchor: null } }));
  }

  togglePanel(id: PanelId, anchor: PanelAnchor | null = null): void {
    if (this.store.get().ui.openPanel === id) this.closePanel();
    else this.openPanel(id, anchor);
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

  undo(): void {
    this.store.update('edit/undo', (s) => {
      if (s.history.past.length === 0) return s;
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
      if (s.history.future.length === 0) return s;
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

  /** Selects clips. With `openPanel`, also shows the Clip panel for a single clip. */
  selectClips(clipIds: string[], options: { openPanel?: boolean } = {}): void {
    this.store.update('editor/select', (s) => ({ ...s, editor: { ...s.editor, selectedClipIds: clipIds } }));
    if (options.openPanel && clipIds.length === 1) this.openPanel(CLIP_PANEL_ID);
    if (clipIds.length === 0 && this.store.get().ui.openPanel === CLIP_PANEL_ID) this.closePanel();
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

  setAiStatus(status: AiStatus, clientName: string | null = null): void {
    this.store.update('ai/status', (s) => ({ ...s, ai: { ...s.ai, status, clientName } }));
  }

  addAiUnread(count = 1): void {
    this.store.update('ai/unread', (s) => ({ ...s, ai: { ...s.ai, unread: s.ai.unread + count } }));
  }

  setAppInfo(info: AppInfo): void {
    this.store.update('app/info', (s) => ({ ...s, appInfo: info }));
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

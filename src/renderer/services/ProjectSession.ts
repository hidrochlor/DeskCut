import type { DeskCutApi, OpenedProject } from '@shared/ipc';
import { createProject } from '@shared/project/createProject';
import type { Project, ProjectType } from '@shared/types/project';
import type { Store } from '../core/Store';
import type { Actions } from '../state/actions';
import type { AppState } from '../state/AppState';

/** Save this long after the last change, so a burst of edits is one write. */
export const AUTOSAVE_MS = 1200;

export interface ProjectSessionOptions {
  autosaveMs?: number;
}

/**
 * Creating, opening and saving projects. Saving is automatic: every change is written to the
 * project folder shortly after it happens, Ctrl+S writes at once, and closing the window waits
 * for the last write. Without the app (plain browser, tests) projects live in memory only.
 */
export class ProjectSession {
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Writes run one after another, never two at once. */
  private chain: Promise<boolean> = Promise.resolve(true);
  /** The project as it was last written; anything else is unsaved. */
  private saved: Project | null = null;
  private readonly autosaveMs: number;

  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
    private readonly api: DeskCutApi | undefined,
    options: ProjectSessionOptions = {},
  ) {
    this.autosaveMs = options.autosaveMs ?? AUTOSAVE_MS;
  }

  /** Starts autosave and save-before-close. Returns a function that stops both. */
  start(): () => void {
    const stops: Array<() => void> = [
      this.store.select(
        (s) => s.project,
        (project) => this.onProjectChanged(project),
      ),
    ];
    if (this.api?.app.onBeforeClose) {
      stops.push(
        this.api.app.onBeforeClose(() => {
          void this.saveNow().finally(() => this.api?.app.readyToClose());
        }),
      );
    }
    return () => {
      if (this.timer) clearTimeout(this.timer);
      for (const stop of stops) stop();
    };
  }

  get canSave(): boolean {
    return Boolean(this.api?.project);
  }

  async showStartScreen(): Promise<void> {
    await this.saveNow();
    this.actions.showStart();
    await this.refreshRecent();
  }

  async refreshRecent(): Promise<void> {
    if (!this.api?.project) return;
    try {
      this.actions.setRecent(await this.api.project.recent());
    } catch (error) {
      console.error('Could not read recent projects', error);
    }
  }

  /** Renames a project on the Start screen's Recent list. Returns false (with a message) on failure. */
  async renameRecent(folder: string, name: string): Promise<boolean> {
    if (!this.api?.project) return false;
    try {
      this.actions.setRecent(await this.api.project.rename(folder, name));
      return true;
    } catch (error) {
      this.actions.notify(`Couldn't rename it: ${messageOf(error)}`);
      return false;
    }
  }

  /** Takes a project off the Recent list; with trash, its folder goes to the Recycle Bin. */
  async removeRecent(folder: string, trash: boolean): Promise<boolean> {
    if (!this.api?.project) return false;
    try {
      this.actions.setRecent(await this.api.project.remove(folder, trash));
      this.actions.notify(
        trash ? 'Moved to the Recycle Bin. You can restore it from there.' : 'Removed from the list.',
      );
      return true;
    } catch (error) {
      this.actions.notify(`Couldn't delete it: ${messageOf(error)}`);
      return false;
    }
  }

  /** Makes a new project and opens it; files picked on the Start screen are imported into it. */
  async create(name: string, type: ProjectType): Promise<boolean> {
    const title = name.trim() || 'Untitled project';
    const pending = this.store.get().session.pending;
    if (!this.api?.project) {
      this.show({ folder: '', project: createProject(title, type), missing: [] }, null);
      return true;
    }
    try {
      await this.saveNow();
      this.show(await this.api.project.create(title, type));
      if (pending.length > 0) await this.api.media.import(pending);
      return true;
    } catch (error) {
      this.actions.notify(`Couldn't create the project: ${messageOf(error)}`);
      return false;
    }
  }

  /** Opens a project folder, or asks for one when none is given. */
  async open(folder?: string): Promise<boolean> {
    if (!this.api?.project) return false;
    try {
      await this.saveNow();
      const opened = await this.api.project.open(folder);
      if (!opened) return false;
      this.show(opened);
      const n = opened.missing.length;
      if (n > 0) {
        this.actions.notify(
          `${n} file${n === 1 ? '' : 's'} couldn't be found. Open Media and press "find" to point to ${n === 1 ? 'it' : 'them'}.`,
        );
      }
      return true;
    } catch (error) {
      this.actions.notify(`Couldn't open the project: ${messageOf(error)}`);
      await this.refreshRecent();
      return false;
    }
  }

  /** Writes the project now (Ctrl+S). Resolves to whether everything is saved. */
  saveNow(): Promise<boolean> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.chain = this.chain.then(() => this.write());
    return this.chain;
  }

  /** Picks where new projects are made. */
  async chooseProjectsFolder(): Promise<void> {
    if (!this.api?.settings.pickProjectsFolder) return;
    const folder = await this.api.settings.pickProjectsFolder();
    if (folder) this.actions.setSettings(await this.api.settings.setProjectsFolder(folder));
  }

  async resetProjectsFolder(): Promise<void> {
    if (!this.api?.settings.setProjectsFolder) return;
    this.actions.setSettings(await this.api.settings.setProjectsFolder(null));
  }

  /** Asks where a missing file went and points the project at it. */
  async locate(mediaId: string): Promise<void> {
    const item = this.store.get().project.media.find((m) => m.id === mediaId);
    if (!item || !this.api?.project) return;
    try {
      const patch = await this.api.project.locateMedia(item);
      if (patch) this.actions.mediaFound(mediaId, patch);
    } catch (error) {
      this.actions.notify(messageOf(error));
    }
  }

  private show(opened: OpenedProject, folder: string | null = opened.folder): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.saved = opened.project;
    this.actions.openProject(opened.project, folder, opened.missing);
  }

  private onProjectChanged(project: Project): void {
    const { session, review } = this.store.get();
    if (!session.folder || project === this.saved || review.original) return;
    if (session.save !== 'saving') this.actions.setSaveState('unsaved');
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.saveNow(), this.autosaveMs);
  }

  private async write(): Promise<boolean> {
    const { session, review } = this.store.get();
    if (!session.folder || !this.api?.project) return false;
    // Never save a preview: it isn't part of the project until it's applied.
    const original = review.original;
    const project = original
      ? {
          ...this.store.get().project,
          versions: this.store.get().project.versions.map((v) => (v.id === original.id ? original : v)),
        }
      : this.store.get().project;
    if (project === this.saved) return true;
    this.actions.setSaveState('saving');
    try {
      await this.api.project.save(session.folder, project);
      this.saved = original ? this.saved : project;
      // Something may have changed while the write was running; that schedules another one.
      this.actions.setSaveState(original || this.store.get().project === project ? 'saved' : 'unsaved');
      return true;
    } catch (error) {
      this.actions.setSaveState('failed', messageOf(error));
      return false;
    }
  }
}

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  // Electron prefixes errors thrown in the main process; the user only needs the reason.
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

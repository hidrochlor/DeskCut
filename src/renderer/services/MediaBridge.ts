import type { DeskCutApi, MediaEvent } from '@shared/ipc';
import type { Store } from '../core/Store';
import type { Actions } from '../state/actions';
import type { AppState } from '../state/AppState';

/**
 * Connects the UI to importing in the main process: sends requests through the preload API
 * and turns incoming events into actions. Components call this; they never touch the API directly.
 * Works without the API too (plain browser, tests): everything becomes a no-op and
 * `media.available` stays false.
 */
export class MediaBridge {
  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
    private readonly api: DeskCutApi | undefined,
  ) {}

  /** Starts listening for events and loads settings. Returns a function that stops listening. */
  start(): () => void {
    const { api } = this;
    if (!api?.media) return () => undefined;
    this.actions.setMediaAvailable(true);
    const stop = api.media.onEvent((event) => this.handleEvent(event));
    api.settings
      .get()
      .then((settings) => this.actions.setSettings(settings))
      .catch((error: unknown) => console.error('Could not load settings', error));
    return stop;
  }

  handleEvent(event: MediaEvent): void {
    switch (event.type) {
      case 'added':
        this.actions.mediaAdded(event.item);
        break;
      case 'updated':
        this.actions.mediaUpdated(event.id, event.patch);
        break;
      case 'job':
        this.actions.mediaJob(event.job);
        break;
      case 'skipped':
        this.actions.mediaSkipped(event.path, event.reason);
        break;
    }
  }

  async pickAndImport(): Promise<void> {
    if (!this.api) return;
    const paths = await this.api.media.pickFiles();
    if (paths.length > 0) await this.api.media.import(paths);
  }

  async importFiles(files: readonly File[]): Promise<void> {
    const paths = this.pathsOf(files);
    if (this.api && paths.length > 0) await this.api.media.import(paths);
  }

  /** Paths of dropped files (empty outside the app). */
  pathsOf(files: readonly File[]): string[] {
    return files.map((f) => this.api?.media.pathForFile(f) ?? '').filter(Boolean);
  }

  /** File picker only, no import (the Start screen imports once the project exists). */
  async pickFiles(): Promise<string[]> {
    return this.api ? this.api.media.pickFiles() : [];
  }

  async chooseWatchFolder(): Promise<void> {
    if (!this.api) return;
    const folder = await this.api.settings.pickWatchFolder();
    if (folder) this.actions.setSettings(await this.api.settings.setWatchFolder(folder));
  }

  async stopWatching(): Promise<void> {
    if (!this.api) return;
    this.actions.setSettings(await this.api.settings.setWatchFolder(null));
  }

  get watchFolder(): string | null {
    return this.store.get().settings?.watchFolder ?? null;
  }
}

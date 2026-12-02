import { SetCaptions } from '@shared/commands/captionCommands';
import { RemoveRow } from '@shared/commands/rowCommands';
import type { DeskCutApi, SpeechEvent, SpeechSettings } from '@shared/ipc';
import { activeVersion } from '@shared/project/createProject';
import { phrasesForRow, rowMedia, type Transcript } from '@shared/speech/transcript';
import type { Store } from '../core/Store';
import type { Actions } from '../state/actions';
import type { AppState } from '../state/AppState';

export const DEFAULT_SPEECH: SpeechSettings = { model: 'base', language: 'auto' };

/**
 * Auto captions: makes sure the speech engine is downloaded, writes down every file a row
 * plays (on this PC, cached), and puts the lines on a "Captions" row in one undo step.
 */
export class SpeechBridge {
  private readonly transcripts = new Map<string, Transcript>();
  private current: { fingerprint: string | null; cancelled: boolean } | null = null;
  private stop: (() => void) | null = null;

  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
    private readonly api: DeskCutApi | undefined,
  ) {}

  get available(): boolean {
    return !!this.api?.speech;
  }

  start(): void {
    const speech = this.api?.speech;
    if (!speech || this.stop) {
      if (!speech) this.actions.setSpeech({ engine: 'unsupported' });
      return;
    }
    this.stop = speech.onEvent((event) => this.onEvent(event));
    void speech
      .status()
      .then((s) => this.actions.setSpeech({ engine: s.engine, models: s.models }))
      .catch(() => this.actions.setSpeech({ engine: 'unsupported' }));
  }

  dispose(): void {
    this.stop?.();
    this.stop = null;
  }

  settings(state: Readonly<AppState> = this.store.get()): SpeechSettings {
    return state.settings?.speech ?? DEFAULT_SPEECH;
  }

  async setSettings(patch: Partial<SpeechSettings>): Promise<void> {
    const next = { ...this.settings(), ...patch };
    const current = this.store.get().settings;
    if (this.api?.settings.setSpeech) this.actions.setSettings(await this.api.settings.setSpeech(next));
    else if (current) this.actions.setSettings({ ...current, speech: next });
  }

  /** The text row with this row's automatic captions, if there is one. */
  captionsRow(sourceRowId: string, state: Readonly<AppState> = this.store.get()) {
    return (
      activeVersion(state.project).rows.find((r) => r.kind === 'text' && r.captionsFrom === sourceRowId) ??
      null
    );
  }

  get busy(): boolean {
    return this.current !== null;
  }

  /** Makes (or remakes) captions for a row. Resolves to the number of lines, or null if stopped. */
  async captionRow(rowId: string): Promise<number | null> {
    const speech = this.api?.speech;
    if (!speech || this.current) return null;
    const run = { fingerprint: null as string | null, cancelled: false };
    this.current = run;
    this.actions.setSpeech({ error: null });
    try {
      const { model, language } = this.settings();
      const status = this.store.get().speech;
      if (status.engine !== 'ready' || !status.models[model]) {
        const next = await speech.install(model);
        this.actions.setSpeech({ engine: next.engine, models: next.models, install: null });
        if (run.cancelled) return null;
      }
      const state = this.store.get();
      const row = activeVersion(state.project).rows.find((r) => r.id === rowId);
      if (!row) throw new Error('That row no longer exists.');
      const files = rowMedia(row, state.project.media);
      for (const [index, item] of files.entries()) {
        if (run.cancelled) return null;
        if (!item.fingerprint) continue;
        const key = `${item.fingerprint}|${model}|${language}`;
        if (this.transcripts.has(key)) continue;
        run.fingerprint = item.fingerprint;
        this.actions.setSpeech({
          working: { rowId, file: item.name ?? 'file', index, count: files.length, percent: 0 },
        });
        this.transcripts.set(
          key,
          await speech.transcribe({ path: item.path, fingerprint: item.fingerprint }, model, language),
        );
      }
      if (run.cancelled) return null;
      const now = this.store.get();
      const current = activeVersion(now.project).rows.find((r) => r.id === rowId);
      if (!current) throw new Error('That row no longer exists.');
      const byId = new Map(now.project.media.map((m) => [m.id, m]));
      const phrases = phrasesForRow(current, (id) => {
        const fp = byId.get(id)?.fingerprint;
        return fp ? (this.transcripts.get(`${fp}|${model}|${language}`) ?? null) : null;
      });
      if (phrases.length === 0) {
        this.actions.notify(`No speech found in “${current.name}”.`);
        return 0;
      }
      const existing = this.captionsRow(rowId, now);
      if (!this.actions.execute(new SetCaptions(rowId, phrases, existing?.id))) return null;
      this.actions.notify(`${phrases.length} caption lines added. Edit any line by clicking it.`);
      return phrases.length;
    } catch (error) {
      if (!run.cancelled) this.actions.setSpeech({ error: messageOf(error) });
      return null;
    } finally {
      this.current = null;
      this.actions.setSpeech({ working: null, install: null });
    }
  }

  /** Stops the download or the writing-down. */
  cancel(): void {
    const run = this.current;
    if (!run) return;
    run.cancelled = true;
    if (this.store.get().speech.install) void this.api?.speech.cancelInstall();
    if (run.fingerprint) void this.api?.speech.cancel(run.fingerprint);
  }

  /** Takes the captions row away (undoable). */
  removeCaptions(sourceRowId: string): void {
    const row = this.captionsRow(sourceRowId);
    if (row) this.actions.execute(new RemoveRow(row.id));
  }

  private onEvent(event: SpeechEvent): void {
    const state = this.store.get().speech;
    switch (event.type) {
      case 'status':
        this.actions.setSpeech({ engine: event.status.engine, models: event.status.models });
        break;
      case 'install':
        this.actions.setSpeech({ install: event.progress });
        break;
      case 'progress':
        if (state.working && this.current?.fingerprint === event.fingerprint)
          this.actions.setSpeech({ working: { ...state.working, percent: event.percent } });
        break;
      default:
        break;
    }
  }
}

/** Errors from the main process arrive as "Error invoking remote method '…': SpeechError: …". */
function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
}

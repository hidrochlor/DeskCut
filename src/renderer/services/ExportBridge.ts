import type { DeskCutApi, ExportEvent, ExportRequest } from '@shared/ipc';
import type { Actions } from '../state/actions';

/**
 * Connects the Export panel to exporting in the main process: starts and cancels exports and
 * turns progress events into state. Without the app (plain browser, tests) exporting is unavailable.
 */
export class ExportBridge {
  constructor(
    private readonly actions: Actions,
    private readonly api: DeskCutApi | undefined,
  ) {}

  get available(): boolean {
    return Boolean(this.api?.export);
  }

  /** Listens for progress and checks for a hardware encoder. Returns a function that stops listening. */
  start(): () => void {
    const api = this.api?.export;
    if (!api) return () => undefined;
    const stop = api.onEvent((event) => this.onEvent(event));
    api
      .capabilities()
      .then((caps) => this.actions.setExport({ hardware: caps.hardware }))
      .catch(() => undefined);
    return stop;
  }

  defaultOutput(folder: string, name: string): Promise<string | null> {
    return this.api?.export ? this.api.export.defaultOutput(folder, name) : Promise.resolve(null);
  }

  pickOutput(suggested: string): Promise<string | null> {
    return this.api?.export ? this.api.export.pickOutput(suggested) : Promise.resolve(null);
  }

  async run(request: ExportRequest): Promise<void> {
    if (!this.api?.export) return;
    this.actions.setExport({
      status: 'running',
      progress: 0,
      etaSec: null,
      error: null,
      output: request.output,
    });
    try {
      await this.api.export.start(request);
    } catch (error) {
      // Problems found before FFmpeg starts arrive here, not as events.
      const message = (error instanceof Error ? error.message : String(error)).replace(
        /^Error invoking remote method '[^']+': (\w*Error: )?/,
        '',
      );
      if (!/cancelled/i.test(message)) this.actions.setExport({ status: 'failed', error: message });
    }
  }

  cancel(): void {
    void this.api?.export?.cancel();
  }

  reveal(path: string): void {
    void this.api?.export?.reveal(path);
  }

  /** Back to the settings form after a finished, failed or cancelled export. */
  reset(): void {
    this.actions.setExport({ status: 'idle', progress: 0, etaSec: null, error: null });
  }

  private onEvent(event: ExportEvent): void {
    switch (event.type) {
      case 'progress':
        this.actions.setExport({ progress: event.progress, etaSec: event.etaSec });
        break;
      case 'done':
        this.actions.setExport({ status: 'done', progress: 1, etaSec: null, output: event.output });
        break;
      case 'failed':
        this.actions.setExport({ status: 'failed', error: event.error });
        break;
      case 'cancelled':
        this.actions.setExport({ status: 'cancelled', progress: 0, etaSec: null });
        break;
    }
  }
}

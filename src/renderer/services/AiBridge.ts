import type { AiConnectionInfo, AiSnapshot, DeskCutApi } from '@shared/ipc';
import type { Store } from '../core/Store';
import type { Actions } from '../state/actions';
import type { AppState } from '../state/AppState';

/** Share the project with the AI side this long after the last change. */
const PUBLISH_MS = 300;

/**
 * Connects the UI to the AI side in the main process: keeps it up to date with the open
 * project, shows connection status and activity, and runs the Connect screen's actions.
 */
export class AiBridge {
  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
    private readonly api: DeskCutApi | undefined,
  ) {}

  get available(): boolean {
    return Boolean(this.api?.ai);
  }

  start(): () => void {
    const ai = this.api?.ai;
    if (!ai) return () => undefined;
    const stops: Array<() => void> = [];
    stops.push(
      ai.onEvent((event) => {
        if (event.type === 'status') this.actions.setAiStatus(event.status, event.client);
        else this.actions.addAiActivity(event.at, event.text);
      }),
    );
    ai.status()
      .then(({ status, client }) => this.actions.setAiStatus(status, client))
      .catch(() => undefined);

    let timer: ReturnType<typeof setTimeout> | null = null;
    const publish = (): void => {
      const s = this.store.get();
      const snapshot: AiSnapshot =
        s.session.screen === 'editor'
          ? { project: s.project, folder: s.session.folder, missing: s.session.missing }
          : { project: null, folder: null, missing: [] };
      ai.publish(snapshot);
    };
    stops.push(
      this.store.select(
        (s) => [s.project, s.session.screen, s.session.folder, s.session.missing],
        () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(publish, PUBLISH_MS);
        },
        (a, b) => a.every((v, i) => v === b[i]),
      ),
    );
    stops.push(() => timer && clearTimeout(timer));
    return () => stops.forEach((stop) => stop());
  }

  connection(): Promise<AiConnectionInfo | null> {
    return this.api?.ai ? this.api.ai.connection() : Promise.resolve(null);
  }

  newKey(): Promise<AiConnectionInfo | null> {
    return this.api?.ai ? this.api.ai.newKey() : Promise.resolve(null);
  }

  addToApp(id: string): Promise<AiConnectionInfo | null> {
    return this.api?.ai ? this.api.ai.addToApp(id) : Promise.resolve(null);
  }
}

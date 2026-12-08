import type { AiConnectionInfo, AiSnapshot, DeskCutApi } from '@shared/ipc';
import type { Store } from '../core/Store';
import type { Actions } from '../state/actions';
import type { AppState } from '../state/AppState';
import type { ReviewOps } from '../state/ReviewOps';
import type { StyleOps } from '../state/StyleOps';
import type { RecipeOps } from '../state/RecipeOps';
import type { ChatOps } from '../state/ChatOps';
import type { Recipe } from '@shared/recipes/recipe';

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
    private readonly review: ReviewOps,
    private readonly style?: StyleOps,
    private readonly recipes?: RecipeOps,
    private readonly chat?: ChatOps,
  ) {}

  get available(): boolean {
    return Boolean(this.api?.ai);
  }

  /** Your AI saved a recipe: keep it (project or all projects) and say so; the user can remove it. */
  private async receiveRecipe(recipe: Recipe, scope: 'project' | 'all'): Promise<void> {
    if (!this.recipes) return;
    try {
      const saved = await this.recipes.save(recipe, scope, 'ai');
      this.actions.notify(
        `Your AI saved the recipe “${saved.name}”${scope === 'all' ? ' for all projects' : ''}. Find it in Transitions → Recipes.`,
      );
    } catch {
      // A broken recipe was already refused on the AI side; nothing to keep.
    }
  }

  start(): () => void {
    const ai = this.api?.ai;
    if (!ai) return () => undefined;
    const stops: Array<() => void> = [];
    if (this.chat) stops.push(this.chat.start());
    stops.push(
      ai.onEvent((event) => {
        if (event.type === 'status') this.actions.setAiStatus(event.status, event.client);
        else if (event.type === 'activity') this.actions.addAiActivity(event.at, event.text);
        else if (event.type === 'kit') this.style?.receiveDraft(event.kit);
        else if (event.type === 'recipe') void this.receiveRecipe(event.recipe, event.scope);
        else if (event.type === 'board') this.actions.receiveAiBoard(event.board);
        else if (event.type === 'chat') this.chat?.receive(event.event);
        else this.review.receive(event.proposal);
      }),
    );
    ai.status()
      .then(({ status, client }) => this.actions.setAiStatus(status, client))
      .catch(() => undefined);

    let timer: ReturnType<typeof setTimeout> | null = null;
    const publish = (): void => {
      const s = this.store.get();
      // While previewing, the AI sees the real timeline, not the preview.
      const original = s.review.original;
      const project = original
        ? { ...s.project, versions: s.project.versions.map((v) => (v.id === original.id ? original : v)) }
        : s.project;
      const snapshot: AiSnapshot =
        s.session.screen === 'editor'
          ? { project, folder: s.session.folder, missing: s.session.missing }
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

import type { DeskCutApi } from '@shared/ipc';
import { Store } from '../core/Store';
import { PanelRegistry } from '../panels/PanelRegistry';
import { registerPanels } from '../panels/registerPanels';
import { AiBridge } from '../services/AiBridge';
import { ExportBridge } from '../services/ExportBridge';
import { MediaBridge } from '../services/MediaBridge';
import { Playback, type Clock } from '../services/Playback';
import { ProjectSession, type ProjectSessionOptions } from '../services/ProjectSession';
import { Actions } from './actions';
import { createInitialState, type AppState } from './AppState';
import { EditOps } from './EditOps';
import { ReviewOps } from './ReviewOps';

/** Everything a component needs, passed in instead of imported, so components stay testable. */
export interface AppContext {
  store: Store<AppState>;
  actions: Actions;
  edit: EditOps;
  playback: Playback;
  panels: PanelRegistry;
  media: MediaBridge;
  session: ProjectSession;
  exporter: ExportBridge;
  ai: AiBridge;
  review: ReviewOps;
}

export interface AppContextOptions {
  debug?: boolean;
  state?: AppState;
  /** The preload API; absent in a plain browser or tests. */
  api?: DeskCutApi;
  /** Replaces the animation-frame clock (tests). */
  clock?: Clock;
  session?: ProjectSessionOptions;
}

export function createAppContext(options: AppContextOptions = {}): AppContext {
  const store = new Store<AppState>(options.state ?? createInitialState(), { debug: options.debug ?? false });
  const actions = new Actions(store);
  const panels = new PanelRegistry();
  registerPanels(panels);
  const review = new ReviewOps(store, actions);
  return {
    store,
    actions,
    edit: new EditOps(store, actions),
    playback: new Playback(store, actions, options.clock),
    panels,
    media: new MediaBridge(store, actions, options.api),
    session: new ProjectSession(store, actions, options.api, options.session),
    exporter: new ExportBridge(actions, options.api),
    ai: new AiBridge(store, actions, options.api, review),
    review,
  };
}

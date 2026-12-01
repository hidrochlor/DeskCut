import type { DeskCutApi } from '@shared/ipc';
import { Store } from '../core/Store';
import { PanelRegistry } from '../panels/PanelRegistry';
import { registerPanels } from '../panels/registerPanels';
import { MediaBridge } from '../services/MediaBridge';
import { Actions } from './actions';
import { createInitialState, type AppState } from './AppState';

/** Everything a component needs, passed in instead of imported, so components stay testable. */
export interface AppContext {
  store: Store<AppState>;
  actions: Actions;
  panels: PanelRegistry;
  media: MediaBridge;
}

export interface AppContextOptions {
  debug?: boolean;
  state?: AppState;
  /** The preload API; absent in a plain browser or tests. */
  api?: DeskCutApi;
}

export function createAppContext(options: AppContextOptions = {}): AppContext {
  const store = new Store<AppState>(options.state ?? createInitialState(), { debug: options.debug ?? false });
  const actions = new Actions(store);
  const panels = new PanelRegistry();
  registerPanels(panels);
  return { store, actions, panels, media: new MediaBridge(store, actions, options.api) };
}

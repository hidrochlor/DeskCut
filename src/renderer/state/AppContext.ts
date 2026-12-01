import { Store } from '../core/Store';
import { PanelRegistry } from '../panels/PanelRegistry';
import { registerPanels } from '../panels/registerPanels';
import { Actions } from './actions';
import { createInitialState, type AppState } from './AppState';

/** Everything a component needs, passed in instead of imported, so components stay testable. */
export interface AppContext {
  store: Store<AppState>;
  actions: Actions;
  panels: PanelRegistry;
}

export function createAppContext(options: { debug?: boolean; state?: AppState } = {}): AppContext {
  const store = new Store<AppState>(options.state ?? createInitialState(), { debug: options.debug ?? false });
  const panels = new PanelRegistry();
  registerPanels(panels);
  return { store, actions: new Actions(store), panels };
}

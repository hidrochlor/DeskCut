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
import { RecipeOps } from './RecipeOps';
import { ReviewOps } from './ReviewOps';
import { StyleOps } from './StyleOps';
import { VersionOps } from './VersionOps';
import { ChatOps } from './ChatOps';
import { TextImages, type TextPainter } from '../services/TextImages';
import { SpeechBridge } from '../services/SpeechBridge';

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
  chat: ChatOps;
  recipes: RecipeOps;
  style: StyleOps;
  text: TextImages;
  speech: SpeechBridge;
  versions: VersionOps;
  /** The main-process API (absent in a plain browser and some tests). */
  api?: DeskCutApi;
}

export interface AppContextOptions {
  debug?: boolean;
  state?: AppState;
  /** The preload API; absent in a plain browser or tests. */
  api?: DeskCutApi;
  /** Replaces the animation-frame clock (tests). */
  clock?: Clock;
  session?: ProjectSessionOptions;
  /** Replaces the canvas text drawing (tests); null = don't draw text. */
  textPainter?: TextPainter | null;
}

export function createAppContext(options: AppContextOptions = {}): AppContext {
  const store = new Store<AppState>(options.state ?? createInitialState(), { debug: options.debug ?? false });
  const actions = new Actions(store);
  const panels = new PanelRegistry();
  registerPanels(panels);
  const review = new ReviewOps(store, actions);
  const style = new StyleOps(store, actions, options.api);
  const recipes = new RecipeOps(store, actions, options.api);
  const chat = new ChatOps(store, actions, options.api);
  const text =
    options.textPainter === undefined
      ? new TextImages(options.api)
      : new TextImages(options.api, options.textPainter);
  return {
    store,
    actions,
    edit: new EditOps(store, actions),
    playback: new Playback(store, actions, options.clock),
    panels,
    media: new MediaBridge(store, actions, options.api),
    session: new ProjectSession(store, actions, options.api, options.session),
    exporter: new ExportBridge(actions, options.api),
    ai: new AiBridge(store, actions, options.api, review, style, recipes, chat),
    chat,
    recipes,
    review,
    style,
    text,
    speech: new SpeechBridge(store, actions, options.api),
    versions: new VersionOps(store, actions, options.api),
    ...(options.api ? { api: options.api } : {}),
  };
}

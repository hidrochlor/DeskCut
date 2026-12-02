import { AI_PANEL_ID, CLIP_PANEL_ID, REVIEW_PANEL_ID } from '../state/actions';
import { AiPanel } from './bodies/AiPanel';
import { ClipPanel } from './bodies/ClipPanel';
import { ConnectPanel } from './bodies/ConnectPanel';
import { ExportPanel } from './bodies/ExportPanel';
import { LayersPanel } from './bodies/LayersPanel';
import { MediaPanel, mediaHeaderActions } from './bodies/MediaPanel';
import { PlaceholderBody } from './bodies/PlaceholderBody';
import { ReviewPanel } from './bodies/ReviewPanel';
import { SettingsPanel } from './bodies/SettingsPanel';
import type { PanelRegistry } from './PanelRegistry';

/**
 * Every panel in the app. Each phase swaps a PlaceholderBody for the real body.
 * Ids are part of the saved UI state and tests; don't rename them.
 */
export function registerPanels(registry: PanelRegistry): void {
  registry.register({
    id: 'media',
    title: 'Media',
    tone: 'yellow',
    placement: 'top-left',
    width: 440,
    createHeaderActions: mediaHeaderActions,
    createBody: (ctx) => new MediaPanel(ctx),
  });
  registry.register({
    id: 'layers',
    title: 'Layers',
    tone: 'accent',
    placement: 'top-left',
    width: 340,
    createBody: (ctx) => new LayersPanel(ctx),
  });
  registry.register({
    id: CLIP_PANEL_ID,
    title: 'Clip',
    tone: 'accent',
    placement: 'top-right',
    width: 300,
    divider: false,
    createBody: (ctx) => new ClipPanel(ctx),
  });
  registry.register({
    id: 'transitions',
    title: 'Transitions',
    tone: 'accent',
    placement: 'near',
    width: 300,
    createBody: () => new PlaceholderBody('Pick how one clip turns into the next, and for how long.', 'P2'),
  });
  registry.register({
    id: 'text',
    title: 'Text',
    tone: 'yellow',
    placement: 'top-left',
    width: 360,
    createBody: () =>
      new PlaceholderBody(
        'Fonts, headings and captions, from your brand kit or changed for this video.',
        'P6',
      ),
  });
  registry.register({
    id: AI_PANEL_ID,
    title: 'AI',
    tone: 'accent',
    placement: 'side',
    divider: false,
    createBody: (ctx) => new AiPanel(ctx),
  });
  registry.register({
    id: REVIEW_PANEL_ID,
    title: 'Review',
    tone: 'accent',
    placement: 'side',
    divider: false,
    createBody: (ctx) => new ReviewPanel(ctx),
  });
  registry.register({
    id: 'style',
    title: 'Style',
    tone: 'yellow',
    placement: 'side',
    createBody: () =>
      new PlaceholderBody('What this video changed from your brand kit, with reset and save.', 'P6'),
  });
  registry.register({
    id: 'export',
    title: 'Export',
    tone: 'green',
    placement: 'top-right',
    width: 340,
    divider: false,
    createBody: (ctx) => new ExportPanel(ctx),
  });
  registry.register({
    id: 'settings',
    title: 'Settings',
    tone: 'muted',
    placement: 'dialog',
    width: 1080,
    frameless: true,
    createBody: (ctx) => new SettingsPanel(ctx),
  });
  registry.register({
    id: 'connect',
    title: 'Connect your AI',
    tone: 'accent',
    placement: 'dialog',
    width: 560,
    divider: false,
    createBody: (ctx) => new ConnectPanel(ctx),
  });
}

import { AI_PANEL_ID, CLIP_PANEL_ID, REVIEW_PANEL_ID } from '../state/actions';
import { AiPanel } from './bodies/AiPanel';
import { ClipPanel } from './bodies/ClipPanel';
import { ExportPanel } from './bodies/ExportPanel';
import { LayersPanel } from './bodies/LayersPanel';
import { MCP_STATUS_PANEL_ID, McpStatusPanel } from './bodies/McpStatusPanel';
import { MediaPanel, mediaHeaderActions } from './bodies/MediaPanel';
import { ReviewPanel } from './bodies/ReviewPanel';
import { SettingsPanel } from './bodies/SettingsPanel';
import { StylePanel } from './bodies/StylePanel';
import { TextPanel } from './bodies/TextPanel';
import { TransitionsPanel } from './bodies/TransitionsPanel';
import { KitPanel } from './bodies/KitPanel';
import { SOUND_PANEL_ID, SoundPanel } from './bodies/SoundPanel';
import { VersionPanel } from './bodies/VersionPanel';
import { HISTORY_PANEL_ID, HistoryPanel } from './bodies/HistoryPanel';
import { VERSION_PANEL_ID } from '../state/VersionOps';
import { KIT_PANEL_ID } from '../state/StyleOps';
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
    id: VERSION_PANEL_ID,
    title: 'Version',
    tone: 'yellow',
    placement: 'top-left',
    width: 290,
    createBody: (ctx) => new VersionPanel(ctx),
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
    id: SOUND_PANEL_ID,
    title: 'Sound',
    tone: 'green',
    placement: 'top-right',
    width: 300,
    divider: false,
    createBody: (ctx) => new SoundPanel(ctx),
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
    id: HISTORY_PANEL_ID,
    title: 'History',
    tone: 'accent',
    placement: 'top-right',
    width: 320,
    createBody: (ctx) => new HistoryPanel(ctx),
  });
  registry.register({
    id: 'transitions',
    title: 'Transitions',
    tone: 'accent',
    placement: 'top-right',
    width: 320,
    createBody: (ctx) => new TransitionsPanel(ctx),
  });
  registry.register({
    id: 'text',
    title: 'Text',
    tone: 'yellow',
    placement: 'top-left',
    width: 360,
    createBody: (ctx) => new TextPanel(ctx),
  });
  registry.register({
    id: AI_PANEL_ID,
    title: 'AI',
    tone: 'accent',
    placement: 'side',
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
    createBody: (ctx) => new StylePanel(ctx),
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
    width: 820,
    frameless: true,
    createBody: (ctx) => new SettingsPanel(ctx),
  });
  registry.register({
    id: MCP_STATUS_PANEL_ID,
    title: 'MCP',
    tone: 'accent',
    placement: 'popover',
    frameless: true,
    createBody: (ctx) => new McpStatusPanel(ctx),
  });
  registry.register({
    id: KIT_PANEL_ID,
    title: 'Brand kit',
    tone: 'accent',
    placement: 'dialog',
    width: 1040,
    frameless: true,
    createBody: (ctx) => new KitPanel(ctx),
  });
}

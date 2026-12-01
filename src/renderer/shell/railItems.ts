import type { IconName } from '../core/icons';
import type { PanelId } from '../state/AppState';

export interface RailItem {
  id: string;
  label: string;
  icon: IconName;
  panel: PanelId;
  /** tools = top of the bar; system = bottom (AI, style, settings). */
  group: 'tools' | 'system';
  /** Shows the purple dot when the AI has something new. */
  showsAiDot?: boolean;
}

/** The left bar, top to bottom. Add an item here and register its panel; nothing else changes. */
export const RAIL_ITEMS: readonly RailItem[] = [
  { id: 'media', label: 'Media', icon: 'film', panel: 'media', group: 'tools' },
  { id: 'layers', label: 'Layers', icon: 'layers', panel: 'layers', group: 'tools' },
  { id: 'transitions', label: 'Transitions', icon: 'diamond', panel: 'transitions', group: 'tools' },
  { id: 'text', label: 'Text', icon: 'text', panel: 'text', group: 'tools' },
  { id: 'ai', label: 'AI', icon: 'sparkle', panel: 'ai', group: 'system', showsAiDot: true },
  { id: 'style', label: "This video's style", icon: 'palette', panel: 'style', group: 'system' },
  { id: 'settings', label: 'Settings', icon: 'settings', panel: 'settings', group: 'system' },
];

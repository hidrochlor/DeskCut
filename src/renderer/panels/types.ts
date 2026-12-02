import type { Component } from '../core/Component';
import type { AppContext } from '../state/AppContext';
import type { PanelId } from '../state/AppState';

/**
 * Where a panel appears. Add new placements here (and in FloatingPanel.css); existing panels keep working.
 *  top-left / top-right  fixed spot on the canvas
 *  side                  full-height card on the right
 *  near                  next to the thing that was clicked (falls back to top-left without an anchor)
 *  dialog                centred, dims the whole app
 */
export type PanelPlacement = 'top-left' | 'top-right' | 'side' | 'near' | 'dialog';

/** Colour of the dot next to the panel title; maps to a token in tokens.css. */
export type PanelTone = 'accent' | 'yellow' | 'green' | 'muted';

/** A panel body that draws its own title bar content (tabs, icons) in place of the dot and title. */
export interface HeaderBar {
  headerBar(): HTMLElement;
}

export function hasHeaderBar(body: unknown): body is HeaderBar {
  return typeof (body as HeaderBar).headerBar === 'function';
}

export interface PanelDefinition {
  id: PanelId;
  title: string;
  tone: PanelTone;
  placement: PanelPlacement;
  /** Width in px; each placement has a default. */
  width?: number;
  /** No title bar: the body draws its own title and close button (Settings). */
  frameless?: boolean;
  /** Line under the title bar. Default true; panels that open with their own title block turn it off. */
  divider?: boolean;
  /** Extra buttons in the title bar, left of the close button (e.g. Import in Media). */
  createHeaderActions?(ctx: AppContext): HTMLElement[];
  /** Builds the panel's content. The frame (dot, title, close) is drawn by FloatingPanel. */
  createBody(ctx: AppContext): Component;
}

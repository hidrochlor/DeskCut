import type { Component } from '../core/Component';
import type { AppContext } from '../state/AppContext';
import type { DockSide, PanelId } from '../state/AppState';

/**
 * Where a panel appears. Add new placements here (and in FloatingPanel.css); existing panels keep working.
 *  top-left / top-right  fixed spot on the canvas
 *  side                  full-height card on the right
 *  near                  next to the thing that was clicked (falls back to top-left without an anchor)
 *  dialog                centred, dims the whole app
 *  popover               small pop-up under the button that opened it; a click elsewhere closes it
 * Every placement but dialog and popover can also be docked beside the canvas (see isDockable).
 */
export type PanelPlacement = 'top-left' | 'top-right' | 'side' | 'near' | 'dialog' | 'popover';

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

/** Every panel except dialogs and pop-ups can be docked beside the canvas. */
export function isDockable(def: PanelDefinition): boolean {
  return def.placement !== 'dialog' && def.placement !== 'popover';
}

/** The side a panel docks to from its dock button: left-hand panels go left, the rest right. */
export function homeSide(def: PanelDefinition): DockSide {
  return def.placement === 'top-left' || def.placement === 'near' ? 'left' : 'right';
}

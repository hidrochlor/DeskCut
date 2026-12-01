import type { PanelAnchor } from '../state/AppState';

/** The on-screen box of an element, used to place "near" panels next to what was clicked. */
export function anchorOf(el: Element): PanelAnchor {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

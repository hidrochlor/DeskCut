import { shallowEqual } from '../core/Store';
import type { AppContext } from '../state/AppContext';
import type { DockSide, PanelId } from '../state/AppState';
import { FloatingPanel } from './FloatingPanel';
import { isDockable } from './types';

/** Where panels go: floating ones over the canvas, dialogs over the whole app, docked ones in their column. */
export interface PanelHosts {
  floating: HTMLElement;
  dialog: HTMLElement;
  docks: Record<DockSide, HTMLElement>;
}

const SIDES: readonly DockSide[] = ['left', 'right'];

/**
 * Shows the panels the store asks for: at most one floating (`ui.openPanel`) plus one docked
 * on each side (`ui.docks`). Esc closes the floating one. Focus moves into a floating panel
 * and back to where it was on close.
 */
export class PanelManager {
  private current: FloatingPanel | null = null;
  private readonly docked = new Map<DockSide, { id: PanelId; panel: FloatingPanel }>();
  private returnFocusTo: HTMLElement | null = null;
  private readonly cleanups: Array<() => void> = [];

  constructor(
    private readonly ctx: AppContext,
    private readonly hosts: PanelHosts,
  ) {}

  start(): void {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && this.ctx.store.get().ui.openPanel !== null) {
        event.preventDefault();
        this.ctx.actions.closePanel();
      }
    };
    window.addEventListener('keydown', onKey);
    this.cleanups.push(() => window.removeEventListener('keydown', onKey));

    const onPress = (event: MouseEvent): void => this.closePopoverOnOutsidePress(event.target);
    window.addEventListener('mousedown', onPress, true);
    this.cleanups.push(() => window.removeEventListener('mousedown', onPress, true));

    this.cleanups.push(
      this.ctx.store.select(
        (s) => ({ id: s.ui.openPanel, anchor: s.ui.anchor }),
        ({ id }) => this.show(id),
        shallowEqual,
      ),
    );
    this.cleanups.push(
      this.ctx.store.select(
        (s) => s.ui.docks,
        (docks) => {
          for (const side of SIDES) this.showDocked(side, docks[side]);
        },
        shallowEqual,
      ),
    );
  }

  destroy(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.current?.destroy();
    this.current = null;
    for (const { panel } of this.docked.values()) panel.destroy();
    this.docked.clear();
  }

  /** A pop-up closes on a press outside it; its own button is left to toggle it. */
  private closePopoverOnOutsidePress(target: EventTarget | null): void {
    const id = this.ctx.store.get().ui.openPanel;
    if (id === null || this.ctx.panels.get(id)?.placement !== 'popover') return;
    if (target instanceof Element && target.closest(`[data-panel="${id}"], [data-opens="${id}"]`)) return;
    this.ctx.actions.closePanel();
  }

  private show(id: string | null): void {
    const hadPanel = this.current !== null;
    this.current?.destroy();
    this.current = null;

    if (id === null) {
      if (hadPanel && this.returnFocusTo?.isConnected) this.returnFocusTo.focus();
      this.returnFocusTo = null;
      return;
    }

    const definition = this.ctx.panels.get(id);
    if (!definition) {
      console.warn(`No panel registered with id "${id}".`);
      return;
    }

    if (!hadPanel && document.activeElement instanceof HTMLElement) {
      this.returnFocusTo = document.activeElement;
    }
    const overApp = definition.placement === 'dialog' || definition.placement === 'popover';
    const host = overApp ? this.hosts.dialog : this.hosts.floating;
    const panel = new FloatingPanel(definition, this.ctx).mount(host);
    panel.placeNear(this.ctx.store.get().ui.anchor, host.getBoundingClientRect());
    panel.focus();
    this.current = panel;
  }

  private showDocked(side: DockSide, id: PanelId | null): void {
    const now = this.docked.get(side);
    if (now?.id === id) return;
    now?.panel.destroy();
    this.docked.delete(side);
    if (id === null) return;
    const definition = this.ctx.panels.get(id);
    if (!definition || !isDockable(definition)) {
      console.warn(`Panel "${id}" can't be docked.`);
      return;
    }
    const panel = new FloatingPanel(definition, this.ctx, side).mount(this.hosts.docks[side]);
    this.docked.set(side, { id, panel });
  }
}

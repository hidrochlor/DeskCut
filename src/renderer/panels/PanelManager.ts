import { shallowEqual } from '../core/Store';
import type { AppContext } from '../state/AppContext';
import { FloatingPanel } from './FloatingPanel';

/**
 * Shows at most one panel at a time, driven by `ui.openPanel` in the store.
 * Floating panels go in the work area; dialogs go over the whole app.
 * Esc closes. Focus moves into the panel and back to where it was on close.
 */
export class PanelManager {
  private current: FloatingPanel | null = null;
  private returnFocusTo: HTMLElement | null = null;
  private readonly cleanups: Array<() => void> = [];

  constructor(
    private readonly ctx: AppContext,
    private readonly floatingHost: HTMLElement,
    private readonly dialogHost: HTMLElement,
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

    this.cleanups.push(
      this.ctx.store.select(
        (s) => ({ id: s.ui.openPanel, anchor: s.ui.anchor }),
        ({ id }) => this.show(id),
        shallowEqual,
      ),
    );
  }

  destroy(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.current?.destroy();
    this.current = null;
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
    const host = definition.placement === 'dialog' ? this.dialogHost : this.floatingHost;
    const panel = new FloatingPanel(definition, this.ctx).mount(host);
    panel.placeNear(this.ctx.store.get().ui.anchor, host.getBoundingClientRect());
    panel.focus();
    this.current = panel;
  }
}

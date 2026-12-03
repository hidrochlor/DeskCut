import type { DockSide } from '../state/AppState';

/** Where a dragged panel sits, in pixels from the top-left of the area it floats in. */
interface Spot {
  left: number;
  top: number;
}

/** Controls that must keep working when they are inside the drag handle. */
const CONTROLS = 'button, input, select, textarea, a, [contenteditable]';

/** Panels remember where they were put while the app is open (closing and reopening keeps it). */
const remembered = new Map<string, Spot>();

/** Releasing the pointer this close to the left or right edge of the area docks the panel there. */
const DOCK_EDGE_PX = 36;

/**
 * Lets a floating panel be moved by its title bar, so it can be pushed off the frame or the
 * timeline. Double-clicking the bar puts it back. The panel stays inside its area.
 * With `onDock`, dragging it to the left or right edge docks it there (the area shows where).
 */
export class PanelDrag {
  private start: { x: number; y: number; spot: Spot } | null = null;
  private dockHint: DockSide | null = null;
  private readonly down = (e: PointerEvent): void => this.onDown(e);
  private readonly move = (e: PointerEvent): void => this.onMove(e);
  private readonly up = (e: PointerEvent): void => this.onUp(e);
  private readonly reset = (e: MouseEvent): void => this.onReset(e);

  constructor(
    private readonly id: string,
    private readonly card: HTMLElement,
    private readonly handle: HTMLElement,
    private readonly onDock?: (side: DockSide) => void,
  ) {}

  attach(): void {
    this.handle.classList.add('dc-panel__header--draggable');
    this.handle.addEventListener('pointerdown', this.down);
    this.handle.addEventListener('pointermove', this.move);
    this.handle.addEventListener('pointerup', this.up);
    this.handle.addEventListener('pointercancel', this.up);
    this.handle.addEventListener('dblclick', this.reset);
    const saved = remembered.get(this.id);
    if (saved) requestAnimationFrame(() => this.card.isConnected && this.place(saved));
  }

  detach(): void {
    this.handle.removeEventListener('pointerdown', this.down);
    this.handle.removeEventListener('pointermove', this.move);
    this.handle.removeEventListener('pointerup', this.up);
    this.handle.removeEventListener('pointercancel', this.up);
    this.handle.removeEventListener('dblclick', this.reset);
  }

  private host(): HTMLElement | null {
    return this.card.offsetParent instanceof HTMLElement ? this.card.offsetParent : null;
  }

  private current(): Spot | null {
    const host = this.host();
    if (!host) return null;
    const card = this.card.getBoundingClientRect();
    const area = host.getBoundingClientRect();
    return { left: card.left - area.left, top: card.top - area.top };
  }

  /** Puts the card at a spot, kept inside the area (the title bar always stays reachable). */
  private place(spot: Spot): Spot {
    const host = this.host();
    if (!host) return spot;
    const area = host.getBoundingClientRect();
    const width = this.card.offsetWidth;
    if (!this.card.classList.contains('dc-panel--moved')) {
      // A full-height panel keeps its height once it no longer hangs from the top and bottom.
      if (this.card.classList.contains('dc-panel--side')) {
        this.card.style.height = `${Math.min(this.card.offsetHeight, area.height)}px`;
      }
      this.card.classList.add('dc-panel--moved');
    }
    const height = this.card.offsetHeight;
    const next = {
      left: Math.min(Math.max(spot.left, 0), Math.max(0, area.width - width)),
      top: Math.min(Math.max(spot.top, 0), Math.max(0, area.height - Math.min(height, 48))),
    };
    this.card.style.left = `${next.left}px`;
    this.card.style.top = `${next.top}px`;
    return next;
  }

  private onDown(e: PointerEvent): void {
    if (e.button !== 0 || (e.target as HTMLElement).closest(CONTROLS)) return;
    const spot = this.current();
    if (!spot) return;
    this.start = { x: e.clientX, y: e.clientY, spot };
    this.handle.setPointerCapture?.(e.pointerId);
    this.handle.classList.add('dc-panel__header--dragging');
    e.preventDefault();
  }

  private onMove(e: PointerEvent): void {
    if (!this.start) return;
    const spot = this.place({
      left: this.start.spot.left + e.clientX - this.start.x,
      top: this.start.spot.top + e.clientY - this.start.y,
    });
    remembered.set(this.id, spot);
    this.showDockHint(this.dockSideAt(e.clientX));
  }

  private dockSideAt(clientX: number): DockSide | null {
    const host = this.host();
    if (!this.onDock || !host) return null;
    const area = host.getBoundingClientRect();
    if (clientX - area.left < DOCK_EDGE_PX) return 'left';
    if (area.right - clientX < DOCK_EDGE_PX) return 'right';
    return null;
  }

  private showDockHint(side: DockSide | null): void {
    if (side === this.dockHint) return;
    this.dockHint = side;
    const host = this.host();
    if (!host) return;
    if (side) host.dataset['dockHint'] = side;
    else delete host.dataset['dockHint'];
  }

  private onUp(e: PointerEvent): void {
    if (!this.start) return;
    this.start = null;
    this.handle.releasePointerCapture?.(e.pointerId);
    this.handle.classList.remove('dc-panel__header--dragging');
    const side = e.type === 'pointerup' ? this.dockHint : null;
    this.showDockHint(null);
    if (side && this.onDock) {
      // Docked panels don't float, so forget where this one was moved to.
      remembered.delete(this.id);
      this.onDock(side);
    }
  }

  private onReset(e: MouseEvent): void {
    if ((e.target as HTMLElement).closest(CONTROLS)) return;
    remembered.delete(this.id);
    this.card.classList.remove('dc-panel--moved');
    this.card.style.removeProperty('left');
    this.card.style.removeProperty('top');
    this.card.style.removeProperty('height');
  }
}

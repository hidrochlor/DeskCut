import { Component } from '../core/Component';
import { cx, h } from '../core/dom';
import './Sash.css';

export interface SashOptions {
  /** 'row' sits between areas stacked top to bottom (drag up/down); 'column' between side-by-side areas. */
  orientation: 'row' | 'column';
  /** Which edge of its parent it covers (it sits in the gap next to that edge). */
  edge: 'top' | 'left' | 'right';
  label: string;
  /** Current size, in px, of the area this line resizes. */
  size(): number;
  /** Asks for a new size; the owner applies its limits. */
  resize(px: number): void;
  /** Dragging toward +x / +y makes the area bigger (1) or smaller (-1). */
  grows: 1 | -1;
  /** Double-click (and Enter). */
  onToggle?(): void;
  /** Dragging or a key press has finished: a good moment to remember the size. */
  onDone?(): void;
}

const KEY_STEP_PX = 16;

/**
 * A resize line in the gap between two window panels. Invisible until hovered, then a thin
 * accent line; drag to resize, double-click to fold/unfold. Arrow keys work when focused.
 */
export class Sash extends Component {
  private start: { at: number; size: number } | null = null;

  constructor(private readonly options: SashOptions) {
    super();
  }

  protected render(): HTMLElement {
    const { orientation, edge, label, onToggle } = this.options;
    return h('div', {
      class: cx('dc-sash', `dc-sash--${orientation}`, `dc-sash--${edge}`),
      attrs: {
        role: 'separator',
        tabindex: 0,
        'aria-orientation': orientation === 'row' ? 'horizontal' : 'vertical',
        'aria-label': label,
        title: onToggle ? `${label} · double-click to fold` : label,
      },
    });
  }

  protected override onMount(): void {
    const el = this.el;
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', (e) => this.onUp(e));
    el.addEventListener('dblclick', () => this.options.onToggle?.());
    el.addEventListener('keydown', (e) => this.onKey(e));
  }

  private coord(e: PointerEvent): number {
    return this.options.orientation === 'row' ? e.clientY : e.clientX;
  }

  private onDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.start = { at: this.coord(e), size: this.options.size() };
    this.el.setPointerCapture?.(e.pointerId);
    this.el.classList.add('dc-sash--active');
    document.body.classList.add(`dc-resizing--${this.options.orientation}`);
    e.preventDefault();
  }

  private onMove(e: PointerEvent): void {
    if (!this.start) return;
    const moved = this.coord(e) - this.start.at;
    this.options.resize(Math.round(this.start.size + moved * this.options.grows));
  }

  private onUp(e: PointerEvent): void {
    if (!this.start) return;
    this.start = null;
    this.el.releasePointerCapture?.(e.pointerId);
    this.el.classList.remove('dc-sash--active');
    document.body.classList.remove(`dc-resizing--${this.options.orientation}`);
    this.options.onDone?.();
  }

  private onKey(e: KeyboardEvent): void {
    const { orientation, grows } = this.options;
    const back = orientation === 'row' ? 'ArrowUp' : 'ArrowLeft';
    const forward = orientation === 'row' ? 'ArrowDown' : 'ArrowRight';
    if (e.key === 'Enter') {
      this.options.onToggle?.();
    } else if (e.key === back || e.key === forward) {
      const sign = e.key === forward ? 1 : -1;
      this.options.resize(this.options.size() + sign * grows * KEY_STEP_PX);
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.options.onDone?.();
  }
}

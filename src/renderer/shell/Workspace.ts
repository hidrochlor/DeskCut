import { Component } from '../core/Component';
import { h } from '../core/dom';
import type { PanelHosts } from '../panels/PanelManager';
import { isDockable } from '../panels/types';
import { LayoutPrefs } from '../services/LayoutPrefs';
import type { AppContext } from '../state/AppContext';
import type { DockSide, PanelDocks } from '../state/AppState';
import { TimelineView } from '../timeline/TimelineView';
import { Canvas } from './Canvas';
import { Sash } from './Sash';
import { Toast } from './Toast';

/** Mirrors --dc-timeline-collapsed in tokens.css: the timeline folded to its tool row. */
const COLLAPSED_PX = 34;
/** Dragging the timeline below this folds it. */
const FOLD_BELOW_PX = 80;
const MIN_TIMELINE_PX = 110;
/** Space always left for the frame above the timeline. */
const MIN_CANVAS_PX = 160;
const MIN_DOCK_PX = 220;
const MAX_DOCK_PX = 560;

/**
 * The editing area under the top bar: an optional docked panel on each side, and in the
 * middle the canvas above the timeline. Each is its own panel; the gaps between them are
 * resize lines (drag; double-click folds the timeline or resets a dock's width).
 * Floating panels float over the middle part only.
 */
export class Workspace extends Component {
  private readonly center = h('div', { class: 'dc-center' });
  private readonly timelineSlot = h('div', { class: 'dc-center__timeline' });
  private readonly floating = h('div', { class: 'dc-center__panels' });
  private readonly docks: Record<DockSide, HTMLElement> = {
    left: h('aside', { class: 'dc-dock dc-dock--left', attrs: { hidden: true } }),
    right: h('aside', { class: 'dc-dock dc-dock--right', attrs: { hidden: true } }),
  };
  private readonly dockHosts: Record<DockSide, HTMLElement> = {
    left: h('div', { class: 'dc-dock__host' }),
    right: h('div', { class: 'dc-dock__host' }),
  };
  private timelineHeight: number | null;
  private collapsed: boolean;
  private readonly dockWidth: Record<DockSide, number | null>;

  constructor(
    private readonly ctx: AppContext,
    private readonly prefs: LayoutPrefs = new LayoutPrefs(),
  ) {
    super();
    const saved = prefs.get();
    this.timelineHeight = saved.timelineHeight;
    this.collapsed = saved.timelineCollapsed;
    this.dockWidth = { ...saved.dockWidth };
  }

  /** Where PanelManager puts floating and docked panels (dialogs go elsewhere). */
  get hosts(): Omit<PanelHosts, 'dialog'> {
    return { floating: this.floating, docks: this.dockHosts };
  }

  protected render(): HTMLElement {
    this.docks.left.append(this.dockHosts.left);
    this.docks.right.append(this.dockHosts.right);
    return h('main', { class: 'dc-work' }, this.docks.left, this.center, this.docks.right);
  }

  protected override onMount(): void {
    const { ctx, center, timelineSlot } = this;
    this.child(new Canvas(ctx), center);
    center.append(timelineSlot, this.floating);
    this.child(new TimelineView(ctx), timelineSlot);
    this.child(
      new Sash({
        orientation: 'row',
        edge: 'top',
        label: 'Resize timeline',
        grows: -1,
        size: () => timelineSlot.getBoundingClientRect().height,
        resize: (px) => this.resizeTimeline(px),
        onToggle: () => this.toggleTimeline(),
        onDone: () =>
          this.prefs.update({ timelineHeight: this.timelineHeight, timelineCollapsed: this.collapsed }),
      }),
      timelineSlot,
    );
    this.child(new Toast(ctx), center);

    for (const side of ['left', 'right'] as const) {
      this.child(
        new Sash({
          orientation: 'column',
          edge: side === 'left' ? 'right' : 'left',
          label: `Resize ${side} dock`,
          grows: side === 'left' ? 1 : -1,
          size: () => this.docks[side].getBoundingClientRect().width,
          resize: (px) => this.resizeDock(side, px),
          onToggle: () => this.resizeDock(side, null),
          onDone: () => this.prefs.update({ dockWidth: { ...this.dockWidth } }),
        }),
        this.docks[side],
      );
      this.applyDockWidth(side);
    }
    this.applyTimeline();

    this.restoreDocks(this.prefs.get().docks);
    this.own(
      ctx.store.select(
        (s) => s.ui.docks,
        (docks) => {
          this.docks.left.hidden = docks.left === null;
          this.docks.right.hidden = docks.right === null;
          this.prefs.update({ docks: { left: docks.left, right: docks.right } });
        },
      ),
    );
  }

  /* Timeline height */

  private resizeTimeline(px: number): void {
    if (px < FOLD_BELOW_PX) {
      this.collapsed = true;
    } else {
      const room = this.center.getBoundingClientRect().height - MIN_CANVAS_PX;
      this.collapsed = false;
      this.timelineHeight = Math.round(
        Math.max(MIN_TIMELINE_PX, Math.min(px, Math.max(MIN_TIMELINE_PX, room))),
      );
    }
    this.applyTimeline();
  }

  private toggleTimeline(): void {
    this.collapsed = !this.collapsed;
    this.applyTimeline();
    this.prefs.update({ timelineCollapsed: this.collapsed });
  }

  private applyTimeline(): void {
    const value = this.collapsed
      ? `${COLLAPSED_PX}px`
      : this.timelineHeight
        ? `${this.timelineHeight}px`
        : 'var(--dc-timeline-height)';
    this.center.style.setProperty('--dc-tl-height', value);
    this.center.classList.toggle('dc-center--folded', this.collapsed);
  }

  /* Dock widths */

  /** null = back to the default width. */
  private resizeDock(side: DockSide, px: number | null): void {
    const max = Math.max(MIN_DOCK_PX, Math.min(MAX_DOCK_PX, this.el.getBoundingClientRect().width * 0.4));
    this.dockWidth[side] = px === null ? null : Math.round(Math.max(MIN_DOCK_PX, Math.min(px, max)));
    this.applyDockWidth(side);
    if (px === null) this.prefs.update({ dockWidth: { ...this.dockWidth } });
  }

  private applyDockWidth(side: DockSide): void {
    const width = this.dockWidth[side];
    if (width) this.docks[side].style.setProperty('--dc-dock-size', `${width}px`);
    else this.docks[side].style.removeProperty('--dc-dock-size');
  }

  /** Brings back last session's docks, skipping panels that no longer exist or can't dock. */
  private restoreDocks(saved: PanelDocks): void {
    const ok = (id: string | null): string | null => {
      const def = id ? this.ctx.panels.get(id) : undefined;
      return def && isDockable(def) ? def.id : null;
    };
    const docks = { left: ok(saved.left), right: ok(saved.right) };
    if (docks.left && docks.left === docks.right) docks.right = null;
    if (docks.left || docks.right) this.ctx.actions.restoreDocks(docks);
  }
}

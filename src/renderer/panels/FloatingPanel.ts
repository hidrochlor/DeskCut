import { Component } from '../core/Component';
import { cx, h } from '../core/dom';
import { icon } from '../core/icons';
import type { AppContext } from '../state/AppContext';
import type { DockSide, PanelAnchor } from '../state/AppState';
import { PanelDrag } from './PanelDrag';
import { hasHeaderBar, homeSide, isDockable, type PanelDefinition } from './types';
import './FloatingPanel.css';

const GAP = 12;

/**
 * The frame every panel shares: coloured dot, title, dock and close buttons, scrollable body.
 * Floating, it can be moved by its title bar (and docked by dragging it to an edge);
 * docked (`dock` set), it fills its column beside the canvas.
 */
export class FloatingPanel extends Component {
  private closeButton: HTMLButtonElement | null = null;
  private card: HTMLElement | null = null;

  constructor(
    private readonly definition: PanelDefinition,
    private readonly ctx: AppContext,
    private readonly dock: DockSide | null = null,
  ) {
    super();
  }

  protected render(): HTMLElement {
    const { definition: def, dock } = this;
    const { actions } = this.ctx;
    const floating = dock === null;
    const dockable = isDockable(def);
    this.closeButton = h(
      'button',
      {
        class: 'dc-panel__close',
        attrs: { type: 'button', 'aria-label': `Close ${def.title}`, title: 'Close' },
        on: { click: () => (dock ? actions.closeDock(dock) : actions.closePanel()) },
      },
      icon('close', 14),
    );
    const side = homeSide(def);
    const dockButton = dockable
      ? h(
          'button',
          {
            class: 'dc-panel__dock',
            attrs: {
              type: 'button',
              'aria-label': floating ? `Dock ${def.title} to the ${side}` : `Float ${def.title}`,
              title: floating ? `Dock to the ${side} (or drag it to an edge)` : 'Float',
            },
            on: { click: () => (floating ? actions.dockPanel(def.id, side) : actions.floatPanel(def.id)) },
          },
          icon(floating ? (side === 'left' ? 'dockLeft' : 'dockRight') : 'popOut', 14),
        )
      : null;

    const body = h('div', { class: 'dc-panel__body' });
    this.card = h(
      'section',
      {
        class: cx('dc-panel', floating ? `dc-panel--${def.placement}` : `dc-panel--docked`),
        attrs: { role: floating ? 'dialog' : 'region', 'aria-label': def.title },
        dataset: { panel: def.id, ...(dock ? { dock } : {}) },
        style: floating && def.width ? { '--dc-panel-width': `${def.width}px` } : {},
      },
      def.frameless
        ? null
        : h(
            'header',
            { class: cx('dc-panel__header', def.divider === false && 'dc-panel__header--plain') },
            floating && dockable
              ? h(
                  'span',
                  { class: 'dc-panel__grip', attrs: { 'aria-hidden': 'true', title: 'Drag to move' } },
                  '⋯',
                )
              : null,
            h('span', { class: cx('dc-panel__dot', `dc-panel__dot--${def.tone}`) }),
            h('span', { class: 'dc-panel__title' }, def.title),
            ...(def.createHeaderActions?.(this.ctx) ?? []),
            dockButton,
            this.closeButton,
          ),
      body,
    );
    const content = def.createBody(this.ctx);
    this.child(content, body);
    const header = this.card.querySelector<HTMLElement>('.dc-panel__header');
    if (header && hasHeaderBar(content)) {
      // The body's own bar (tabs, icons) takes the place of the dot and title.
      header.querySelector('.dc-panel__dot')?.remove();
      header.querySelector('.dc-panel__title')?.replaceWith(content.headerBar());
      header.classList.add('dc-panel__header--bar');
    }
    if (header && floating && dockable) {
      const drag = new PanelDrag(def.id, this.card, header, (to) => actions.dockPanel(def.id, to));
      drag.attach();
      this.own(() => drag.detach());
    }

    if (def.placement === 'dialog') {
      const backdrop = h('div', { class: 'dc-dialog' }, this.card);
      backdrop.addEventListener('mousedown', (event) => {
        if (event.target === backdrop) actions.closePanel();
      });
      return backdrop;
    }
    return this.card;
  }

  focus(): void {
    const target = this.definition.frameless
      ? this.card?.querySelector<HTMLElement>('button, input, select')
      : this.closeButton;
    target?.focus();
  }

  /** "near" panels go above the anchor, pop-ups centred under it; both stay inside the host. */
  placeNear(anchor: PanelAnchor | null, host: DOMRect): void {
    if (this.dock || !anchor || !this.card) return;
    if (this.definition.placement === 'popover') {
      const width = this.card.offsetWidth;
      const centre = anchor.left + anchor.width / 2 - host.left;
      const left = Math.max(Math.min(centre - width / 2, host.width - width - GAP), GAP);
      this.card.style.setProperty('top', `${anchor.top + anchor.height - host.top + GAP / 2}px`);
      this.card.style.setProperty('left', `${left}px`);
      this.card.style.setProperty('right', 'auto');
      return;
    }
    if (this.definition.placement !== 'near') return;
    const width = this.card.offsetWidth;
    const centre = anchor.left + anchor.width / 2 - host.left;
    const left = Math.min(Math.max(centre - width / 2, GAP), host.width - width - GAP);
    const bottom = host.bottom - anchor.top + GAP;
    this.card.style.setProperty('left', `${left}px`);
    this.card.style.setProperty('bottom', `${bottom}px`);
    this.card.classList.add('dc-panel--anchored');
  }
}

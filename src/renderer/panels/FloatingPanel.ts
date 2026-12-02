import { Component } from '../core/Component';
import { cx, h } from '../core/dom';
import { icon } from '../core/icons';
import type { AppContext } from '../state/AppContext';
import type { PanelAnchor } from '../state/AppState';
import { PanelDrag } from './PanelDrag';
import { hasHeaderBar, type PanelDefinition } from './types';
import './FloatingPanel.css';

const GAP = 12;
/** Panels on the right sit over the frame and timeline, so they can be moved out of the way. */
const DRAGGABLE: readonly string[] = ['top-right', 'side'];

/** The frame every panel shares: coloured dot, title, close button, scrollable body. */
export class FloatingPanel extends Component {
  private closeButton: HTMLButtonElement | null = null;
  private card: HTMLElement | null = null;

  constructor(
    private readonly definition: PanelDefinition,
    private readonly ctx: AppContext,
  ) {
    super();
  }

  protected render(): HTMLElement {
    const { definition: def } = this;
    this.closeButton = h(
      'button',
      {
        class: 'dc-panel__close',
        attrs: { type: 'button', 'aria-label': `Close ${def.title}` },
        on: { click: () => this.ctx.actions.closePanel() },
      },
      icon('close', 16),
    );

    const body = h('div', { class: 'dc-panel__body' });
    this.card = h(
      'section',
      {
        class: cx('dc-panel', `dc-panel--${def.placement}`),
        attrs: { role: 'dialog', 'aria-label': def.title },
        dataset: { panel: def.id },
        style: def.width ? { '--dc-panel-width': `${def.width}px` } : {},
      },
      def.frameless
        ? null
        : h(
            'header',
            { class: cx('dc-panel__header', def.divider === false && 'dc-panel__header--plain') },
            DRAGGABLE.includes(def.placement)
              ? h(
                  'span',
                  { class: 'dc-panel__grip', attrs: { 'aria-hidden': 'true', title: 'Drag to move' } },
                  '⋯',
                )
              : null,
            h('span', { class: cx('dc-panel__dot', `dc-panel__dot--${def.tone}`) }),
            h('span', { class: 'dc-panel__title' }, def.title),
            ...(def.createHeaderActions?.(this.ctx) ?? []),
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
    if (header && DRAGGABLE.includes(def.placement)) {
      const drag = new PanelDrag(def.id, this.card, header);
      drag.attach();
      this.own(() => drag.detach());
    }

    if (def.placement === 'dialog') {
      const backdrop = h('div', { class: 'dc-dialog' }, this.card);
      backdrop.addEventListener('mousedown', (event) => {
        if (event.target === backdrop) this.ctx.actions.closePanel();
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

  /** For "near" panels: places the card above the anchor, inside the host. */
  placeNear(anchor: PanelAnchor | null, host: DOMRect): void {
    if (this.definition.placement !== 'near' || !anchor || !this.card) return;
    const width = this.card.offsetWidth;
    const centre = anchor.left + anchor.width / 2 - host.left;
    const left = Math.min(Math.max(centre - width / 2, GAP), host.width - width - GAP);
    const bottom = host.bottom - anchor.top + GAP;
    this.card.style.setProperty('left', `${left}px`);
    this.card.style.setProperty('bottom', `${bottom}px`);
    this.card.classList.add('dc-panel--anchored');
  }
}

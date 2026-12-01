import { Component } from '../core/Component';
import { h } from '../core/dom';
import { icon } from '../core/icons';
import type { AppContext } from '../state/AppContext';
import { anchorOf } from './anchor';
import { RAIL_ITEMS, type RailItem } from './railItems';
import './Rail.css';

/** The narrow left bar. Each button toggles its panel; the AI button shows a dot for unseen activity. */
export class Rail extends Component {
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private aiDot: HTMLElement | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    const tools = RAIL_ITEMS.filter((i) => i.group === 'tools').map((i) => this.button(i));
    const system = RAIL_ITEMS.filter((i) => i.group === 'system').map((i) => this.button(i));
    return h(
      'nav',
      { class: 'dc-rail', attrs: { 'aria-label': 'Tools' } },
      ...tools,
      h('div', { class: 'dc-rail__spacer' }),
      ...system,
    );
  }

  protected override onMount(): void {
    const { store } = this.ctx;
    this.own(
      store.select(
        (s) => s.ui.openPanel,
        (open) => {
          for (const item of RAIL_ITEMS) {
            const active = open === item.panel;
            const btn = this.buttons.get(item.id);
            btn?.classList.toggle('dc-rail__btn--active', active);
            btn?.setAttribute('aria-pressed', String(active));
          }
        },
      ),
    );
    this.own(
      store.select(
        (s) => s.ai.unread,
        (unread) => {
          this.aiDot?.toggleAttribute('hidden', unread === 0);
          const btn = this.buttons.get('ai');
          btn?.setAttribute('aria-label', unread > 0 ? `AI, ${unread} new` : 'AI');
        },
      ),
    );
  }

  private button(item: RailItem): HTMLButtonElement {
    const btn = h(
      'button',
      {
        class: 'dc-rail__btn',
        attrs: { type: 'button', 'aria-label': item.label, title: item.label, 'aria-pressed': 'false' },
        dataset: { rail: item.id },
        on: { click: () => this.ctx.actions.togglePanel(item.panel, anchorOf(btn)) },
      },
      icon(item.icon, 18),
    );
    if (item.showsAiDot) {
      this.aiDot = h('span', { class: 'dc-rail__dot', attrs: { hidden: true } });
      btn.append(this.aiDot);
    }
    this.buttons.set(item.id, btn);
    return btn;
  }
}

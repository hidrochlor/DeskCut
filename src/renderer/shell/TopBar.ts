import { Component } from '../core/Component';
import { clear, h } from '../core/dom';
import { icon } from '../core/icons';
import { shallowEqual } from '../core/Store';
import type { AppContext } from '../state/AppContext';
import type { AiState } from '../state/AppState';
import { anchorOf } from './anchor';
import './TopBar.css';

/** Full-width top bar: project name, version, AI connection status, Export. Doubles as the window drag area. */
export class TopBar extends Component {
  private nameEl: HTMLElement | null = null;
  private versionSelect: HTMLSelectElement | null = null;
  private plugButton: HTMLButtonElement | null = null;
  private plugDot: HTMLElement | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    const { actions } = this.ctx;
    this.nameEl = h('span', { class: 'dc-topbar__name' });
    this.versionSelect = h('select', {
      class: 'dc-topbar__version',
      attrs: { 'aria-label': 'Version' },
      on: { change: (e) => actions.setActiveVersion((e.target as HTMLSelectElement).value) },
    });
    this.plugDot = h('span', { class: 'dc-topbar__plug-dot' });
    this.plugButton = h(
      'button',
      {
        class: 'dc-topbar__plug',
        attrs: { type: 'button' },
        on: { click: () => actions.togglePanel('connect') },
      },
      icon('plug', 16),
      this.plugDot,
    );
    const exportButton = h(
      'button',
      {
        class: 'dc-topbar__export',
        attrs: { type: 'button' },
        on: { click: () => actions.togglePanel('export', anchorOf(exportButton)) },
      },
      icon('download', 15, 2.2),
      'Export',
    );

    return h(
      'header',
      { class: 'dc-topbar' },
      h('div', { class: 'dc-topbar__logo' }, icon('logo', 14, 2.4)),
      h('span', { class: 'dc-topbar__divider' }),
      this.nameEl,
      this.versionSelect,
      h('div', { class: 'dc-topbar__drag' }),
      this.plugButton,
      exportButton,
    );
  }

  protected override onMount(): void {
    const { store } = this.ctx;
    this.own(
      store.select(
        (s) => s.project.name,
        (name) => this.nameEl?.replaceChildren(name),
      ),
    );
    this.own(
      store.select(
        (s) => ({ versions: s.project.versions, active: s.project.activeVersionId }),
        ({ versions, active }) => {
          const select = this.versionSelect;
          if (!select) return;
          clear(select);
          for (const v of versions) {
            select.append(h('option', { attrs: { value: v.id, selected: v.id === active } }, v.name));
          }
          select.value = active;
        },
        shallowEqual,
      ),
    );
    this.own(
      store.select(
        (s) => s.ai,
        (ai) => this.showAi(ai),
      ),
    );
  }

  private showAi(ai: AiState): void {
    const label =
      ai.status === 'connected'
        ? `AI connected via MCP${ai.clientName ? ` (${ai.clientName})` : ''}`
        : ai.status === 'waiting'
          ? 'Waiting for your AI app to connect'
          : 'No AI connected. Click to connect';
    this.plugButton?.setAttribute('aria-label', label);
    this.plugButton?.setAttribute('title', label);
    if (this.plugDot) this.plugDot.dataset['status'] = ai.status;
  }
}

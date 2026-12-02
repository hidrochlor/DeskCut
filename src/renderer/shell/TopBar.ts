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
    this.nameEl = h('span', {
      class: 'dc-topbar__name',
      attrs: { title: 'Double-click to rename' },
      on: { dblclick: () => this.rename() },
    });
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
      h(
        'button',
        {
          class: 'dc-topbar__logo',
          attrs: { type: 'button', 'aria-label': 'All projects', title: 'All projects' },
          on: { click: () => void this.ctx.session.showStartScreen() },
        },
        icon('logo', 14, 2.4),
      ),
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

  private rename(): void {
    const name = this.nameEl;
    if (!name) return;
    const input = h('input', {
      class: 'dc-topbar__name-input',
      attrs: {
        type: 'text',
        value: this.ctx.store.get().project.name,
        maxlength: 120,
        'aria-label': 'Project name',
      },
    });
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      done = true;
      if (save) this.ctx.actions.renameProject(input.value);
      input.replaceWith(name);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    name.replaceWith(input);
    input.focus();
    input.select();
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

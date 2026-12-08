import { Component } from '../core/Component';
import { clear, h } from '../core/dom';
import { icon } from '../core/icons';
import { openSettingsAt } from '../panels/bodies/SettingsPanel';
import { shallowEqual } from '../core/Store';
import type { AppContext } from '../state/AppContext';
import { VERSION_PANEL_ID } from '../state/VersionOps';
import type { AiState } from '../state/AppState';
import { anchorOf } from './anchor';
import { SaveStatus } from './SaveStatus';
import { ShapeSwitch } from './ShapeSwitch';
import './TopBar.css';

/**
 * Full-width top bar: project name with its save dot, version, video shape, MCP connection
 * status (opens Settings → Connections), Export. Doubles as the window drag area.
 */
const ACTION = { short: '__new-short', copy: '__copy', settings: '__settings' } as const;

export class TopBar extends Component {
  private nameEl: HTMLElement | null = null;
  private versionSelect: HTMLSelectElement | null = null;
  private plugButton: HTMLButtonElement | null = null;
  private plugDot: HTMLElement | null = null;
  private plugText: HTMLElement | null = null;
  /** Where the save dot and the shape switch are mounted (display: contents). */
  private readonly saveSlot = h('span', { class: 'dc-topbar__slot' });
  private readonly shapeSlot = h('span', { class: 'dc-topbar__slot' });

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
      on: { change: (e) => this.pickVersion((e.target as HTMLSelectElement).value) },
    });
    this.plugDot = h('span', { class: 'dc-topbar__plug-dot' });
    this.plugText = h('span', {});
    this.plugButton = h(
      'button',
      {
        class: 'dc-topbar__plug',
        attrs: { type: 'button' },
        on: { click: () => openSettingsAt(this.ctx, 'ai', 'mcp') },
      },
      this.plugDot,
      this.plugText,
    );
    const exportButton = h(
      'button',
      {
        class: 'dc-topbar__export',
        attrs: { type: 'button' },
        on: { click: () => actions.togglePanel('export', anchorOf(exportButton)) },
      },
      icon('download', 13, 2.2),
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
        icon('logo', 12, 2.4),
      ),
      this.nameEl,
      this.saveSlot,
      this.versionSelect,
      h('span', { class: 'dc-topbar__divider' }),
      this.shapeSlot,
      h('div', { class: 'dc-topbar__drag' }),
      this.plugButton,
      exportButton,
    );
  }

  protected override onMount(): void {
    const { store } = this.ctx;
    this.child(new SaveStatus(this.ctx), this.saveSlot);
    this.child(new ShapeSwitch(this.ctx), this.shapeSlot);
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
          select.append(
            h('option', { attrs: { disabled: true } }, '──────────'),
            h('option', { attrs: { value: ACTION.short } }, '＋ New 9:16 Short from this'),
            h('option', { attrs: { value: ACTION.copy } }, '＋ Copy this version'),
            h('option', { attrs: { value: ACTION.settings } }, 'Version settings…'),
          );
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

  /** The version dropdown: a version to show, or one of the actions at its end. */
  private pickVersion(value: string): void {
    const { actions, versions, store } = this.ctx;
    if (value === ACTION.short) versions.newShort();
    else if (value === ACTION.copy) versions.duplicate();
    else if (value === ACTION.settings) actions.openPanel(VERSION_PANEL_ID);
    else {
      actions.setActiveVersion(value);
      const v = store.get().project.versions.find((x) => x.id === value);
      // Versions made from another one show their card (screen 11).
      if (v?.source) actions.openPanel(VERSION_PANEL_ID);
      else if (store.get().ui.openPanel === VERSION_PANEL_ID) actions.closePanel();
    }
    if (this.versionSelect) this.versionSelect.value = store.get().project.activeVersionId;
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
    this.plugText?.replaceChildren(ai.status === 'connected' ? 'MCP connected' : 'MCP not connected');
    this.plugButton?.setAttribute('aria-label', label);
    this.plugButton?.setAttribute('title', label);
    if (this.plugDot) this.plugDot.dataset['status'] = ai.status;
  }
}

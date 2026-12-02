import type { ProjectType } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, h } from '../../core/dom';
import { icon } from '../../core/icons';
import { shallowEqual } from '../../core/Store';
import { shortFolder } from '../../format';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import './SettingsPanel.css';

type SectionId = 'project' | 'brand' | 'rules' | 'ai' | 'export' | 'import';

const TITLES: Record<SectionId, string> = {
  project: 'This project',
  brand: 'Brand kit',
  rules: 'Editing rules',
  ai: 'AI connection',
  export: 'Export defaults',
  import: 'Import & folders',
};

const GLOBAL: ReadonlyArray<{ id: SectionId; note: string }> = [
  { id: 'brand', note: '' },
  { id: 'rules', note: '' },
  { id: 'ai', note: 'MCP' },
  { id: 'export', note: '' },
  { id: 'import', note: '' },
];

const TYPES: ReadonlyArray<[ProjectType, string]> = [
  ['talking', 'Talking / vlog'],
  ['gaming', 'Gaming / streams'],
  ['tutorial', 'Tutorial / lecture'],
  ['event', 'Event'],
  ['other', 'Other'],
];
const RESOLUTIONS: ReadonlyArray<[number, number]> = [
  [1920, 1080],
  [2560, 1440],
  [3840, 2160],
  [1280, 720],
];
const RATES = [30, 60, 24];

/**
 * Settings (screen 10): this project's own settings, and the ones every project shares.
 * Opens as a dialog over the editor or the Start screen.
 */
export class SettingsPanel extends Component {
  private section: SectionId;
  private nav!: HTMLElement;
  private title!: HTMLElement;
  private sub!: HTMLElement;
  private content!: HTMLElement;

  constructor(private readonly ctx: AppContext) {
    super();
    this.section = ctx.store.get().session.screen === 'editor' ? 'project' : 'import';
  }

  protected render(): HTMLElement {
    this.nav = h('nav', { class: 'dc-settings__nav', attrs: { 'aria-label': 'Settings sections' } });
    this.title = h('div', { class: 'dc-settings__title' });
    this.sub = h('div', { class: 'dc-settings__sub' });
    this.content = h('div', { class: 'dc-settings__content' });
    const close = (): void => this.ctx.actions.closePanel();
    return h(
      'div',
      { class: 'dc-settings' },
      this.nav,
      h(
        'div',
        { class: 'dc-settings__main' },
        h(
          'div',
          { class: 'dc-settings__head' },
          h('div', {}, this.title, this.sub),
          h(
            'button',
            {
              class: 'dc-panel__close',
              attrs: { type: 'button', 'aria-label': 'Close settings' },
              on: { click: close },
            },
            icon('close', 16),
          ),
        ),
        this.content,
        h(
          'div',
          { class: 'dc-settings__footer' },
          h(
            'span',
            { class: 'dc-settings__footnote' },
            this.ctx.store.get().session.screen === 'editor'
              ? "You're still in your project. Close this to keep editing."
              : 'Defaults for every new project live here.',
          ),
          h(
            'button',
            { class: 'dc-settings__done', attrs: { type: 'button' }, on: { click: close } },
            'Done',
          ),
        ),
      ),
    );
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({
          project: s.project,
          settings: s.settings,
          session: s.session,
          available: s.media.available,
        }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private go(id: SectionId): void {
    this.section = id;
    this.draw(this.ctx.store.get());
  }

  private draw(state: Readonly<AppState>): void {
    // Don't rebuild while the user is typing in a field of this dialog.
    if (this.content.contains(document.activeElement) && document.activeElement instanceof HTMLInputElement) {
      return;
    }
    const inEditor = state.session.screen === 'editor';
    if (!inEditor && this.section === 'project') this.section = 'import';
    this.drawNav(inEditor);
    this.title.textContent = TITLES[this.section];
    this.sub.textContent = this.section === 'project' ? 'ONLY THIS VIDEO' : 'ALL PROJECTS';
    clear(this.content);
    if (this.section === 'project') this.content.append(...this.projectSection(state));
    else if (this.section === 'import') this.content.append(...this.importSection(state));
    else
      this.content.append(
        h('div', { class: 'dc-settings__later' }, 'This section arrives in a later update.'),
      );
  }

  private drawNav(inEditor: boolean): void {
    clear(this.nav);
    const item = (id: SectionId, note = ''): HTMLButtonElement =>
      h(
        'button',
        {
          class: 'dc-settings__nav-item',
          attrs: { type: 'button', 'aria-current': this.section === id ? 'page' : 'false' },
          on: { click: () => this.go(id) },
        },
        TITLES[id],
        note ? h('span', { class: 'dc-settings__nav-note' }, note) : null,
      );
    this.nav.append(
      h('span', { class: 'dc-settings__brand' }, h('span', { class: 'dc-settings__dot' }), 'Settings'),
      ...(inEditor ? [h('span', { class: 'dc-settings__group' }, 'THIS PROJECT'), item('project')] : []),
      h('span', { class: 'dc-settings__group' }, 'ALL PROJECTS'),
      ...GLOBAL.map((g) => item(g.id, g.note)),
    );
  }

  private projectSection(state: Readonly<AppState>): HTMLElement[] {
    const { project, session } = state;
    const field = (id: string, label: string, control: HTMLElement): HTMLElement =>
      h('div', { class: 'dc-settings__field' }, h('label', { attrs: { for: id } }, label), control);
    const select = (
      id: string,
      options: Array<[string, string]>,
      value: string,
      onChange: (v: string) => void,
    ): HTMLSelectElement => {
      const el = h('select', {
        class: 'dc-settings__input',
        attrs: { id },
        on: { change: () => onChange(el.value) },
      });
      for (const [v, label] of options)
        el.append(h('option', { attrs: { value: v, selected: v === value } }, label));
      return el;
    };
    const name = h('input', {
      class: 'dc-settings__input',
      attrs: { id: 'dc-set-name', type: 'text', value: project.name, maxlength: 120 },
      on: {
        change: () => this.ctx.actions.renameProject(name.value),
        keydown: (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') name.blur();
        },
      },
    });
    const res = `${project.settings.width}x${project.settings.height}`;
    const resOptions = RESOLUTIONS.map(([w, h]): [string, string] => [`${w}x${h}`, `${w} × ${h}`]);
    if (!resOptions.some(([v]) => v === res)) resOptions.unshift([res, res.replace('x', ' × ')]);
    return [
      h(
        'div',
        { class: 'dc-settings__grid' },
        field('dc-set-name', 'Project name', name),
        field(
          'dc-set-type',
          'What it is',
          select('dc-set-type', [...TYPES], project.type, (v) =>
            this.ctx.actions.setProjectType(v as ProjectType),
          ),
        ),
        field(
          'dc-set-res',
          'Resolution',
          select('dc-set-res', resOptions, res, (v) => {
            const [width, height] = v.split('x').map(Number);
            if (width && height) this.ctx.actions.setProjectSettings({ width, height });
          }),
        ),
        field(
          'dc-set-fps',
          'Frame rate',
          select(
            'dc-set-fps',
            RATES.map((r): [string, string] => [String(r), `${r} fps`]),
            String(project.settings.fps),
            (v) => this.ctx.actions.setProjectSettings({ fps: Number(v) }),
          ),
        ),
      ),
      h('div', { class: 'dc-settings__rows' }, this.watchRow(state, 'Auto-import new recordings')),
      h(
        'div',
        { class: 'dc-settings__saved', attrs: { title: session.folder ?? '' } },
        session.folder
          ? `SAVED IN · ${session.folder}`
          : 'NOT SAVED · this project only lives in this window',
      ),
    ];
  }

  private importSection(state: Readonly<AppState>): HTMLElement[] {
    const folder = state.settings?.projectsFolder ?? null;
    const available = state.media.available;
    return [
      h(
        'div',
        { class: 'dc-settings__rows' },
        h(
          'div',
          { class: 'dc-settings__row' },
          h(
            'span',
            { class: 'dc-settings__row-text' },
            'Projects folder',
            h(
              'span',
              { class: 'dc-settings__hint' },
              'Each new project gets its own folder in here. Projects you already made stay where they are.',
            ),
            h(
              'span',
              { class: 'dc-settings__path', attrs: { title: folder ?? '' } },
              folder ?? 'Works inside the DeskCut app',
            ),
          ),
          h(
            'span',
            { class: 'dc-settings__row-actions' },
            this.button('Change', () => void this.ctx.session.chooseProjectsFolder(), !available),
            this.button('Default', () => void this.ctx.session.resetProjectsFolder(), !available, true),
          ),
        ),
        this.watchRow(state, 'Watched folder'),
      ),
    ];
  }

  /** Auto-import switch with the folder name; same setting in "This project" and "Import & folders". */
  private watchRow(state: Readonly<AppState>, label: string): HTMLElement {
    const folder = state.settings?.watchFolder ?? null;
    const toggle = h('input', {
      attrs: { type: 'checkbox', role: 'switch', 'aria-label': label, disabled: !state.media.available },
      on: {
        change: () =>
          void (toggle.checked ? this.ctx.media.chooseWatchFolder() : this.ctx.media.stopWatching()).finally(
            () => (toggle.checked = this.ctx.media.watchFolder !== null),
          ),
      },
    });
    toggle.checked = folder !== null;
    return h(
      'label',
      { class: 'dc-settings__row' },
      h(
        'span',
        { class: 'dc-settings__row-text' },
        label,
        h(
          'span',
          { class: 'dc-settings__path', attrs: { title: folder ?? '' } },
          folder ? `${shortFolder(folder)} · new recordings are imported once they finish saving` : 'Off',
        ),
      ),
      folder
        ? this.button('Change', () => void this.ctx.media.chooseWatchFolder(), !state.media.available, true)
        : null,
      toggle,
    );
  }

  private button(label: string, onClick: () => void, disabled: boolean, quiet = false): HTMLButtonElement {
    return h(
      'button',
      {
        class: quiet ? 'dc-settings__btn dc-settings__btn--quiet' : 'dc-settings__btn',
        attrs: { type: 'button', disabled },
        on: {
          click: (e) => {
            e.preventDefault();
            onClick();
          },
        },
      },
      label,
    );
  }
}

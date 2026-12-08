import { DEFAULT_KIT, FONTS, type BrandKit, type FontName } from '@shared/style/brandKit';
import { DEFAULT_AI_PERMISSIONS, type AiPermissions, type ProjectType } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { CHAT_PROVIDERS, type ChatProvider } from '@shared/chat/chat';
import { icon } from '../../core/icons';
import { shallowEqual } from '../../core/Store';
import { shortFolder } from '../../format';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import {
  LOOKS,
  POSITIONS,
  chips,
  fontSelect,
  sizeSlider,
  swatch,
  switchRow,
  textSample,
} from './styleWidgets';
import { McpConnection } from './McpConnection';
import { EXTRA_SHORTCUTS, SHORTCUTS, SHORTCUT_GROUPS } from '../../services/Shortcuts';
import './SettingsPanel.css';

export type SectionId = 'project' | 'brand' | 'rules' | 'ai' | 'export' | 'import' | 'shortcuts';

export type ConnectionTab = 'mcp' | 'key';

const CONNECTION_TABS: ReadonlyArray<[ConnectionTab, string]> = [
  ['mcp', 'MCP'],
  ['key', 'API key'],
];

let nextSection: SectionId | null = null;
let nextTab: ConnectionTab | null = null;

/** Opens Settings on one section (e.g. Brand kit from the Style panel). */
export function openSettingsAt(ctx: AppContext, section: SectionId, tab?: ConnectionTab): void {
  nextSection = section;
  nextTab = tab ?? null;
  ctx.actions.openPanel('settings');
}

const KIT_REQUEST =
  'Help me set up my DeskCut brand kit. Ask me a few short questions about my videos (who they are for, the feel, colours, ' +
  'how I like edits), then send a draft with the propose_brand_kit tool.';

const TITLES: Record<SectionId, string> = {
  project: 'This project',
  brand: 'Brand kit',
  rules: 'Editing rules',
  ai: 'Connections',
  export: 'Export defaults',
  import: 'Import & folders',
  shortcuts: 'Keyboard shortcuts',
};

const GLOBAL: ReadonlyArray<{ id: SectionId; note: string }> = [
  { id: 'brand', note: '' },
  { id: 'rules', note: '' },
  { id: 'ai', note: '' },
  { id: 'export', note: '' },
  { id: 'import', note: '' },
  { id: 'shortcuts', note: '' },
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

const AI_SWITCHES: ReadonlyArray<{ key: keyof AiPermissions; label: string }> = [
  { key: 'readTimeline', label: 'Read the timeline and clip names' },
  { key: 'soundLevels', label: 'Listen to sound levels' },
  { key: 'frames', label: 'Look at still frames when it asks' },
  { key: 'speech', label: "Read what's said (written down on this PC)" },
  { key: 'boardFirst', label: 'Plan on the board first, then edit one step at a time' },
  { key: 'autoApply', label: 'Apply edits without asking me' },
];

/**
 * Settings (screen 10): this project's own settings, and the ones every project shares.
 * Opens as a dialog over the editor or the Start screen.
 */
export class SettingsPanel extends Component {
  private section: SectionId;
  private nav!: HTMLElement;
  private title!: HTMLElement;
  private content!: HTMLElement;

  constructor(private readonly ctx: AppContext) {
    super();
    this.section = nextSection ?? (ctx.store.get().session.screen === 'editor' ? 'project' : 'import');
    nextSection = null;
    this.tab = nextTab ?? 'mcp';
    nextTab = null;
  }

  private tab: ConnectionTab;
  /** The MCP tab keeps its own state, so it is made once and put back on every redraw. */
  private mcpHost: HTMLElement | null = null;
  private editing: 'title' | 'caption' | 'callout' | null = null;
  /** What's typed in the shortcuts search (kept across redraws). */
  private keySearch = '';
  /** P10 chat key form: what's typed (kept across redraws), and how saving went. */
  private keyDraft = '';
  private keyProvider: ChatProvider = CHAT_PROVIDERS[0]!.id;
  private keyNote: { text: string; bad: boolean } | null = null;
  private keyBusy = false;
  private keyReplace = false;

  protected render(): HTMLElement {
    this.nav = h('nav', { class: 'dc-settings__nav', attrs: { 'aria-label': 'Settings sections' } });
    this.title = h('div', { class: 'dc-settings__title' });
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
          this.title,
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
          ai: s.ai.status,
          chatKey: s.chat.key,
        }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private go(id: SectionId): void {
    this.section = id;
    this.draw(this.ctx.store.get());
    this.content.scrollTop = 0;
  }

  private draw(state: Readonly<AppState>): void {
    // Don't rebuild while the user is typing in a field of this dialog.
    const focused = document.activeElement;
    if (
      this.content.contains(focused) &&
      focused instanceof HTMLInputElement &&
      (focused.type === 'text' || focused.type === 'password')
    ) {
      return;
    }
    const inEditor = state.session.screen === 'editor';
    if (!inEditor && this.section === 'project') this.section = 'import';
    this.drawNav(inEditor);
    // Connections has its tabs where other sections have their title.
    this.title.replaceChildren(this.section === 'ai' ? this.connectionTabs() : TITLES[this.section]);
    clear(this.content);
    if (this.section === 'project') this.content.append(...this.projectSection(state));
    else if (this.section === 'import') this.content.append(...this.importSection(state));
    else if (this.section === 'brand') this.content.append(...this.brandSection(state));
    else if (this.section === 'rules') this.content.append(...this.rulesSection(state));
    else if (this.section === 'export') this.content.append(...this.exportSection(state));
    else if (this.section === 'ai') this.content.append(...this.aiSection(state));
    else if (this.section === 'shortcuts') this.content.append(...this.shortcutsSection());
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
      ...GLOBAL.map((g) =>
        item(g.id, g.id === 'rules' ? String(this.ctx.style.kit().rules.filter((r) => r.on).length) : g.note),
      ),
    );
  }

  /* Brand kit (global): how every video looks unless it changes something for itself. */

  private brandSection(state: Readonly<AppState>): HTMLElement[] {
    const ops = this.ctx.style;
    const kit = ops.kit(state);
    const update = (patch: Partial<BrandKit>): void => void ops.updateKit(patch);
    const label = (text: string): HTMLElement => h('span', { class: 'dc-settings__label' }, text);
    const card = (kind: 'title' | 'caption' | 'callout', name: string): HTMLElement =>
      h(
        'div',
        { class: cx('dc-settings__style-card', this.editing === kind && 'dc-settings__style-card--on') },
        h('div', { class: 'dc-settings__style-sample' }, textSample(kind, kit, 1.25)),
        h(
          'div',
          { class: 'dc-settings__style-foot' },
          h('span', {}, name),
          h(
            'button',
            {
              class: 'dc-settings__style-edit',
              attrs: { type: 'button', 'aria-expanded': this.editing === kind ? 'true' : 'false' },
              on: {
                click: () => {
                  this.editing = this.editing === kind ? null : kind;
                  this.draw(this.ctx.store.get());
                },
              },
            },
            this.editing === kind ? 'Done' : 'Edit',
          ),
        ),
      );
    const editor = (): HTMLElement | null => {
      if (this.editing === 'title')
        return h(
          'div',
          { class: 'dc-settings__style-editor' },
          sizeSlider('dc-kit-title-size', 'Title size', kit.titleSize, 0.03, 0.2, (v) =>
            update({ titleSize: v }),
          ),
          switchRow('Capitals', kit.titleUppercase, (on) => update({ titleUppercase: on })),
          switchRow('Line under (accent colour)', kit.titleUnderline, (on) => update({ titleUnderline: on })),
          chips('Title position', POSITIONS, kit.titlePosition, (p) => update({ titlePosition: p })),
        );
      if (this.editing === 'caption')
        return h(
          'div',
          { class: 'dc-settings__style-editor' },
          chips('Caption look', LOOKS, kit.captionLook, (v) => update({ captionLook: v })),
          sizeSlider('dc-kit-cap-size', 'Caption size', kit.captionSize, 0.03, 0.15, (v) =>
            update({ captionSize: v }),
          ),
          chips('Caption position', POSITIONS, kit.captionPosition, (p) => update({ captionPosition: p })),
          h('span', { class: 'dc-settings__hint' }, 'Words in *stars* get the highlight colour.'),
        );
      if (this.editing === 'callout')
        return h(
          'div',
          { class: 'dc-settings__style-editor' },
          h(
            'span',
            { class: 'dc-settings__hint' },
            'Callouts use the big text font on the highlight colour.',
          ),
        );
      return null;
    };
    const aiConnected = state.ai.status === 'connected';
    return [
      h(
        'div',
        { class: 'dc-settings__kit-top' },
        h(
          'div',
          { class: 'dc-settings__kit-block' },
          label('LOGO'),
          h(
            'div',
            { class: 'dc-settings__kit-logo-row' },
            h('span', { class: 'dc-settings__kit-logo' }, '[logo]'),
            h('span', { class: 'dc-settings__hint' }, 'Arrives in a later update'),
          ),
        ),
        h(
          'div',
          { class: 'dc-settings__kit-block' },
          label('COLORS'),
          h(
            'div',
            { class: 'dc-settings__kit-swatches' },
            swatch('Accent', kit.accent, (c) => update({ accent: c }), true),
            swatch('Highlight', kit.highlight, (c) => update({ highlight: c }), true),
            swatch('Text', kit.textColor, (c) => update({ textColor: c }), true),
          ),
        ),
        h(
          'div',
          { class: 'dc-settings__kit-block dc-settings__kit-block--grow' },
          label('FONTS'),
          h(
            'div',
            { class: 'dc-settings__kit-fonts' },
            h(
              'label',
              { class: 'dc-settings__kit-font' },
              'Big text',
              fontSelect(
                'Big text font',
                kit.headingFont,
                FONTS,
                (f) => update({ headingFont: f as FontName }),
                true,
              ),
            ),
            h(
              'label',
              { class: 'dc-settings__kit-font' },
              'Small text',
              fontSelect('Small text font', kit.bodyFont, FONTS, (f) => update({ bodyFont: f as FontName })),
            ),
          ),
        ),
      ),
      h(
        'div',
        { class: 'dc-settings__kit-section' },
        label('TEXT STYLES'),
        h(
          'div',
          { class: 'dc-settings__style-grid' },
          card('title', 'Title'),
          card('caption', 'Captions'),
          card('callout', 'Callout'),
        ),
        editor(),
      ),
      h(
        'div',
        { class: 'dc-settings__kit-section dc-settings__kit-section--row' },
        h(
          'div',
          { class: 'dc-settings__kit-block' },
          label('INTRO / OUTRO'),
          h('span', { class: 'dc-settings__hint' }, 'Logo sting and end card arrive in a later update.'),
        ),
        h(
          'div',
          { class: 'dc-settings__kit-block dc-settings__kit-block--grow' },
          label('HOW VIDEOS USE THIS'),
          h(
            'span',
            { class: 'dc-settings__kit-how' },
            'New videos follow this kit. A video can change its own look without touching the kit; exported files never change.',
          ),
        ),
      ),
      h(
        'div',
        { class: 'dc-settings__rows' },
        h(
          'div',
          { class: 'dc-settings__row' },
          h(
            'span',
            { class: 'dc-settings__row-text' },
            'Let your AI draft this kit',
            h(
              'span',
              { class: 'dc-settings__hint' },
              aiConnected
                ? 'Paste it into your AI app. It asks a few questions, then shows a draft here.'
                : 'Connect your AI first (Settings → Connections). It asks a few questions, then shows a draft here.',
            ),
          ),
          h(
            'span',
            { class: 'dc-settings__row-actions' },
            this.button(
              'Copy request',
              () => {
                void navigator.clipboard
                  ?.writeText(KIT_REQUEST)
                  .then(() => this.ctx.actions.notify('Copied. Paste it into your AI app.'))
                  .catch(() => this.ctx.actions.notify(KIT_REQUEST));
              },
              false,
            ),
            this.button(
              'Back to default',
              () => void ops.saveKit({ ...DEFAULT_KIT, rules: kit.rules }),
              false,
              true,
            ),
          ),
        ),
      ),
    ];
  }

  /* Editing rules: plain sentences the AI follows on every edit. */

  private rulesSection(state: Readonly<AppState>): HTMLElement[] {
    const ops = this.ctx.style;
    const kit = ops.kit(state);
    const setRules = (rules: BrandKit['rules']): void => void ops.updateKit({ rules });
    const input = h('input', {
      class: 'dc-settings__input dc-settings__rule-input',
      attrs: {
        type: 'text',
        maxlength: 160,
        placeholder: 'e.g. Keep 5 s before every highlight',
        'aria-label': 'New rule',
      },
      on: {
        keydown: (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') add();
        },
      },
    });
    const add = (): void => {
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      input.blur();
      setRules([...kit.rules, { text, on: true }]);
    };
    return [
      h(
        'div',
        { class: 'dc-settings__rows' },
        h(
          'p',
          { class: 'dc-settings__rules-note' },
          'Your AI follows the rules that are on, every edit. Write them as you’d tell an editor.',
        ),
        ...kit.rules.map((rule, i) => {
          const toggle = h('input', {
            attrs: { type: 'checkbox', role: 'switch', 'aria-label': `Rule on: ${rule.text}` },
            on: {
              change: () => setRules(kit.rules.map((r, j) => (j === i ? { ...r, on: toggle.checked } : r))),
            },
          });
          toggle.checked = rule.on;
          return h(
            'div',
            { class: cx('dc-settings__row', !rule.on && 'dc-settings__row--off') },
            h('span', { class: 'dc-settings__row-text' }, rule.text),
            h(
              'button',
              {
                class: 'dc-settings__icon-btn',
                attrs: { type: 'button', 'aria-label': `Delete rule: ${rule.text}`, title: 'Delete' },
                on: { click: () => setRules(kit.rules.filter((_, j) => j !== i)) },
              },
              icon('trash', 14),
            ),
            toggle,
          );
        }),
        h(
          'div',
          { class: 'dc-settings__row' },
          input,
          h(
            'span',
            { class: 'dc-settings__row-actions' },
            this.button('Add rule', add, kit.rules.length >= 20),
          ),
        ),
      ),
    ];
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
      this.aiPermissions(state),
      h(
        'div',
        { class: 'dc-settings__saved', attrs: { title: session.folder ?? '' } },
        session.folder
          ? `SAVED IN · ${session.folder}`
          : 'NOT SAVED · this project only lives in this window',
      ),
    ];
  }

  /** What the connected AI may do in this project. */
  private aiPermissions(state: Readonly<AppState>): HTMLElement {
    const perms = { ...DEFAULT_AI_PERMISSIONS, ...state.project.ai };
    return h(
      'div',
      { class: 'dc-settings__rows' },
      h('span', { class: 'dc-settings__label' }, 'WHAT YOUR AI CAN DO'),
      ...AI_SWITCHES.map((s) => {
        const input = h('input', {
          attrs: { type: 'checkbox', role: 'switch', 'aria-label': s.label },
          on: { change: () => this.ctx.actions.setAiPermissions({ [s.key]: input.checked }) },
        });
        input.checked = perms[s.key] !== false && perms[s.key] !== undefined;
        return h(
          'label',
          { class: 'dc-settings__row' },
          h('span', { class: 'dc-settings__row-text' }, s.label),
          input,
        );
      }),
    );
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
              'Each new project gets a folder here. Existing projects stay where they are.',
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

  /* Keyboard shortcuts: read from the one list the app runs, so they can't disagree. */

  private shortcutsSection(): HTMLElement[] {
    const list = h('div', { class: 'dc-settings__keys' });
    const fill = (): void => {
      const q = this.keySearch.trim().toLowerCase();
      const hit = (keys: string, description: string): boolean =>
        !q || keys.toLowerCase().includes(q) || description.toLowerCase().includes(q);
      const groups: Array<[string, Array<{ keys: string; description: string }>]> = [
        ...SHORTCUT_GROUPS.map(([id, title]): [string, Array<{ keys: string; description: string }>] => [
          title,
          SHORTCUTS.filter((s) => s.group === id),
        ]),
        ['MOUSE & MORE', [...EXTRA_SHORTCUTS]],
      ];
      const blocks = groups
        .map(([title, rows]) => [title, rows.filter((r) => hit(r.keys, r.description))] as const)
        .filter(([, rows]) => rows.length > 0)
        .map(([title, rows]) =>
          h(
            'section',
            { class: 'dc-settings__key-group' },
            h('span', { class: 'dc-settings__label' }, title),
            ...rows.map((r) =>
              h(
                'div',
                { class: 'dc-settings__key-row' },
                h('span', { class: 'dc-settings__key-what' }, r.description),
                keyCaps(r.keys),
              ),
            ),
          ),
        );
      list.replaceChildren(
        ...(blocks.length ? blocks : [h('p', { class: 'dc-settings__hint' }, `No shortcut matches “${q}”.`)]),
      );
    };
    const search = h('input', {
      class: 'dc-settings__input dc-settings__key-search',
      attrs: {
        type: 'search',
        placeholder: 'Search shortcuts',
        'aria-label': 'Search shortcuts',
        value: this.keySearch,
      },
      on: {
        input: () => {
          this.keySearch = search.value;
          fill();
        },
        keydown: (e) => e.stopPropagation(),
      },
    });
    fill();
    return [
      h(
        'div',
        { class: 'dc-settings__rows dc-settings__keys-wrap' },
        search,
        list,
        h('p', { class: 'dc-settings__rules-note' }, 'Keys don’t work while you’re typing in a field.'),
      ),
    ];
  }

  /* Export defaults: what the Export panel starts with. */

  private exportSection(state: Readonly<AppState>): HTMLElement[] {
    const defaults = state.settings?.exportDefaults ?? { quality: '1080p' as const, hardware: true };
    const save = (patch: Partial<typeof defaults>): void => {
      const next = { ...defaults, ...patch };
      const api = this.ctx.api;
      if (api?.settings.setExportDefaults)
        void api.settings.setExportDefaults(next).then((s) => this.ctx.actions.setSettings(s));
      else if (state.settings) this.ctx.actions.setSettings({ ...state.settings, exportDefaults: next });
    };
    const hw = h('input', {
      attrs: { type: 'checkbox', role: 'switch', 'aria-label': 'Faster export (Intel Quick Sync)' },
      on: { change: () => save({ hardware: hw.checked }) },
    });
    hw.checked = defaults.hardware;
    return [
      h(
        'div',
        { class: 'dc-settings__rows' },
        h('span', { class: 'dc-settings__label' }, 'QUALITY'),
        chips(
          'Export quality',
          [
            ['720p', '720p'],
            ['1080p', '1080p'],
            ['original', 'Original'],
          ],
          defaults.quality,
          (quality) => save({ quality }),
        ),
        h(
          'label',
          { class: 'dc-settings__row' },
          h(
            'span',
            { class: 'dc-settings__row-text' },
            'Faster export (Intel Quick Sync)',
            h(
              'span',
              { class: 'dc-settings__hint' },
              'Used when this PC has it; otherwise export is a bit slower.',
            ),
          ),
          hw,
        ),
        h(
          'p',
          { class: 'dc-settings__rules-note' },
          'MP4 (H.264, AAC), saved in the project folder unless you pick another place.',
        ),
      ),
    ];
  }

  /* Connections: an AI app over MCP, or your own API key for the in-app chat. */

  private connectionTabs(): HTMLElement {
    return h(
      'div',
      { class: 'dc-settings__tabs', attrs: { role: 'tablist', 'aria-label': 'Connections' } },
      ...CONNECTION_TABS.map(([id, label]) =>
        h(
          'button',
          {
            class: 'dc-settings__tab',
            attrs: { type: 'button', role: 'tab', 'aria-selected': String(this.tab === id) },
            on: {
              click: () => {
                this.tab = id;
                this.draw(this.ctx.store.get());
                this.content.scrollTop = 0;
              },
            },
          },
          label,
        ),
      ),
    );
  }

  private aiSection(state: Readonly<AppState>): HTMLElement[] {
    if (this.tab === 'key') {
      return [h('div', { class: 'dc-settings__rows' }, this.chatKeyRow(state))];
    }
    if (!this.mcpHost) {
      this.mcpHost = h('div', {});
      this.child(new McpConnection(this.ctx), this.mcpHost);
    }
    return [this.mcpHost];
  }

  /** P10: the creator's own API key for the chat in the AI panel. */
  private chatKeyRow(state: Readonly<AppState>): HTMLElement {
    const info = state.chat.key;
    if (info === null && !this.ctx.chat.available) {
      return h(
        'div',
        { class: 'dc-settings__row' },
        h('span', { class: 'dc-settings__hint' }, 'The chat works in the DeskCut app only.'),
      );
    }
    if (info === null) void this.ctx.chat.loadKey();
    const provider =
      CHAT_PROVIDERS.find((p) => p.id === (info?.provider ?? this.keyProvider)) ?? CHAT_PROVIDERS[0]!;
    const hint = h(
      'span',
      { class: 'dc-settings__hint' },
      'Talk to your AI in the AI panel with your own API key. The key stays encrypted on this PC, never in a project; you pay the provider directly.',
    );
    const note = this.keyNote
      ? h(
          'span',
          {
            class: this.keyNote.bad
              ? 'dc-settings__key-note dc-settings__key-note--bad'
              : 'dc-settings__key-note',
            attrs: { role: 'status' },
          },
          this.keyNote.text,
        )
      : null;

    if (info?.saved && !this.keyReplace) {
      return h(
        'div',
        { class: 'dc-settings__row' },
        h(
          'span',
          { class: 'dc-settings__row-text' },
          `In-app chat · ${provider.name} key ending ${info.ending ?? '····'}`,
          hint,
          note,
        ),
        h(
          'span',
          { class: 'dc-settings__row-actions' },
          this.button(
            'Replace',
            () => {
              this.keyReplace = true;
              this.keyNote = null;
              this.draw(this.ctx.store.get());
            },
            false,
          ),
          this.button(
            'Remove',
            () => {
              this.keyNote = { text: 'Key removed from this PC.', bad: false };
              void this.ctx.chat.clearKey();
            },
            false,
            true,
          ),
        ),
      );
    }

    const input = h('input', {
      class: 'dc-settings__input dc-settings__key-input',
      attrs: {
        type: 'password',
        placeholder: provider.keyHint,
        'aria-label': `${provider.name} API key`,
        autocomplete: 'off',
        spellcheck: 'false',
        value: this.keyDraft,
      },
      on: {
        input: () => (this.keyDraft = input.value),
        keydown: (e) => {
          if (e.key === 'Enter') save();
        },
      },
    });
    const save = (): void => {
      if (this.keyBusy || !this.keyDraft.trim()) return;
      this.keyBusy = true;
      this.keyNote = { text: 'Checking the key…', bad: false };
      this.draw(this.ctx.store.get());
      void this.ctx.chat.saveKey(this.keyProvider, this.keyDraft).then((problem) => {
        this.keyBusy = false;
        if (problem) this.keyNote = { text: problem, bad: true };
        else {
          this.keyDraft = '';
          this.keyReplace = false;
          this.keyNote = { text: 'Saved. Open the AI panel to chat.', bad: false };
        }
        this.draw(this.ctx.store.get());
      });
    };
    const select = h(
      'select',
      {
        class: 'dc-settings__input dc-settings__key-provider',
        attrs: { 'aria-label': 'Provider' },
        on: {
          change: () => {
            const next = CHAT_PROVIDERS.find((p) => p.id === select.value);
            if (next) this.keyProvider = next.id;
          },
        },
      },
      ...CHAT_PROVIDERS.map((p) =>
        h('option', { attrs: { value: p.id, selected: p.id === this.keyProvider } }, p.name),
      ),
    );
    const canSave = info?.canSave !== false;
    return h(
      'div',
      { class: 'dc-settings__row dc-settings__row--key' },
      h(
        'span',
        { class: 'dc-settings__row-text' },
        'In-app chat · your API key',
        hint,
        h(
          'span',
          { class: 'dc-settings__key-form' },
          select,
          input,
          this.button(this.keyBusy ? 'Checking…' : 'Save key', save, this.keyBusy || !canSave),
          info?.saved
            ? this.button(
                'Cancel',
                () => {
                  this.keyReplace = false;
                  this.keyDraft = '';
                  this.keyNote = null;
                  this.draw(this.ctx.store.get());
                },
                false,
                true,
              )
            : null,
        ),
        canSave
          ? h(
              'a',
              {
                class: 'dc-settings__key-link',
                attrs: { href: provider.keyPage, target: '_blank', rel: 'noreferrer' },
              },
              `Get a key from ${provider.name}`,
            )
          : h(
              'span',
              { class: 'dc-settings__key-note dc-settings__key-note--bad' },
              "This PC can't keep a key encrypted, so DeskCut won't save one.",
            ),
        note,
      ),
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

/** "Ctrl+Shift+Z / Ctrl+Y" as key caps: "+" joins keys, "/" separates choices. */
function keyCaps(keys: string): HTMLElement {
  const parts: HTMLElement[] = [];
  keys.split(' / ').forEach((combo, i) => {
    if (i > 0) parts.push(h('span', { class: 'dc-settings__kbd-sep' }, '/'));
    combo.split('+').forEach((key, j) => {
      if (j > 0) parts.push(h('span', { class: 'dc-settings__kbd-sep' }, '+'));
      parts.push(h('kbd', { class: 'dc-settings__kbd' }, key));
    });
  });
  return h('span', { class: 'dc-settings__kbds', attrs: { 'aria-label': keys } }, ...parts);
}

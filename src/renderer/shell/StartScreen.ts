import type { RecentProject } from '@shared/ipc';
import { formatTime } from '@shared/project/resolution';
import type { ProjectType } from '@shared/types/project';
import { Component } from '../core/Component';
import { clear, h } from '../core/dom';
import { icon } from '../core/icons';
import { shallowEqual } from '../core/Store';
import { relativeDay, shortFolder } from '../format';
import type { AppContext } from '../state/AppContext';
import { openSettingsAt } from '../panels/bodies/SettingsPanel';
import './StartScreen.css';
import { WorkflowStrip } from './WorkflowStrip';

/** "What are you making?" choices. The type only sets what the AI looks for first; every tool stays available. */
const KINDS: ReadonlyArray<{ type: ProjectType; label: string; hint: string }> = [
  {
    type: 'talking',
    label: 'Talking / vlog',
    hint: 'Your AI looks for pauses, filler words and retakes first. Every tool stays available.',
  },
  {
    type: 'gaming',
    label: 'Gaming / streams',
    hint: 'Your AI looks for big moments, reactions and slow stretches first. Every tool stays available.',
  },
  {
    type: 'tutorial',
    label: 'Tutorial / lecture',
    hint: 'Your AI looks for topics, breaks and long pauses first. Every tool stays available.',
  },
  {
    type: 'event',
    label: 'Event',
    hint: 'Your AI looks for key moments, speeches and music first. Every tool stays available.',
  },
  {
    type: 'other',
    label: 'Other',
    hint: 'No preset. Your AI starts from scratch. Every tool stays available.',
  },
];

const TYPE_COLOR: Record<ProjectType, string> = {
  talking: '#2E3A5C',
  gaming: '#22404F',
  tutorial: '#1C2F33',
  event: '#4A3B26',
  other: '#352E4A',
};

/**
 * The first screen (screen 1): start a project (name, what it is, files, auto-import)
 * or reopen a recent one. Settings are reachable here too.
 */
export class StartScreen extends Component {
  private nameInput!: HTMLInputElement;
  private kind: ProjectType = 'talking';
  private kindRow!: HTMLElement;
  private hint!: HTMLElement;
  private dropText!: HTMLElement;
  private dropList!: HTMLElement;
  private watchText!: HTMLElement;
  private watchSwitch!: HTMLInputElement;
  private recentList!: HTMLElement;
  private busy = false;
  /** The Recent project being renamed or asked about deleting (its folder). */
  private renaming: string | null = null;
  private deleting: string | null = null;
  /** How to get the best cut (advice, below the cards). */
  private readonly flowSlot = h('div');

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.nameInput = h('input', {
      class: 'dc-start__name',
      attrs: {
        id: 'dc-start-name',
        type: 'text',
        maxlength: 120,
        placeholder: 'Untitled project',
        autocomplete: 'off',
      },
      on: { keydown: (e) => e.key === 'Enter' && void this.create(false) },
    });
    this.kindRow = h('div', { class: 'dc-start__kinds' });
    this.hint = h('span', { class: 'dc-start__hint' });
    this.dropText = h('span', { class: 'dc-start__drop-title' });
    this.dropList = h('span', { class: 'dc-start__drop-list' });
    this.watchText = h('span', { class: 'dc-start__watch-path' });
    this.watchSwitch = h('input', {
      attrs: { type: 'checkbox', role: 'switch', 'aria-label': 'Auto-import new recordings from a folder' },
      on: { change: () => void this.toggleWatch() },
    });
    this.recentList = h('div', { class: 'dc-start__recent-list' });

    const section = (...children: Array<Node | null>): HTMLElement =>
      h('div', { class: 'dc-start__section' }, ...children);
    const label = (text: string, forId?: string): HTMLElement =>
      h(forId ? 'label' : 'span', { class: 'dc-start__label', attrs: forId ? { for: forId } : {} }, text);

    return h(
      'div',
      { class: 'dc-start', attrs: { role: 'region', 'aria-label': 'Start' } },
      h(
        'header',
        { class: 'dc-start__header' },
        h('div', { class: 'dc-start__logo' }, icon('logo', 16, 2.4)),
        h('span', { class: 'dc-start__brand' }, 'DeskCut'),
      ),
      h(
        'div',
        { class: 'dc-start__main' },
        h(
          'div',
          { class: 'dc-start__card dc-start__new' },
          h('div', { class: 'dc-start__eyebrow' }, h('span', { class: 'dc-start__dot' }), 'New project'),
          h(
            'div',
            { class: 'dc-start__title-row' },
            h('h1', { class: 'dc-start__title' }, 'Start a project'),
          ),
          section(label('NAME', 'dc-start-name'), this.nameInput),
          section(label('WHAT ARE YOU MAKING?'), this.kindRow, this.hint),
          h(
            'div',
            { class: 'dc-start__section' },
            h(
              'div',
              { class: 'dc-start__drop' },
              icon('upload', 24, 1.8),
              this.dropText,
              this.dropList,
              h(
                'button',
                {
                  class: 'dc-start__browse',
                  attrs: { type: 'button' },
                  on: { click: () => void this.browse() },
                },
                'Browse files',
              ),
            ),
            h(
              'label',
              { class: 'dc-start__watch' },
              h(
                'span',
                { class: 'dc-start__watch-text' },
                h('span', {}, 'Auto-import new recordings from a folder'),
                this.watchText,
              ),
              this.watchSwitch,
            ),
          ),
          h(
            'div',
            { class: 'dc-start__actions' },
            h(
              'button',
              {
                class: 'dc-start__create',
                attrs: { type: 'button' },
                on: { click: () => void this.create(true) },
              },
              icon('sparkle', 16),
              'Create & connect AI',
            ),
            h(
              'button',
              {
                class: 'dc-start__create-plain',
                attrs: { type: 'button' },
                on: { click: () => void this.create(false) },
              },
              'Create without AI',
            ),
          ),
        ),
        h(
          'aside',
          { class: 'dc-start__card dc-start__recent', attrs: { 'aria-label': 'Recent projects' } },
          h('span', { class: 'dc-start__label dc-start__recent-label' }, 'RECENT'),
          this.recentList,
        ),
      ),
      this.flowSlot,
      // Same spot as the settings button in the editor's left bar.
      h(
        'button',
        {
          class: 'dc-start__gear',
          attrs: { type: 'button', 'aria-label': 'Settings and brand kit', title: 'Settings and brand kit' },
          on: { click: () => this.ctx.actions.togglePanel('settings') },
        },
        icon('settings', 18),
      ),
    );
  }

  protected override onMount(): void {
    this.child(new WorkflowStrip(), this.flowSlot);
    this.drawKinds();
    this.own(
      this.ctx.store.select(
        (s) => s.session.screen,
        (screen) => {
          this.el.hidden = screen !== 'start';
          if (screen === 'start') {
            this.nameInput.value = '';
            this.nameInput.focus();
          }
        },
      ),
    );
    this.own(
      this.ctx.store.select(
        (s) => s.session.pending,
        (pending) => this.drawPending(pending),
      ),
    );
    this.own(
      this.ctx.store.select(
        (s) => ({ folder: s.settings?.watchFolder ?? null, available: s.media.available }),
        ({ folder, available }) => {
          this.watchSwitch.checked = folder !== null;
          this.watchSwitch.disabled = !available;
          clear(this.watchText);
          if (folder) {
            this.watchText.append(
              shortFolder(folder),
              ' · ',
              h(
                'button',
                {
                  class: 'dc-start__link',
                  attrs: { type: 'button', title: folder },
                  on: {
                    click: (e) => {
                      e.preventDefault();
                      void this.ctx.media.chooseWatchFolder();
                    },
                  },
                },
                'change',
              ),
            );
          } else {
            this.watchText.append(
              available ? 'Off · camera card, OBS, phone sync…' : 'Works inside the DeskCut app',
            );
          }
        },
        shallowEqual,
      ),
    );
    this.own(
      this.ctx.store.select(
        (s) => ({ recent: s.session.recent, canOpen: s.media.available }),
        ({ recent, canOpen }) => this.drawRecent(recent, canOpen),
        shallowEqual,
      ),
    );
  }

  private drawKinds(): void {
    clear(this.kindRow);
    for (const k of KINDS) {
      this.kindRow.append(
        h(
          'button',
          {
            class: 'dc-start__kind',
            attrs: { type: 'button', 'aria-pressed': String(k.type === this.kind) },
            on: {
              click: () => {
                this.kind = k.type;
                this.drawKinds();
              },
            },
          },
          k.label,
        ),
      );
    }
    this.hint.textContent = KINDS.find((k) => k.type === this.kind)?.hint ?? '';
  }

  private drawPending(pending: readonly string[]): void {
    const n = pending.length;
    this.dropText.textContent =
      n === 0 ? 'Drop videos, images and music' : `${n} file${n === 1 ? '' : 's'} ready to import`;
    const names = pending.map((p) => p.split(/[\\/]/).pop() ?? p);
    this.dropList.textContent =
      n === 0 ? '' : names.slice(0, 3).join(', ') + (n > 3 ? ` +${n - 3} more` : '');
  }

  private drawRecent(recent: readonly RecentProject[], canOpen: boolean): void {
    clear(this.recentList);
    if (recent.length === 0) {
      this.recentList.append(h('p', { class: 'dc-start__empty' }, 'Your projects show up here.'));
    }
    for (const r of recent) this.recentList.append(this.recentItem(r));
    if (canOpen) {
      this.recentList.append(
        h(
          'button',
          { class: 'dc-start__open', attrs: { type: 'button' }, on: { click: () => void this.open() } },
          'Open another project…',
        ),
      );
    }
  }

  /** One Recent project: open it, rename it (✎) or delete it (🗑), each in place. */
  private recentItem(r: RecentProject): HTMLElement {
    const swatch = h('span', {
      class: 'dc-start__swatch',
      style: { background: TYPE_COLOR[r.type] ?? TYPE_COLOR.other },
    });
    const redraw = (): void => {
      const s = this.ctx.store.get();
      this.drawRecent(s.session.recent, s.media.available);
    };

    if (this.renaming === r.folder) {
      const input = h('input', {
        class: 'dc-start__recent-input',
        attrs: { type: 'text', maxlength: 120, value: r.name, 'aria-label': `New name for ${r.name}` },
      });
      let done = false;
      const finish = async (save: boolean): Promise<void> => {
        if (done) return;
        done = true;
        const name = input.value.trim();
        this.renaming = null;
        redraw();
        if (save && name && name !== r.name) await this.ctx.session.renameRecent(r.folder, name);
      };
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') void finish(true);
        if (e.key === 'Escape') void finish(false);
      });
      input.addEventListener('blur', () => void finish(true));
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
      return h('div', { class: 'dc-start__recent-item dc-start__recent-item--edit' }, swatch, input);
    }

    if (this.deleting === r.folder) {
      const choice = (label: string, trash: boolean | null, cls = ''): HTMLButtonElement =>
        h(
          'button',
          {
            class: `dc-start__recent-choice ${cls}`.trim(),
            attrs: { type: 'button' },
            on: {
              click: async () => {
                this.deleting = null;
                redraw();
                if (trash !== null) await this.ctx.session.removeRecent(r.folder, trash);
              },
            },
          },
          label,
        );
      return h(
        'div',
        {
          class: 'dc-start__recent-item dc-start__recent-confirm',
          attrs: { role: 'group', 'aria-label': `Delete ${r.name}` },
        },
        h('span', { class: 'dc-start__recent-ask' }, `Delete “${r.name}”?`),
        h(
          'span',
          { class: 'dc-start__recent-note' },
          'The Recycle Bin option moves the project folder there, with anything saved inside it (like exports). Your original videos are not touched.',
        ),
        h(
          'div',
          { class: 'dc-start__recent-choices' },
          choice('Cancel', null, 'dc-start__recent-choice--quiet'),
          choice('Only from this list', false),
          choice('Move to Recycle Bin', true, 'dc-start__recent-choice--danger'),
        ),
      );
    }

    const tool = (name: 'pencil' | 'trash', label: string, onClick: () => void): HTMLButtonElement =>
      h(
        'button',
        {
          class: 'dc-start__recent-tool',
          attrs: { type: 'button', 'aria-label': `${label} ${r.name}`, title: label },
          on: {
            click: (e) => {
              e.stopPropagation();
              onClick();
            },
          },
        },
        icon(name, 15),
      );
    return h(
      'div',
      { class: 'dc-start__recent-row' },
      h(
        'button',
        {
          class: 'dc-start__recent-item',
          attrs: { type: 'button', title: r.folder },
          on: { click: () => void this.open(r.folder) },
        },
        swatch,
        h(
          'span',
          { class: 'dc-start__recent-text' },
          h('span', { class: 'dc-start__recent-name' }, r.name),
          h(
            'span',
            { class: 'dc-start__recent-meta' },
            `${formatTime(r.durationSec)} · ${relativeDay(r.updatedAt)}`,
          ),
        ),
      ),
      h(
        'span',
        { class: 'dc-start__recent-tools' },
        tool('pencil', 'Rename', () => {
          this.renaming = r.folder;
          this.deleting = null;
          redraw();
        }),
        tool('trash', 'Delete', () => {
          this.deleting = r.folder;
          this.renaming = null;
          redraw();
        }),
      ),
    );
  }

  private async browse(): Promise<void> {
    const paths = await this.ctx.media.pickFiles();
    if (paths.length > 0) this.ctx.actions.addPending(paths);
  }

  private async toggleWatch(): Promise<void> {
    if (this.watchSwitch.checked) await this.ctx.media.chooseWatchFolder();
    else await this.ctx.media.stopWatching();
    // Cancelled picker: put the switch back.
    this.watchSwitch.checked = this.ctx.media.watchFolder !== null;
  }

  private async create(connectAi: boolean): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const ok = await this.ctx.session.create(this.nameInput.value, this.kind);
      if (ok && connectAi) openSettingsAt(this.ctx, 'ai', 'mcp');
    } finally {
      this.busy = false;
    }
  }

  private async open(folder?: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.ctx.session.open(folder);
    } finally {
      this.busy = false;
    }
  }
}

import type { AiConnectionInfo } from '@shared/ipc';
import { DEFAULT_AI_PERMISSIONS, type AiPermissions } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import './ConnectPanel.css';

const SWITCHES: ReadonlyArray<{ key: keyof AiPermissions; label: string; later?: string }> = [
  { key: 'readTimeline', label: 'Read the timeline and clip names' },
  { key: 'soundLevels', label: 'Listen to sound levels' },
  { key: 'frames', label: 'Look at still frames when it asks' },
  { key: 'speech', label: "Read what's said (written down on this PC)" },
  { key: 'autoApply', label: 'Apply edits without asking me' },
];

/**
 * Connect your AI (screen 2): add DeskCut to an AI app, the key, what the AI may do in this
 * project, and whether it's connected.
 */
export class ConnectPanel extends Component {
  private body!: HTMLElement;
  private info: AiConnectionInfo | null = null;
  private message: string | null = null;
  private menuOpen = false;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-connect' });
    return this.body;
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({ ai: s.ai, perms: s.project.ai, screen: s.session.screen }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
    void this.ctx.ai.connection().then((info) => {
      this.info = info;
      this.draw(this.ctx.store.get());
    });
  }

  private draw(state: Readonly<AppState>): void {
    clear(this.body);
    this.body.append(
      h(
        'div',
        { class: 'dc-connect__intro' },
        h('div', { class: 'dc-connect__title' }, 'Let your AI see this project'),
        h(
          'p',
          { class: 'dc-connect__text' },
          'Your AI app plugs into DeskCut through MCP, a standard connector. It can read the timeline, sound levels and still frames of the project you have open. Nothing changes in your project without you.',
        ),
      ),
    );
    if (!this.ctx.ai.available) {
      this.body.append(
        h(
          'div',
          { class: 'dc-connect__section dc-connect__hint' },
          'Connecting an AI works inside the DeskCut app.',
        ),
      );
      return;
    }
    this.body.append(this.addSection(), this.keySection(), this.permissions(state), this.statusRow(state));
  }

  private addSection(): HTMLElement {
    const info = this.info;
    const menu = this.menuOpen
      ? h(
          'div',
          { class: 'dc-connect__menu', attrs: { role: 'menu' } },
          ...(info?.apps ?? []).map((app) =>
            h(
              'button',
              {
                class: 'dc-connect__menu-item',
                attrs: { type: 'button', role: 'menuitem', disabled: !app.found },
                on: { click: () => void this.add(app.id, app.name) },
              },
              app.name,
              h(
                'span',
                { class: 'dc-connect__menu-note' },
                app.added ? 'added' : app.found ? '' : 'not found on this PC',
              ),
            ),
          ),
        )
      : null;
    return h(
      'div',
      { class: 'dc-connect__section' },
      h('span', { class: 'dc-connect__label' }, '1 · ADD DESKCUT TO YOUR AI APP'),
      h(
        'div',
        { class: 'dc-connect__row' },
        h(
          'div',
          { class: 'dc-connect__menu-wrap' },
          h(
            'button',
            {
              class: 'dc-connect__primary',
              attrs: { type: 'button', 'aria-expanded': String(this.menuOpen), disabled: !info },
              on: {
                click: () => {
                  this.menuOpen = !this.menuOpen;
                  this.draw(this.ctx.store.get());
                },
              },
            },
            'Add to an AI app ▾',
          ),
          menu,
        ),
        h(
          'button',
          {
            class: 'dc-connect__secondary',
            attrs: { type: 'button', disabled: !info },
            on: {
              click: () =>
                void this.copy(info?.setup ?? '', 'Setup copied. Paste it into your AI app’s MCP settings.'),
            },
          },
          'Copy setup for other apps',
        ),
      ),
      h('pre', { class: 'dc-connect__code' }, info?.setup ?? '…'),
      this.message ? h('span', { class: 'dc-connect__message' }, this.message) : null,
    );
  }

  private keySection(): HTMLElement {
    const key = this.info?.key ?? '…';
    return h(
      'div',
      { class: 'dc-connect__section' },
      h('span', { class: 'dc-connect__label' }, '2 · KEY'),
      h(
        'div',
        { class: 'dc-connect__row' },
        h('span', { class: 'dc-connect__key' }, key),
        h(
          'button',
          {
            class: 'dc-connect__secondary',
            attrs: { type: 'button' },
            on: { click: () => void this.copy(key, 'Key copied.') },
          },
          'Copy',
        ),
        h(
          'button',
          { class: 'dc-connect__quiet', attrs: { type: 'button' }, on: { click: () => void this.newKey() } },
          'New key',
        ),
      ),
      h(
        'span',
        { class: 'dc-connect__hint' },
        'Works only on this PC, for whichever project is open. After a new key, add DeskCut to your AI app again.',
      ),
    );
  }

  private permissions(state: Readonly<AppState>): HTMLElement {
    const perms = { ...DEFAULT_AI_PERMISSIONS, ...state.project.ai };
    const inProject = state.session.screen === 'editor';
    return h(
      'div',
      { class: 'dc-connect__section dc-connect__section--switches' },
      h('span', { class: 'dc-connect__label' }, `3 · WHAT IT CAN DO${inProject ? ' IN THIS PROJECT' : ''}`),
      ...SWITCHES.map((s) => {
        const input = h('input', {
          attrs: {
            type: 'checkbox',
            role: 'switch',
            disabled: Boolean(s.later) || !inProject,
            'aria-label': s.label,
          },
          on: { change: () => this.ctx.actions.setAiPermissions({ [s.key]: input.checked }) },
        });
        input.checked = perms[s.key] ?? false;
        return h(
          'label',
          { class: 'dc-connect__switch' },
          h(
            'span',
            {},
            s.label,
            s.later ? h('span', { class: 'dc-connect__hint dc-connect__block' }, s.later) : null,
          ),
          input,
        );
      }),
    );
  }

  private statusRow(state: Readonly<AppState>): HTMLElement {
    const { status, clientName } = state.ai;
    const [title, sub] =
      status === 'connected'
        ? [`Connected${clientName ? ` · ${clientName}` : ''}`, 'Try asking it: “Where are the quiet parts?”']
        : status === 'waiting'
          ? ['Waiting for your AI to connect…', 'Then ask it: “What’s in my project?”']
          : ['The AI connection couldn’t start.', 'Restart DeskCut and try again.'];
    return h(
      'div',
      { class: 'dc-connect__status' },
      h('span', { class: cx('dc-connect__dot', `dc-connect__dot--${status}`) }),
      h(
        'span',
        { class: 'dc-connect__status-text' },
        title,
        h('span', { class: 'dc-connect__hint dc-connect__block' }, sub),
      ),
      h(
        'button',
        {
          class: 'dc-connect__quiet',
          attrs: { type: 'button' },
          on: { click: () => this.ctx.actions.closePanel() },
        },
        status === 'connected' ? 'Done' : 'Skip, edit by hand',
      ),
    );
  }

  private async add(id: string, name: string): Promise<void> {
    this.menuOpen = false;
    try {
      this.info = await this.ctx.ai.addToApp(id);
      this.message = `Added to ${name}. Quit and reopen ${name} to finish.`;
    } catch (error) {
      this.message = `Couldn’t add to ${name}: ${error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error)}`;
    }
    this.draw(this.ctx.store.get());
  }

  private async newKey(): Promise<void> {
    this.info = await this.ctx.ai.newKey();
    this.message = 'New key made. Add DeskCut to your AI app again so it uses the new key.';
    this.draw(this.ctx.store.get());
  }

  private async copy(text: string, done: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.message = done;
    } catch {
      this.message = 'Couldn’t copy. Select the text and copy it yourself.';
    }
    this.draw(this.ctx.store.get());
  }
}

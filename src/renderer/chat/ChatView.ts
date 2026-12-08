import { CHAT_MODELS, formatCost, isChatModel, type ChatTag } from '@shared/chat/chat';
import type { Proposal } from '@shared/types/proposals';
import { Component } from '../core/Component';
import { append, clear, cx, h } from '../core/dom';
import { icon } from '../core/icons';
import { shallowEqual } from '../core/Store';
import { openSettingsAt } from '../panels/bodies/SettingsPanel';
import type { AppContext } from '../state/AppContext';
import type { AppState } from '../state/AppState';
import type { ChatMessage } from './chatState';
import './ChatView.css';

/** Ideas shown in an empty chat; clicking one puts it in the box. */
const STARTERS = [
  'Look at my footage and fill in the board',
  'Cut the silences and loading screens',
  'Make a 60 s Short from the best moments',
];

/** Close enough to the bottom that new text keeps the feed scrolled down. */
const STICK_PX = 48;

/**
 * The Chat tab of the AI panel (P10): messages, the AI's steps folded under each reply, edits
 * it sent as cards with Review, and the message box with clip chips, model choice and cost.
 * The box itself is never redrawn, so typing isn't interrupted while a reply streams in.
 */
export class ChatView extends Component {
  private feed!: HTMLElement;
  private chips!: HTMLElement;
  private input!: HTMLTextAreaElement;
  private model!: HTMLSelectElement;
  private send!: HTMLButtonElement;
  private foot!: HTMLElement;
  private plus!: HTMLButtonElement;
  /** Step groups the creator opened or closed by hand (id → open). */
  private readonly folded = new Map<string, boolean>();

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.feed = h('div', { class: 'dc-chat__feed', attrs: { 'aria-live': 'polite' } });
    this.chips = h('div', { class: 'dc-chat__chips' });
    this.input = h('textarea', {
      class: 'dc-chat__input',
      attrs: { rows: 2, placeholder: 'Message', 'aria-label': 'Message to your AI' },
      on: {
        keydown: (e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            this.submit();
          }
        },
        input: () => this.fit(),
      },
    });
    this.plus = h(
      'button',
      {
        class: 'dc-chat__plus',
        attrs: {
          type: 'button',
          title: 'Add the selected clips (or the playhead) to the message',
          'aria-label': 'Add the selected clips to the message',
        },
        on: { click: () => this.ctx.chat.tagSelection() },
      },
      icon('plus', 14),
    );
    this.model = h(
      'select',
      {
        class: 'dc-chat__model',
        attrs: { 'aria-label': 'Model', title: 'Fast is cheapest; Best thinks hardest and costs most' },
        on: {
          change: () => {
            if (isChatModel(this.model.value)) this.ctx.chat.setModel(this.model.value);
          },
        },
      },
      ...CHAT_MODELS.map((m) => h('option', { attrs: { value: m.id } }, m.label)),
    );
    this.send = h('button', {
      class: 'dc-chat__send',
      attrs: { type: 'button' },
      on: { click: () => (this.ctx.store.get().chat.busy ? this.ctx.chat.stop() : this.submit()) },
    });
    this.foot = h('div', { class: 'dc-chat__foot' });
    const box = h(
      'div',
      { class: 'dc-chat__box' },
      this.chips,
      this.input,
      h(
        'div',
        { class: 'dc-chat__tools' },
        this.plus,
        h('span', { class: 'dc-chat__label' }, 'Model'),
        this.model,
        this.send,
      ),
    );
    return h(
      'div',
      { class: 'dc-chat' },
      this.feed,
      h('div', { class: 'dc-chat__composer' }, box, this.foot),
    );
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({
          chat: s.chat,
          proposals: s.project.proposals,
          activity: s.ai.activity,
          client: s.ai.clientName,
        }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
    this.draw(this.ctx.store.get());
  }

  private submit(): void {
    if (this.ctx.chat.send(this.input.value)) {
      this.input.value = '';
      this.fit();
    }
  }

  /** The box grows with the text, up to a few lines. */
  private fit(): void {
    this.input.style.height = 'auto';
    this.input.style.height = `${Math.min(this.input.scrollHeight, 140)}px`;
  }

  private draw(state: Readonly<AppState>): void {
    const { chat } = state;
    const hasKey = Boolean(chat.key?.saved) || !this.ctx.chat.available;
    // The panel body scrolls (the message box stays pinned at its bottom).
    const scroller = this.el.closest<HTMLElement>('.dc-panel__body') ?? this.el;
    const stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < STICK_PX;

    clear(this.feed);
    if (state.ai.activity.length > 0) this.feed.append(this.appActivity(state));
    if (chat.messages.length === 0) this.feed.append(hasKey ? this.starters() : this.noKey());
    for (const m of chat.messages) this.feed.append(m.role === 'you' ? this.mine(m) : this.reply(m, state));
    if (stick) scroller.scrollTop = scroller.scrollHeight;

    clear(this.chips);
    chat.tags.forEach((t, i) => this.chips.append(this.chip(t, i)));
    this.chips.hidden = chat.tags.length === 0;

    this.model.value = chat.model;
    this.input.disabled = !hasKey;
    this.plus.disabled = !hasKey;
    this.model.disabled = chat.busy;
    this.send.className = cx('dc-chat__send', chat.busy && 'dc-chat__send--stop');
    this.send.disabled = !hasKey;
    this.send.replaceChildren(chat.busy ? 'Stop' : 'Send');

    clear(this.foot);
    append(this.foot, [
      h(
        'span',
        {
          class: 'dc-chat__cost',
          attrs: { title: 'Estimated from what the provider reports; billed to your own account' },
        },
        `Your key · this chat ${formatCost(chat.cost)}`,
      ),
      chat.messages.length
        ? h(
            'button',
            {
              class: 'dc-chat__new',
              attrs: { type: 'button', disabled: chat.busy },
              on: { click: () => this.ctx.chat.newChat() },
            },
            'New chat',
          )
        : null,
    ]);
  }

  /* Messages */

  private mine(m: ChatMessage): HTMLElement {
    return h(
      'div',
      { class: 'dc-chat__mine' },
      m.text ? h('div', { class: 'dc-chat__bubble' }, m.text) : null,
      ...(m.tags ?? []).map((t) =>
        h('span', { class: 'dc-chat__tag', attrs: { title: t.detail } }, icon('film', 11), t.label),
      ),
    );
  }

  private reply(m: ChatMessage, state: Readonly<AppState>): HTMLElement {
    const working = m.state === 'working';
    const el = h('div', { class: 'dc-chat__reply' });
    if (m.steps.length > 0 || working) el.append(this.steps(m));
    if (m.text) el.append(h('div', { class: 'dc-chat__text' }, m.text));
    for (const id of m.proposals) {
      const p = state.project.proposals?.find((x) => x.id === id);
      if (p) el.append(this.proposal(p));
    }
    if (m.state === 'error')
      el.append(
        h('div', { class: 'dc-chat__error', attrs: { role: 'alert' } }, m.error ?? 'Something went wrong.'),
      );
    if (m.state === 'stopped') el.append(h('div', { class: 'dc-chat__muted' }, 'Stopped.'));
    return el;
  }

  /** The AI's steps for one reply: open while it works, folded once it's done. */
  private steps(m: ChatMessage): HTMLElement {
    const working = m.state === 'working';
    const open = this.folded.get(m.id) ?? working;
    const count = m.steps.length;
    const title = working
      ? count
        ? (m.steps.at(-1) ?? 'Working…')
        : 'Thinking…'
      : `${count} step${count === 1 ? '' : 's'}`;
    return h(
      'div',
      { class: cx('dc-chat__steps', working && 'dc-chat__steps--working') },
      h(
        'button',
        {
          class: 'dc-chat__steps-head',
          attrs: { type: 'button', 'aria-expanded': String(open), disabled: count === 0 },
          on: {
            click: () => {
              this.folded.set(m.id, !open);
              this.draw(this.ctx.store.get());
            },
          },
        },
        h('span', { class: cx('dc-chat__caret', open && 'dc-chat__caret--open') }, icon('arrowDown', 12)),
        h('span', { class: 'dc-chat__steps-title' }, title),
        m.ms !== undefined ? h('span', { class: 'dc-chat__steps-time' }, seconds(m.ms)) : null,
      ),
      open && count
        ? h(
            'ul',
            { class: 'dc-chat__step-list' },
            ...m.steps.map((s) => h('li', { class: 'dc-chat__step' }, s)),
          )
        : null,
    );
  }

  private proposal(p: Proposal): HTMLElement {
    const edits = p.changes.length;
    const meta = [
      edits ? `${edits} edit${edits === 1 ? '' : 's'}` : null,
      p.unsupported.length ? `${p.unsupported.length} can’t do yet` : null,
      p.newVersion ? 'new version' : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return h(
      'div',
      { class: cx('dc-chat__card', `dc-chat__card--${p.status}`) },
      h(
        'span',
        { class: 'dc-chat__card-text' },
        h('span', { class: 'dc-chat__card-title' }, p.summary || 'Edits'),
        meta ? h('span', { class: 'dc-chat__card-meta' }, meta) : null,
      ),
      p.status === 'pending'
        ? h(
            'button',
            {
              class: 'dc-chat__review',
              attrs: { type: 'button' },
              on: { click: () => this.ctx.review.open(p.id) },
            },
            'Review',
          )
        : h('span', { class: 'dc-chat__card-state' }, p.status === 'applied' ? 'Applied' : 'Discarded'),
    );
  }

  private chip(t: ChatTag, index: number): HTMLElement {
    return h(
      'span',
      { class: 'dc-chat__chip', attrs: { title: t.detail } },
      icon('film', 11),
      h('span', { class: 'dc-chat__chip-text' }, t.label),
      h(
        'button',
        {
          class: 'dc-chat__chip-x',
          attrs: { type: 'button', 'aria-label': `Remove ${t.label}` },
          on: { click: () => this.ctx.chat.removeTag(index) },
        },
        icon('close', 10),
      ),
    );
  }

  /* Empty states */

  private noKey(): HTMLElement {
    return h(
      'div',
      { class: 'dc-chat__empty' },
      h('span', { class: 'dc-chat__empty-title' }, 'Chat with your AI right here'),
      h(
        'span',
        { class: 'dc-chat__empty-text' },
        'It uses your own API key: you pay the provider directly, usually a few cents per chat. Your AI app over MCP keeps working too.',
      ),
      h(
        'button',
        {
          class: 'dc-chat__cta',
          attrs: { type: 'button' },
          on: { click: () => openSettingsAt(this.ctx, 'ai', 'key') },
        },
        'Add your key',
      ),
    );
  }

  private starters(): HTMLElement {
    return h(
      'div',
      { class: 'dc-chat__empty' },
      h('span', { class: 'dc-chat__empty-title' }, 'Ask for an edit'),
      h(
        'span',
        { class: 'dc-chat__empty-text' },
        'Edits wait for your review. Select clips and press + to point at them.',
      ),
      ...STARTERS.map((text) =>
        h(
          'button',
          {
            class: 'dc-chat__starter',
            attrs: { type: 'button' },
            on: {
              click: () => {
                this.input.value = text;
                this.fit();
                this.input.focus();
              },
            },
          },
          text,
        ),
      ),
    );
  }

  /** What an AI app connected over MCP looked at, folded into one step group. */
  private appActivity(state: Readonly<AppState>): HTMLElement {
    const id = 'mcp-activity';
    const open = this.folded.get(id) ?? false;
    const lines = state.ai.activity;
    const name = state.ai.clientName ? `Your AI app · ${state.ai.clientName}` : 'Your AI app';
    return h(
      'div',
      { class: 'dc-chat__steps dc-chat__steps--app' },
      h(
        'button',
        {
          class: 'dc-chat__steps-head',
          attrs: { type: 'button', 'aria-expanded': String(open) },
          on: {
            click: () => {
              this.folded.set(id, !open);
              this.draw(this.ctx.store.get());
            },
          },
        },
        h('span', { class: cx('dc-chat__caret', open && 'dc-chat__caret--open') }, icon('arrowDown', 12)),
        h(
          'span',
          { class: 'dc-chat__steps-title' },
          `${name} · ${lines.length} step${lines.length === 1 ? '' : 's'}`,
        ),
      ),
      open
        ? h(
            'ul',
            { class: 'dc-chat__step-list' },
            ...[...lines]
              .reverse()
              .map((a) =>
                h('li', { class: 'dc-chat__step' }, h('span', { class: 'dc-chat__step-time' }, a.at), a.text),
              ),
          )
        : null,
    );
  }
}

function seconds(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

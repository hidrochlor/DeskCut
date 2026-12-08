import type { Proposal, ProposedChange } from '@shared/types/proposals';
import { isEmptyBoard } from '@shared/board/board';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { icon } from '../../core/icons';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import { KIT_PANEL_ID } from '../../state/StyleOps';
import { describeOp } from './describeOp';
import type { HeaderBar } from '../types';
import { ChatView } from '../../chat/ChatView';
import { openSettingsAt } from './SettingsPanel';
import { ReviewPanel } from './ReviewPanel';
import './AiPanel.css';

type Tab = 'chat' | 'edits';
const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'chat', label: 'Chat' },
  { id: 'edits', label: 'Edits' },
];

/**
 * The ✦ panel (screen 9, v3): the board strip on top, then Chat (P10: talk to your AI with your
 * own key; what it looks at shows as steps, also for an AI app over MCP) or Edits (a feed of
 * what your AI changed: a bigger edit is one row with a caret that opens its steps). Opening
 * the panel clears the dot on the ✦ icon.
 */
export class AiPanel extends Component implements HeaderBar {
  private body!: HTMLElement;
  private bar!: HTMLElement;
  private strip!: HTMLElement;
  private chatHost!: HTMLElement;
  private editsHost!: HTMLElement;
  /** Review takes the place of Chat / Edits while a proposal is open; Back returns to the tab. */
  private reviewHost!: HTMLElement;
  private review: ReviewPanel | null = null;
  private tab: Tab = 'chat';
  /** Ids of rows the user opened; kept across redraws. */
  private readonly open = new Set<string>();

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.strip = h('div', { class: 'dc-ai__strip' });
    // The chat stays mounted, so its message box keeps what you typed across redraws.
    this.chatHost = h('div', { class: 'dc-ai__chat' });
    this.editsHost = h('div', { class: 'dc-ai__edits' });
    this.reviewHost = h('div', { class: 'dc-ai__reviewing', attrs: { hidden: true } });
    this.body = h('div', { class: 'dc-ai' }, this.strip, this.chatHost, this.editsHost, this.reviewHost);
    this.bar = h('div', { class: 'dc-ai__bar' });
    return this.body;
  }

  /** Tabs and the connection icon, drawn in the panel's title bar. */
  headerBar(): HTMLElement {
    return this.bar;
  }

  protected override onMount(): void {
    this.child(new ChatView(this.ctx), this.chatHost);
    this.own(
      this.ctx.store.select(
        (s) => ({
          ai: s.ai,
          proposals: s.project.proposals,
          board: s.project.board,
          boardOn: Boolean(s.editor.board),
          boardNew: Boolean(s.editor.boardNew),
          reviewing: s.review.proposalId,
        }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private draw(state: Readonly<AppState>): void {
    const reviewing = this.ctx.review.proposal(state) !== null;
    clear(this.bar);
    this.bar.append(...(reviewing ? this.reviewBar() : this.tabBar(state)));
    this.strip.replaceChildren(this.boardStrip(state));
    this.strip.hidden = reviewing;
    this.chatHost.hidden = reviewing || this.tab !== 'chat';
    this.editsHost.hidden = reviewing || this.tab !== 'edits';
    this.reviewHost.hidden = !reviewing;
    if (reviewing && !this.review) this.review = new ReviewPanel(this.ctx).mount(this.reviewHost);
    if (!reviewing && this.review) {
      this.review.destroy();
      this.review = null;
    }
    clear(this.editsHost);
    if (this.tab === 'edits' && !reviewing) this.editsHost.append(this.edits(state));
  }

  override destroy(): void {
    this.review?.destroy();
    this.review = null;
    super.destroy();
  }

  /** While reviewing: Back (to the tab you came from) and the title. */
  private reviewBar(): HTMLElement[] {
    return [
      h(
        'div',
        { class: 'dc-review__bar' },
        h(
          'button',
          {
            class: 'dc-review__back',
            attrs: { type: 'button', 'aria-label': 'Back', title: 'Back (the edits keep waiting)' },
            on: { click: () => this.ctx.review.close() },
          },
          icon('arrowDown', 16),
        ),
        h('span', { class: 'dc-panel__title' }, 'Review'),
      ),
    ];
  }

  /* Board strip (P10): always at the top, so the board never gets lost in the feed. */

  private boardStrip(state: Readonly<AppState>): HTMLElement {
    const steps = state.project.board?.steps ?? [];
    const on = Boolean(state.editor.board);
    const label = isEmptyBoard(state.project.board)
      ? 'Empty: fill it in or ask your AI'
      : steps.length
        ? `${steps.filter((s) => s.state === 'done').length} of ${steps.length} steps done`
        : 'Filled in';
    return h(
      'button',
      {
        class: cx('dc-ai__board', on && 'dc-ai__board--on'),
        attrs: {
          type: 'button',
          title: 'Board (edit.md): what this video is · B',
          'aria-pressed': String(on),
        },
        on: { click: () => this.ctx.actions.showBoard(!on) },
      },
      icon('board', 15),
      h(
        'span',
        { class: 'dc-ai__board-text' },
        h(
          'span',
          { class: 'dc-ai__board-title' },
          'Board ',
          h('span', { class: 'dc-ai__board-file' }, 'edit.md'),
          state.editor.boardNew ? h('span', { class: 'dc-ai__board-new' }, 'updated') : null,
        ),
        steps.length
          ? h(
              'span',
              { class: 'dc-ai__board-steps', attrs: { 'aria-hidden': 'true' } },
              ...steps.map((s) => h('span', { class: `dc-ai__board-step dc-ai__board-step--${s.state}` })),
            )
          : h('span', { class: 'dc-ai__board-sub' }, label),
      ),
      h('span', { class: 'dc-ai__board-go' }, on ? 'On screen' : 'Open'),
    );
  }

  /* Tabs + connection icon */

  private tabBar(state: Readonly<AppState>): HTMLElement[] {
    const waiting = (state.project.proposals ?? []).filter((p) => p.status === 'pending').length;
    return [
      h(
        'div',
        { class: 'dc-ai__tabs', attrs: { role: 'tablist' } },
        ...TABS.map((t) =>
          h(
            'button',
            {
              class: cx('dc-ai__tab', this.tab === t.id && 'dc-ai__tab--on'),
              attrs: { type: 'button', role: 'tab', 'aria-selected': String(this.tab === t.id) },
              on: {
                click: () => {
                  this.tab = t.id;
                  this.draw(this.ctx.store.get());
                },
              },
            },
            t.label,
            t.id === 'edits' && waiting > 0 ? h('span', { class: 'dc-ai__badge' }, String(waiting)) : null,
          ),
        ),
      ),
      this.connection(state),
    ];
  }

  /** The AI connection as a small icon with a status dot; click to set up or check it. */
  private connection(state: Readonly<AppState>): HTMLElement {
    const { status, clientName } = state.ai;
    const text =
      status === 'connected'
        ? `Connected${clientName ? ` · ${clientName}` : ''}`
        : status === 'waiting'
          ? 'No AI app connected right now. Click to set up'
          : 'AI connection is off. Click to set up';
    return h(
      'button',
      {
        class: 'dc-ai__plug',
        attrs: { type: 'button', title: text, 'aria-label': text },
        on: { click: () => openSettingsAt(this.ctx, 'ai', 'mcp') },
      },
      icon('plug', 16),
      h('span', { class: cx('dc-ai__dot', `dc-ai__dot--${status}`) }),
    );
  }

  /* Edits */

  private edits(state: Readonly<AppState>): HTMLElement {
    const proposals = [...(state.project.proposals ?? [])]
      .filter((p) => p.changes.length > 0 || p.unsupported.length > 0)
      .reverse();
    const feed = h('div', { class: 'dc-ai__feed' });
    if (state.ai.kitDraft) {
      feed.append(
        h(
          'button',
          {
            class: 'dc-ai__row dc-ai__row--link',
            attrs: { type: 'button' },
            on: { click: () => this.ctx.actions.openPanel(KIT_PANEL_ID) },
          },
          h('span', { class: 'dc-ai__title' }, 'Drafted a brand kit'),
          h('span', { class: 'dc-ai__go' }, 'See it →'),
        ),
      );
    }
    if (proposals.length === 0 && !state.ai.kitDraft) {
      // A prompt to try; it goes away as soon as the first edit arrives.
      feed.append(this.tryPrompts(['Can you see my current project?', 'Read deskcut://recipes and show me']));
    }
    for (const p of proposals) feed.append(this.proposal(p));
    return feed;
  }

  /** One edit = a row. Several edits (or things it couldn't do) = a row you can open. */
  private proposal(p: Proposal): HTMLElement {
    const single = p.changes.length === 1 && p.unsupported.length === 0 ? p.changes[0] : undefined;
    if (single) return this.change(single, p, `${p.id}/${single.id}`, true);

    const id = p.id;
    const meta =
      p.changes.length > 0
        ? `${p.changes.length} edit${p.changes.length === 1 ? '' : 's'}`
        : `${p.unsupported.length} not built in`;
    const group = this.row({
      id,
      title: p.summary || p.request || 'Edits',
      meta,
      proposal: p,
      expandable: true,
    });
    if (this.open.has(id)) {
      group.append(
        h(
          'div',
          { class: 'dc-ai__steps' },
          ...p.changes.map((c) => this.change(c, p, `${p.id}/${c.id}`, false)),
          ...p.unsupported.map((u) =>
            h(
              'div',
              { class: 'dc-ai__step dc-ai__step--muted', attrs: { title: u.reason } },
              `Can’t do yet: ${u.title}`,
            ),
          ),
        ),
      );
    }
    return group;
  }

  /** A change; opens into its steps when it has more than one. */
  private change(c: ProposedChange, p: Proposal, id: string, top: boolean): HTMLElement {
    const expandable = c.ops.length > 1;
    const row = this.row({
      id,
      title: c.title,
      meta: c.detail ?? (expandable ? `${c.ops.length} steps` : ''),
      proposal: top ? p : null,
      expandable,
      note: c.requested ? '≈ closest match' : null,
      nested: !top,
    });
    if (expandable && this.open.has(id)) {
      row.append(
        h(
          'div',
          { class: 'dc-ai__steps' },
          ...c.ops.map((op) => h('div', { class: 'dc-ai__step' }, describeOp(op))),
        ),
      );
    }
    return row;
  }

  private row(o: {
    id: string;
    title: string;
    meta: string;
    proposal: Proposal | null;
    expandable: boolean;
    note?: string | null;
    nested?: boolean;
  }): HTMLElement {
    const isOpen = this.open.has(o.id);
    const p = o.proposal;
    const toggle = (): void => {
      if (isOpen) this.open.delete(o.id);
      else this.open.add(o.id);
      this.draw(this.ctx.store.get());
    };
    const head = h(
      'div',
      { class: 'dc-ai__head' },
      o.expandable
        ? h(
            'button',
            {
              class: cx('dc-ai__caret', isOpen && 'dc-ai__caret--open'),
              attrs: {
                type: 'button',
                'aria-expanded': String(isOpen),
                'aria-label': isOpen ? 'Hide steps' : 'Show steps',
              },
              on: { click: toggle },
            },
            icon('arrowDown', 14),
          )
        : h('span', { class: 'dc-ai__caret-gap' }),
      h(
        'span',
        { class: 'dc-ai__text' },
        h('span', { class: 'dc-ai__title' }, o.title),
        o.meta || o.note
          ? h('span', { class: 'dc-ai__meta' }, [o.meta, o.note].filter(Boolean).join(' · '))
          : null,
      ),
      p ? this.status(p) : null,
    );
    return h(
      'div',
      {
        class: cx('dc-ai__row', o.nested && 'dc-ai__row--nested', p && `dc-ai__row--${p.status}`),
      },
      head,
    );
  }

  /** Where a proposal stands: a Review button while it waits, otherwise the time and outcome. */
  private status(p: Proposal): HTMLElement {
    if (p.status === 'pending') {
      return h(
        'button',
        {
          class: 'dc-ai__review',
          attrs: { type: 'button' },
          on: { click: () => this.ctx.review.open(p.id) },
        },
        'Review',
      );
    }
    const label = p.status === 'applied' ? 'Applied' : 'Discarded';
    return h('span', { class: 'dc-ai__when' }, `${label} · ${clock(p.createdAt)}`);
  }

  /** Example prompts, each with a copy button, to paste into your AI app. */
  private tryPrompts(texts: readonly string[]): HTMLElement {
    return h(
      'div',
      { class: 'dc-ai__hint' },
      h('span', { class: 'dc-ai__hint-title' }, 'Try asking your AI'),
      ...texts.map((t) => this.tryPrompt(t)),
    );
  }

  private tryPrompt(text: string): HTMLElement {
    const label = h('span', { class: 'dc-ai__try-label' }, 'Copy');
    const button = h(
      'button',
      {
        class: 'dc-ai__try-copy',
        attrs: {
          type: 'button',
          'aria-label': `Copy “${text}”`,
          title: 'Copy, then paste it into your AI app',
        },
        on: {
          click: async () => {
            try {
              await navigator.clipboard.writeText(text);
              label.replaceChildren('Copied');
            } catch {
              label.replaceChildren('Couldn’t copy');
            }
          },
        },
      },
      icon('copy', 12),
      label,
    );
    return h('div', { class: 'dc-ai__try' }, h('span', { class: 'dc-ai__try-text' }, text), button);
  }
}

function clock(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

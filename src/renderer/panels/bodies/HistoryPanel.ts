import type { HistoryEntry } from '@shared/commands/history';
import { changedSpans } from '@shared/commands/historyDiff';
import { formatTime } from '@shared/project/resolution';
import { Component } from '../../core/Component';
import { cx, h } from '../../core/dom';
import { icon } from '../../core/icons';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import './HistoryPanel.css';

export const HISTORY_PANEL_ID = 'history';

/**
 * History (design v3, screen C): every step you or your AI made in this session, newest first,
 * as a line with dots. Undo takes the newest step off the list (redo puts it back until you
 * change something else). Clicking a step marks where it changed on the timeline and moves
 * the playhead there. Steps live only while the app is open, like undo.
 */
export class HistoryPanel extends Component {
  private body!: HTMLElement;
  private shown: readonly HistoryEntry[] | null = null;
  private picked: HistoryEntry | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-history' });
    return this.body;
  }

  protected override onMount(): void {
    this.own(this.ctx.store.subscribe((state) => this.update(state)));
    this.own(() => this.ctx.actions.setMark(null));
    this.update(this.ctx.store.get());
  }

  private update(state: Readonly<AppState>): void {
    const past = state.history.past;
    if (past === this.shown) return;
    this.shown = past;
    if (this.picked && !past.includes(this.picked)) {
      this.picked = null;
      if (state.editor.mark) this.ctx.actions.setMark(null);
    }
    this.body.replaceChildren(...this.content(past, state.history.future.length));
  }

  private content(past: readonly HistoryEntry[], undone: number): HTMLElement[] {
    if (past.length === 0) {
      return [
        h(
          'p',
          { class: 'dc-history__empty' },
          undone > 0
            ? 'Everything was undone. Redo brings it back.'
            : 'Nothing yet. Your edits and your AI’s show here.',
        ),
      ];
    }
    const list = h('ol', { class: 'dc-history__list', attrs: { 'aria-label': 'Steps, newest first' } });
    const newest = [...past].reverse();
    newest.forEach((entry, i) => list.append(this.row(entry, i === 0, i === newest.length - 1)));
    return [
      h(
        'div',
        { class: 'dc-history__meta' },
        `${past.length} STEP${past.length === 1 ? '' : 'S'} · NEWEST FIRST`,
      ),
      list,
      h(
        'p',
        { class: 'dc-history__note' },
        'Undo takes the newest step off. Click a step to see where it changed on the timeline.',
      ),
    ];
  }

  private row(entry: HistoryEntry, latest: boolean, last: boolean): HTMLElement {
    const ai = entry.source === 'ai';
    const where = changedSpans(entry).spans;
    const detail = where.length
      ? where.length === 1
        ? `${formatTime(where[0]!.from)}–${formatTime(where[0]!.to)}`
        : `${where.length} PLACES · FROM ${formatTime(where[0]!.from)}`
      : 'VERSIONS';
    const pick = h(
      'button',
      {
        class: cx('dc-history__pick', this.picked === entry && 'dc-history__pick--on'),
        attrs: {
          type: 'button',
          title: where.length ? 'Show where this changed on the timeline' : 'Changed the list of versions',
          'aria-pressed': String(this.picked === entry),
        },
        on: { click: () => this.pick(entry, where) },
      },
      h(
        'span',
        { class: 'dc-history__line' },
        h('span', { class: cx('dc-history__who', ai && 'dc-history__who--ai') }, ai ? 'AI' : 'You'),
        h('span', { class: 'dc-history__label' }, entry.label.replace(/^AI: /, '')),
      ),
      h('span', { class: 'dc-history__detail' }, detail),
    );
    return h(
      'li',
      {
        class: cx('dc-history__item', latest && 'dc-history__item--latest', last && 'dc-history__item--last'),
      },
      h('span', { class: 'dc-history__time' }, clock(entry.at)),
      h('span', {
        class: cx('dc-history__dot', ai && 'dc-history__dot--ai'),
        attrs: { 'aria-hidden': 'true' },
      }),
      h(
        'div',
        { class: 'dc-history__body' },
        pick,
        entry.steps?.length
          ? h(
              'ul',
              { class: 'dc-history__steps' },
              ...entry.steps.map((s) => h('li', { class: 'dc-history__step' }, s)),
            )
          : null,
        latest
          ? h(
              'button',
              {
                class: 'dc-history__undo',
                attrs: { type: 'button', title: 'Undo (Ctrl+Z)' },
                on: { click: () => this.ctx.actions.undo() },
              },
              icon('undo', 12),
              'Undo',
            )
          : null,
      ),
    );
  }

  private pick(entry: HistoryEntry, where: ReadonlyArray<{ from: number; to: number }>): void {
    const same = this.picked === entry;
    this.picked = same ? null : entry;
    this.ctx.actions.setMark(same ? null : where);
    if (!same && where[0]) this.ctx.playback.seek(where[0].from);
    this.shown = null;
    this.update(this.ctx.store.get());
  }
}

function clock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

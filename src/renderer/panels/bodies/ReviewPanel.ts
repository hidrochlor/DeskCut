import { CHAT_CLIENT } from '@shared/chat/chat';
import { formatTime } from '@shared/project/resolution';
import type { EditOp } from '@shared/types/proposals';
import { versionDuration } from '@shared/timeline/timeline';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { icon } from '../../core/icons';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import { AI_PANEL_ID } from '../../state/actions';
import type { AppState } from '../../state/AppState';
import { MotionStrip } from './MotionStrip';
import type { HeaderBar } from '../types';
import './ReviewPanel.css';

/**
 * Review (screen 6): what the AI proposed, one checkbox per change, the new length, and
 * Apply selected / As new version / Discard. Changes show hatched on the timeline meanwhile.
 */
export class ReviewPanel extends Component implements HeaderBar {
  private body!: HTMLElement;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-review' });
    return this.body;
  }

  protected override onMount(): void {
    const review = this.ctx.review;
    // Opened from the ✦ panel or the rail without a proposal picked: show the newest waiting one.
    const state = this.ctx.store.get();
    if (!review.proposal(state)) {
      const pending = review.pending(state);
      if (pending) review.open(pending.id, false);
    }
    this.own(
      this.ctx.store.select(
        (s) => ({
          proposals: s.project.proposals,
          review: s.review,
          versions: s.project.versions,
          media: s.project.media,
        }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
    // Closing Review ends a running preview.
    this.own(() => review.stopPreview());
  }

  /** Title bar: a back caret, then "Review". Back leaves the proposal waiting, nothing applied or discarded. */
  headerBar(): HTMLElement {
    return h(
      'div',
      { class: 'dc-review__bar' },
      h(
        'button',
        {
          class: 'dc-review__back',
          attrs: { type: 'button', 'aria-label': 'Back to AI edits', title: 'Back to AI edits' },
          on: { click: () => this.ctx.actions.openPanel(AI_PANEL_ID) },
        },
        icon('arrowDown', 16),
      ),
      h('span', { class: 'dc-panel__title' }, 'Review'),
    );
  }

  private strips: MotionStrip[] = [];

  /** "Your AI built a transition": a sketch of each motion the change brings with it. */
  private builtMotions(ops: readonly EditOp[]): HTMLElement[] {
    return ops.flatMap((op) => {
      if (op.op !== 'add_transition' || !op.motion) return [];
      const holder = h('span', { class: 'dc-review__motion' });
      this.strips.push(new MotionStrip(op.motion).mount(holder));
      return [h('span', { class: 'dc-review__tag' }, `Your AI built “${op.motion.name}”`), holder];
    });
  }

  private draw(state: Readonly<AppState>): void {
    for (const strip of this.strips.splice(0)) strip.destroy();
    clear(this.body);
    const review = this.ctx.review;
    const p = review.proposal(state);
    if (!p) {
      this.body.append(
        h('div', { class: 'dc-review__title' }, 'AI edits'),
        h(
          'p',
          { class: 'dc-review__empty' },
          'Nothing to review. Ask your AI for edits, e.g. “cut the slow parts”.',
        ),
      );
      return;
    }
    const time = new Date(p.createdAt);
    const at = Number.isNaN(time.getTime())
      ? ''
      : ` · ${String(time.getHours()).padStart(2, '0')}:${String(time.getMinutes()).padStart(2, '0')}`;
    const status = p.status === 'pending' ? 'NOT APPLIED YET' : p.status.toUpperCase();
    this.body.append(
      h(
        'div',
        {},
        h('div', { class: 'dc-review__title' }, 'AI edits'),
        h(
          'div',
          { class: 'dc-review__sub' },
          `${p.client === CHAT_CLIENT ? 'FROM THE CHAT' : `VIA MCP${p.client ? ` · ${p.client.toUpperCase()}` : ''}`}${at} · ${status}`,
        ),
      ),
    );
    if (p.request) {
      this.body.append(
        h(
          'div',
          { class: 'dc-review__asked' },
          h('span', { class: 'dc-review__asked-label' }, 'YOU ASKED'),
          p.request,
        ),
      );
    } else {
      this.body.append(h('div', { class: 'dc-review__asked' }, p.summary));
    }

    const stale = review.stale(state);
    const pending = p.status === 'pending';
    this.body.append(
      h(
        'div',
        { class: 'dc-review__list' },
        ...p.changes.map((c) => {
          const box = h('input', {
            attrs: { type: 'checkbox', disabled: !pending },
            on: { change: () => review.toggle(c.id) },
          });
          box.checked = state.review.selected.includes(c.id);
          const reason = stale.get(c.id);
          return h(
            'label',
            { class: cx('dc-review__item', reason && 'dc-review__item--stale') },
            box,
            h(
              'span',
              { class: 'dc-review__text' },
              h('span', { class: 'dc-review__item-title' }, c.title),
              c.detail ? h('span', { class: 'dc-review__detail' }, c.detail) : null,
              c.requested
                ? h(
                    'span',
                    { class: 'dc-review__tag', attrs: { title: `You asked for “${c.requested}”` } },
                    '≈ closest match · not built in',
                  )
                : null,
              ...this.builtMotions(c.ops),
              reason ? h('span', { class: 'dc-review__reason' }, `No longer fits: ${reason}`) : null,
            ),
          );
        }),
      ),
    );

    if (p.unsupported.length > 0) {
      this.body.append(
        h(
          'div',
          { class: 'dc-review__unsupported' },
          h('span', { class: 'dc-review__asked-label' }, 'NOT BUILT IN YET'),
          ...p.unsupported.map((u) => h('div', { class: 'dc-review__detail' }, `${u.title} — ${u.reason}`)),
        ),
      );
    }

    if (!pending) return;
    const base = review.baseVersion(state);
    const result = review.result(state);
    const before = base ? versionDuration(base) : 0;
    this.body.append(
      h(
        'div',
        { class: 'dc-review__length' },
        h('span', { class: 'dc-review__muted' }, 'New length'),
        h(
          'span',
          { class: 'dc-review__mono' },
          'error' in result ? '—' : `${formatTime(before)} → ${formatTime(versionDuration(result.version))}`,
        ),
      ),
    );
    if ('error' in result) this.body.append(h('div', { class: 'dc-review__reason' }, result.error));
    const none = state.review.selected.length === 0 || 'error' in result;
    // Moments for a new version (a Short): one button makes it; the original stays.
    const newVersion = review.proposal(state)?.newVersion;
    this.body.append(
      h(
        'button',
        {
          class: 'dc-review__apply',
          attrs: { type: 'button', disabled: none },
          on: { click: () => review.apply() },
        },
        newVersion ? `Make ${newVersion.aspect} version` : 'Apply selected',
      ),
      h(
        'div',
        { class: 'dc-review__row' },
        newVersion
          ? null
          : h(
              'button',
              {
                class: 'dc-review__secondary',
                attrs: { type: 'button', disabled: none },
                on: { click: () => review.apply(true) },
              },
              'As new version',
            ),
        h(
          'button',
          { class: 'dc-review__discard', attrs: { type: 'button' }, on: { click: () => review.discard() } },
          'Discard',
        ),
      ),
      h(
        'span',
        { class: 'dc-review__note' },
        'Reply in your AI app to adjust, e.g. “keep the 3rd quiet part”. This list updates live.',
      ),
    );
  }
}

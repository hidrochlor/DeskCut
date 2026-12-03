import { formatTime } from '@shared/project/resolution';
import { versionDuration } from '@shared/timeline/timeline';
import { Component } from '../core/Component';
import { h } from '../core/dom';
import { icon } from '../core/icons';
import { shallowEqual } from '../core/Store';
import { REVIEW_PANEL_ID } from '../state/actions';
import type { AppContext } from '../state/AppContext';
import { isPanelShown, type AppState } from '../state/AppState';

/** Floating bar over the frame while reviewing AI edits: the length change, Play preview, Apply. */
export class ReviewBar extends Component {
  private text!: HTMLElement;
  private previewButton!: HTMLButtonElement;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.text = h('span', { class: 'dc-reviewbar__text' });
    this.previewButton = h('button', {
      class: 'dc-reviewbar__btn',
      attrs: { type: 'button' },
      on: {
        click: () => {
          const review = this.ctx.review;
          if (this.ctx.store.get().review.original) review.stopPreview();
          else {
            review.startPreview();
            this.ctx.playback.toggle();
          }
        },
      },
    });
    return h(
      'div',
      { class: 'dc-reviewbar', attrs: { role: 'region', 'aria-label': 'Reviewing AI edits', hidden: true } },
      icon('sparkle', 15),
      this.text,
      this.previewButton,
      h(
        'button',
        {
          class: 'dc-reviewbar__apply',
          attrs: { type: 'button' },
          on: { click: () => this.ctx.review.apply() },
        },
        'Apply',
      ),
    );
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({
          shown: isPanelShown(s.ui, REVIEW_PANEL_ID),
          review: s.review,
          proposals: s.project.proposals,
          versions: s.project.versions,
        }),
        () => this.show(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private show(state: Readonly<AppState>): void {
    const review = this.ctx.review;
    const p = review.proposal(state);
    const visible = isPanelShown(state.ui, REVIEW_PANEL_ID) && p?.status === 'pending';
    this.el.hidden = !visible;
    if (!visible) return;
    const n = state.review.selected.length;
    const base = review.baseVersion(state);
    const result = review.result(state);
    const lengths =
      base && !('error' in result)
        ? ` · ${formatTime(versionDuration(base))} → ${formatTime(versionDuration(result.version))}`
        : '';
    const previewing = state.review.original !== null;
    this.text.replaceChildren(
      `${previewing ? 'Previewing' : 'Reviewing'} ${n} AI edit${n === 1 ? '' : 's'}`,
      h('span', { class: 'dc-reviewbar__muted' }, lengths),
    );
    this.previewButton.textContent = previewing ? 'Stop preview' : 'Play preview';
    this.previewButton.disabled = n === 0;
  }
}

import { activeVersion } from '@shared/project/createProject';
import type { Row } from '@shared/types/project';
import { Component } from '../core/Component';
import { clear, h } from '../core/dom';
import type { AppContext } from '../state/AppContext';
import './Timeline.css';

/**
 * The timeline area: one lane per row of the active version, top row drawn on top.
 * P0 shows the rows only; clips, playhead movement and zoom arrive in P2.
 */
export class Timeline extends Component {
  private labels: HTMLElement | null = null;
  private lanes: HTMLElement | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.labels = h('div', { class: 'dc-timeline__labels' });
    this.lanes = h('div', { class: 'dc-timeline__lanes' });
    return h(
      'section',
      { class: 'dc-timeline', attrs: { 'aria-label': 'Timeline' } },
      h(
        'div',
        { class: 'dc-timeline__header' },
        h('span', { class: 'dc-label' }, 'Timeline'),
        h('div', { class: 'dc-timeline__spacer' }),
        h('span', { class: 'dc-label dc-timeline__hint' }, 'Ctrl + scroll to zoom'),
      ),
      h('div', { class: 'dc-timeline__body' }, this.labels, this.lanes),
    );
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => activeVersion(s.project).rows,
        (rows) => this.showRows(rows),
      ),
    );
  }

  private showRows(rows: readonly Row[]): void {
    const { labels, lanes } = this;
    if (!labels || !lanes) return;
    clear(labels);
    clear(lanes);

    labels.append(h('div', { class: 'dc-timeline__ruler-gap' }));
    lanes.append(h('div', { class: 'dc-timeline__ruler dc-label' }, h('span', {}, '0:00')));

    let firstVideo = true;
    for (const row of rows) {
      labels.append(
        h(
          'div',
          { class: `dc-timeline__label dc-timeline__label--${row.kind}`, dataset: { row: row.id } },
          row.name,
        ),
      );
      const hint = row.kind === 'video' && firstVideo && row.clips.length === 0 ? 'Drop clips here' : null;
      if (row.kind === 'video') firstVideo = false;
      lanes.append(
        h(
          'div',
          { class: `dc-timeline__lane dc-timeline__lane--${row.kind}`, dataset: { row: row.id } },
          hint ? h('span', { class: 'dc-timeline__lane-hint' }, hint) : null,
        ),
      );
    }
    lanes.append(h('div', { class: 'dc-timeline__playhead', attrs: { 'aria-hidden': 'true' } }));
  }
}

import { cleanBoard } from '@shared/board/board';
import { formatTime } from '@shared/project/resolution';
import type { BoardMoment, ProjectBoard } from '@shared/types/project';
import { cx, h } from '../core/dom';
import { icon } from '../core/icons';
import type { AppContext } from '../state/AppContext';
import type { BoardFields } from './BoardFields';
import type { MomentThumbnails } from './MomentThumbnails';

/** Two moments this close count as the same one. */
const SAME_SEC = 0.5;

/**
 * Must keep: one picture tile per moment. Click the picture to jump there, the time to type a new
 * one, the arrow to move the moment to the playhead.
 */
export class MomentsCard {
  constructor(
    private readonly ctx: AppContext,
    private readonly fields: BoardFields,
    private readonly thumbs: MomentThumbnails,
    /** Puts the cursor in a field once the board shows it. */
    private readonly focusField: (field: string) => void,
  ) {}

  build(board: ProjectBoard): HTMLElement {
    const keep = board.keep ?? [];
    return h(
      'section',
      { class: 'dc-board__card' },
      h('span', { class: 'dc-board__label' }, 'MUST KEEP · FROM YOUR FOOTAGE'),
      keep.length === 0
        ? h('p', { class: 'dc-board__small' }, 'Moments that have to stay in. Click a picture to jump there.')
        : null,
      h(
        'div',
        { class: 'dc-board__tiles' },
        ...keep.map((m, i) => this.tile(m, i)),
        this.fields.add('+ Add at the playhead', () => this.addAtPlayhead()),
      ),
    );
  }

  private tile(moment: BoardMoment, index: number): HTMLElement {
    const at = formatTime(moment.at);
    const time = h(
      'button',
      {
        class: 'dc-board__time',
        attrs: { type: 'button', title: 'Change the time', 'aria-label': `Change the time ${at}` },
        on: { click: () => this.editTime(time, moment, index) },
      },
      at,
    );
    return h(
      'div',
      { class: cx('dc-board__moment', moment.by === 'you' && 'dc-board__moment--you') },
      h(
        'button',
        {
          class: 'dc-board__shot',
          attrs: {
            type: 'button',
            title: `Jump to ${at}${moment.by === 'you' ? ' · you added this' : ''}`,
            'aria-label': `Jump to ${at}`,
          },
          on: { click: () => this.ctx.playback.seek(moment.at) },
        },
        this.thumbs.at(moment.at),
      ),
      time,
      h(
        'div',
        { class: 'dc-board__tools' },
        h(
          'button',
          {
            class: 'dc-board__x dc-board__here',
            attrs: {
              type: 'button',
              title: 'Move to the playhead',
              'aria-label': `Move the moment at ${at} to the playhead`,
            },
            on: { click: () => this.setTime(index, this.ctx.store.get().editor.playheadSec) },
          },
          icon('download', 12),
        ),
        this.fields.remove(`Remove the moment at ${at}`, () => this.write((list) => list.splice(index, 1))),
      ),
      this.fields.input(
        moment.note,
        'What happens here',
        (note) => this.write((list) => (list[index] = { ...list[index]!, note })),
        `keep-${index}`,
      ),
    );
  }

  /** Swaps the time badge for a field; leaving it brings the badge back. */
  private editTime(badge: HTMLElement, moment: BoardMoment, index: number): void {
    const input = this.fields.time(moment.at, 'Time of this moment', (sec) => this.setTime(index, sec));
    input.classList.add('dc-board__time-input');
    input.addEventListener('blur', () => {
      setTimeout(() => input.isConnected && input.replaceWith(badge));
    });
    badge.replaceWith(input);
    input.focus();
    input.select();
  }

  private setTime(index: number, at: number): void {
    this.write((list) => (list[index] = { ...list[index]!, at }));
  }

  private addAtPlayhead(): void {
    const at = this.ctx.store.get().editor.playheadSec;
    const near = (m: BoardMoment): boolean => Math.abs(m.at - at) < SAME_SEC;
    const there = this.current().findIndex(near);
    if (there >= 0) {
      this.ctx.actions.notify(`There's already a moment at ${formatTime(at)}.`);
      this.focusField(`keep-${there}`);
      return;
    }
    this.write((list) => list.push({ at, note: '', by: 'you' }));
    // Moments are kept in time order, so find where the new one landed.
    this.focusField(`keep-${this.current().findIndex(near)}`);
  }

  private current(): BoardMoment[] {
    return cleanBoard(this.ctx.store.get().project.board).keep ?? [];
  }

  private write(change: (list: BoardMoment[]) => unknown): void {
    const list = [...this.current()];
    change(list);
    this.ctx.actions.editBoard({ keep: list });
  }
}

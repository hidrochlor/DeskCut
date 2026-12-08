import type { ProjectBoard } from '@shared/types/project';
import { h } from '../core/dom';
import { textSample } from '../panels/bodies/styleWidgets';
import type { AppContext } from '../state/AppContext';
import type { AppState } from '../state/AppState';
import type { BoardFields } from './BoardFields';

/** Look & sound: this video's colours and caption look, then music and cuts in your words. */
export class LookCard {
  constructor(
    private readonly ctx: AppContext,
    private readonly fields: BoardFields,
  ) {}

  build(board: ProjectBoard, state: Readonly<AppState>): HTMLElement {
    const style = this.ctx.style.style(state);
    const changes = Object.keys(this.ctx.style.overrides(state)).length;
    const line = (label: string, control: HTMLElement): HTMLElement =>
      h('label', { class: 'dc-board__line' }, h('span', {}, label), control);
    return h(
      'section',
      { class: 'dc-board__card' },
      h('span', { class: 'dc-board__label' }, 'LOOK & SOUND'),
      h(
        'div',
        { class: 'dc-board__swatches' },
        ...[style.accent, style.highlight, style.textColor].map((color) =>
          h('span', { class: 'dc-board__swatch', style: { background: color } }),
        ),
        textSample('caption', style, 1.3),
      ),
      line(
        'Music:',
        this.fields.area(board.sound ?? '', 'lo-fi, steady, under my voice', (sound) =>
          this.ctx.actions.editBoard({ sound }),
        ),
      ),
      line(
        'Cuts:',
        this.fields.area(board.look ?? '', 'quick on the fight, slower on the build', (look) =>
          this.ctx.actions.editBoard({ look }),
        ),
      ),
      h(
        'button',
        {
          class: 'dc-board__source',
          attrs: { type: 'button', title: 'Open Style' },
          on: { click: () => this.ctx.actions.openPanel('style') },
        },
        changes === 0
          ? 'From the brand kit'
          : `From the brand kit · ${changes} change${changes === 1 ? '' : 's'} for this video`,
      ),
    );
  }
}

import { formatTime } from '@shared/project/resolution';
import { h } from '../core/dom';
import { icon } from '../core/icons';
import { parseTime } from './parseTime';

/**
 * The board's small building blocks. A field saves through `commit`, so the board waits for
 * focus to move on before it rebuilds.
 */
export class BoardFields {
  constructor(private readonly commit: (save: () => void) => void) {}

  input(value: string, label: string, save: (v: string) => void, field: string): HTMLInputElement {
    const input = h('input', {
      class: 'dc-board__input',
      attrs: { type: 'text', 'aria-label': label, placeholder: label, maxlength: 120 },
      dataset: { field },
      on: {
        change: (e) => this.commit(() => save((e.target as HTMLInputElement).value)),
        keydown: (e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        },
      },
    });
    input.value = value;
    return input;
  }

  area(value: string, placeholder: string, save: (v: string) => void): HTMLTextAreaElement {
    const area = h('textarea', {
      class: 'dc-board__area',
      attrs: { rows: 2, placeholder, 'aria-label': placeholder },
      on: { change: (e) => this.commit(() => save((e.target as HTMLTextAreaElement).value)) },
    });
    area.value = value;
    return area;
  }

  time(sec: number, label: string, save: (sec: number) => void): HTMLInputElement {
    const shown = sec ? formatTime(sec) : '';
    const input = h('input', {
      class: 'dc-board__input dc-board__input--time',
      attrs: { type: 'text', 'aria-label': `${label} (m:ss)`, placeholder: 'm:ss', inputmode: 'numeric' },
      on: {
        change: (e) => {
          const parsed = parseTime((e.target as HTMLInputElement).value);
          if (parsed !== null) this.commit(() => save(parsed));
          else (e.target as HTMLInputElement).value = shown;
        },
        keydown: (e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        },
      },
    });
    input.value = shown;
    return input;
  }

  add(text: string, run: () => void): HTMLButtonElement {
    return h('button', { class: 'dc-board__add', attrs: { type: 'button' }, on: { click: run } }, text);
  }

  remove(label: string, run: () => void): HTMLButtonElement {
    return h(
      'button',
      {
        class: 'dc-board__x',
        attrs: { type: 'button', 'aria-label': label, title: label },
        on: { click: run },
      },
      icon('close', 12),
    );
  }
}

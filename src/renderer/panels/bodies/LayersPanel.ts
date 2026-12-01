import { AddRow, MoveRow, RemoveRow, RenameRow, SetRowFlag } from '@shared/commands/rowCommands';
import { activeVersion } from '@shared/project/createProject';
import type { Row, RowKind } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { icon, type IconName } from '../../core/icons';
import type { AppContext } from '../../state/AppContext';
import './LayersPanel.css';

/**
 * Every timeline row of the active version. Picture rows higher in the list show on top
 * in the preview. Hide (pictures) or mute (sound), lock, rename, reorder and delete rows.
 */
export class LayersPanel extends Component {
  private body!: HTMLElement;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-layers' });
    return this.body;
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => activeVersion(s.project).rows,
        (rows) => this.draw(rows),
      ),
    );
  }

  private draw(rows: readonly Row[]): void {
    clear(this.body);
    const pictures = rows.filter((r) => r.kind !== 'sound');
    const sounds = rows.filter((r) => r.kind === 'sound');
    this.body.append(
      this.group('Pictures · top shows in front', pictures, rows),
      this.group('Sound', sounds, rows),
      h(
        'div',
        { class: 'dc-layers__add' },
        this.addButton('video', 'Video row'),
        this.addButton('sound', 'Sound row'),
        this.addButton('text', 'Text row'),
      ),
    );
  }

  private group(title: string, rows: readonly Row[], all: readonly Row[]): HTMLElement {
    return h(
      'section',
      { class: 'dc-layers__group' },
      h('span', { class: 'dc-label' }, title),
      rows.length === 0
        ? h('p', { class: 'dc-layers__empty' }, 'No rows yet.')
        : h('ul', { class: 'dc-layers__list' }, ...rows.map((r) => this.item(r, all))),
    );
  }

  private item(row: Row, all: readonly Row[]): HTMLElement {
    const index = all.indexOf(row);
    const sound = row.kind === 'sound';
    const name = h(
      'span',
      {
        class: 'dc-layers__name',
        attrs: { title: 'Double-click to rename' },
        on: { dblclick: () => this.rename(row, name) },
      },
      row.name,
    );
    const run = (command: Parameters<AppContext['actions']['execute']>[0]): void => {
      this.ctx.actions.execute(command);
    };
    return h(
      'li',
      { class: cx('dc-layers__item', row.hidden && 'dc-layers__item--hidden'), dataset: { row: row.id } },
      h('span', { class: cx('dc-layers__kind', `dc-layers__kind--${row.kind}`) }, KIND_LETTER[row.kind]),
      name,
      h('span', { class: 'dc-layers__count' }, `${row.clips.length}`),
      this.iconButton('arrowUp', 'Move up', index === 0, () => run(new MoveRow(row.id, -1))),
      this.iconButton('arrowDown', 'Move down', index === all.length - 1, () => run(new MoveRow(row.id, 1))),
      this.iconButton(
        sound ? (row.hidden ? 'volumeOff' : 'volume') : row.hidden ? 'eyeOff' : 'eye',
        sound ? (row.hidden ? 'Unmute' : 'Mute') : row.hidden ? 'Show' : 'Hide',
        false,
        () => run(new SetRowFlag(row.id, 'hidden', !row.hidden)),
        row.hidden,
      ),
      this.iconButton(
        row.locked ? 'lock' : 'unlock',
        row.locked ? 'Unlock' : 'Lock',
        false,
        () => run(new SetRowFlag(row.id, 'locked', !row.locked)),
        row.locked,
      ),
      this.iconButton('trash', 'Delete row', false, () => run(new RemoveRow(row.id))),
    );
  }

  private iconButton(
    name: IconName,
    label: string,
    disabled: boolean,
    onClick: () => void,
    on = false,
  ): HTMLButtonElement {
    return h(
      'button',
      {
        class: cx('dc-layers__btn', on && 'dc-layers__btn--on'),
        attrs: { type: 'button', 'aria-label': label, title: label, disabled },
        on: { click: onClick },
      },
      icon(name, 13),
    );
  }

  private addButton(kind: RowKind, label: string): HTMLButtonElement {
    return h(
      'button',
      {
        class: 'dc-layers__add-btn',
        attrs: { type: 'button' },
        on: { click: () => this.ctx.actions.execute(new AddRow(kind)) },
      },
      icon('plus', 12, 2.2),
      label,
    );
  }

  private rename(row: Row, name: HTMLElement): void {
    const input = h('input', {
      class: 'dc-layers__input',
      attrs: { type: 'text', value: row.name, maxlength: 40, 'aria-label': 'Row name' },
    });
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      if (save && value && value !== row.name) this.ctx.actions.execute(new RenameRow(row.id, value));
      else input.replaceWith(name);
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    name.replaceWith(input);
    input.focus();
    input.select();
  }
}

const KIND_LETTER: Record<RowKind, string> = { video: 'V', sound: 'S', text: 'T' };

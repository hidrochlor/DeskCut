import type { Command } from '@shared/commands/Command';
import { AddRow, MoveRow, MoveRowTo, RemoveRow, RenameRow, SetRowFlag } from '@shared/commands/rowCommands';
import { activeVersion } from '@shared/project/createProject';
import type { MediaItem, Row, RowKind, Version } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { icon } from '../../core/icons';
import type { AppContext } from '../../state/AppContext';
import { rowColors } from '../../timeline/rowColors';
import './LayersPanel.css';

interface RowDrag {
  rowId: string;
  section: HTMLElement;
  /** Insert position among the other rows of the same section. */
  position: number;
}

/**
 * Every timeline row of the active version (screen 12). Picture rows higher in the list
 * show over the ones below. Drag the handle to reorder, eye/speaker to hide or mute, lock to protect.
 * Double-click a name to rename; the bin (or right-click) deletes a row.
 */
export class LayersPanel extends Component {
  private body!: HTMLElement;
  private drag: RowDrag | null = null;
  private menu: HTMLElement | null = null;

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
        (s) => [activeVersion(s.project), s.project.media] as const,
        ([version, media]) => this.draw(version, media),
        (a, b) => a[0] === b[0] && a[1] === b[1],
      ),
    );
    const closeMenu = (e: Event): void => {
      if (this.menu && !this.menu.contains(e.target as Node)) this.closeMenu();
    };
    document.addEventListener('pointerdown', closeMenu, true);
    this.own(() => document.removeEventListener('pointerdown', closeMenu, true));
  }

  private run(command: Command): void {
    this.ctx.actions.execute(command);
  }

  private draw(version: Version, media: readonly MediaItem[]): void {
    this.closeMenu();
    clear(this.body);
    const names = new Map(media.map((m) => [m.id, m.name ?? m.path.split(/[\\/]/).pop() ?? '']));
    const pictures = version.rows.filter((r) => r.kind !== 'sound');
    const sounds = version.rows.filter((r) => r.kind === 'sound');
    this.body.append(
      h(
        'div',
        { class: 'dc-layers__label', attrs: { title: 'Top rows show over lower ones' } },
        'PICTURE · TOP ROW SHOWS OVER THE ONES BELOW',
      ),
      this.section(pictures, version, names),
      h(
        'div',
        {
          class: 'dc-layers__label dc-layers__label--sound',
          attrs: { title: 'Sound: all rows play together' },
        },
        'SOUND · ALL ROWS PLAY TOGETHER',
      ),
      this.section(sounds, version, names),
      h(
        'div',
        { class: 'dc-layers__add' },
        this.addButton('video', '+ Video row'),
        this.addButton('sound', '+ Sound row'),
        this.addButton('text', '+ Text row'),
      ),
    );
  }

  private section(rows: readonly Row[], version: Version, names: Map<string, string>): HTMLElement {
    return h(
      'ul',
      { class: 'dc-layers__list' },
      ...(rows.length === 0
        ? [h('li', { class: 'dc-layers__empty' }, 'No rows yet.')]
        : rows.map((r) => this.item(r, version, names))),
    );
  }

  private item(row: Row, version: Version, names: Map<string, string>): HTMLElement {
    const sound = row.kind === 'sound';
    const name = h(
      'span',
      { class: 'dc-layers__name', on: { dblclick: () => this.rename(row, name) } },
      row.name,
    );
    const grip = h(
      'button',
      {
        class: 'dc-layers__grip',
        attrs: { type: 'button', 'aria-label': `Move ${row.name} (drag, or Alt + arrow keys)` },
        on: {
          pointerdown: (e) => this.startDrag(e, row, grip),
          keydown: (e) => {
            if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
            e.preventDefault();
            e.stopPropagation();
            this.run(new MoveRow(row.id, e.key === 'ArrowUp' ? -1 : 1));
          },
        },
      },
      icon('grip', 14),
    );
    const hideLabel = sound
      ? row.hidden
        ? `Unmute ${row.name}`
        : `Mute ${row.name}`
      : row.hidden
        ? `Show ${row.name}`
        : `Hide ${row.name}`;
    const li = h(
      'li',
      {
        class: cx('dc-layers__item', row.hidden && 'dc-layers__item--hidden'),
        dataset: { row: row.id },
        on: { contextmenu: (e) => this.openMenu(e, row, name) },
      },
      grip,
      h('span', { class: 'dc-layers__bar', style: { background: rowColors(version, row).line } }),
      h(
        'span',
        { class: 'dc-layers__text' },
        name,
        h('span', { class: 'dc-layers__sub' }, summary(row, names)),
      ),
      h(
        'button',
        {
          class: cx('dc-layers__btn', 'dc-layers__btn--hide', row.hidden && 'dc-layers__btn--off'),
          attrs: {
            type: 'button',
            'aria-label': hideLabel,
            title: hideLabel,
            'aria-pressed': String(row.hidden),
          },
          on: { click: () => this.run(new SetRowFlag(row.id, 'hidden', !row.hidden)) },
        },
        icon(sound ? (row.hidden ? 'volumeOff' : 'volume') : row.hidden ? 'eyeOff' : 'eye', 15),
      ),
      h(
        'button',
        {
          class: cx('dc-layers__btn', 'dc-layers__btn--lock', row.locked && 'dc-layers__btn--on'),
          attrs: {
            type: 'button',
            'aria-label': `${row.locked ? 'Unlock' : 'Lock'} ${row.name}`,
            title: row.locked ? 'Locked: edits are blocked' : 'Lock against edits',
            'aria-pressed': String(row.locked),
          },
          on: { click: () => this.run(new SetRowFlag(row.id, 'locked', !row.locked)) },
        },
        icon('lock', 14),
      ),
      this.deleteButton(row, version),
    );
    return li;
  }

  private deleteButton(row: Row, version: Version): HTMLButtonElement {
    const lastVideo = row.kind === 'video' && version.rows.filter((r) => r.kind === 'video').length === 1;
    const label = `Delete ${row.name}`;
    return h(
      'button',
      {
        class: 'dc-layers__btn dc-layers__btn--delete',
        attrs: {
          type: 'button',
          'aria-label': label,
          title: row.locked ? 'Unlock it to delete' : lastVideo ? 'The last video row stays' : label,
          disabled: row.locked || lastVideo,
        },
        on: { click: () => void this.ctx.edit.deleteRow(row.id) },
      },
      icon('trash', 14),
    );
  }

  private addButton(kind: RowKind, label: string): HTMLButtonElement {
    return h(
      'button',
      {
        class: 'dc-layers__add-btn',
        attrs: { type: 'button' },
        on: { click: () => this.run(new AddRow(kind)) },
      },
      label,
    );
  }

  /* Drag to reorder */

  private startDrag(event: PointerEvent, row: Row, grip: HTMLElement): void {
    if (event.button !== 0) return;
    const section = grip.closest<HTMLElement>('.dc-layers__list');
    if (!section) return;
    event.preventDefault();
    grip.setPointerCapture?.(event.pointerId);
    this.drag = { rowId: row.id, section, position: -1 };
    grip.closest('.dc-layers__item')?.classList.add('dc-layers__item--dragging');
    const move = (e: PointerEvent): void => this.dragTo(e.clientY);
    const end = (): void => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', end);
      grip.removeEventListener('pointercancel', end);
      this.finishDrag(row);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
  }

  private others(): HTMLElement[] {
    if (!this.drag) return [];
    const { section, rowId } = this.drag;
    return Array.from(section.querySelectorAll<HTMLElement>('.dc-layers__item')).filter(
      (el) => el.dataset['row'] !== rowId,
    );
  }

  private dragTo(clientY: number): void {
    if (!this.drag) return;
    const others = this.others();
    let position = others.length;
    for (let i = 0; i < others.length; i += 1) {
      const rect = others[i]!.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) {
        position = i;
        break;
      }
    }
    this.drag.position = position;
    others.forEach((el, i) => {
      el.classList.toggle('dc-layers__item--drop-before', i === position);
      el.classList.toggle(
        'dc-layers__item--drop-after',
        position === others.length && i === others.length - 1,
      );
    });
  }

  private finishDrag(row: Row): void {
    const drag = this.drag;
    this.drag = null;
    if (!drag || drag.position < 0) {
      this.draw(activeVersion(this.ctx.store.get().project), this.ctx.store.get().project.media);
      return;
    }
    const version = activeVersion(this.ctx.store.get().project);
    const pictures = version.rows.filter((r) => r.kind !== 'sound' && r.id !== row.id).length;
    const target = row.kind === 'sound' ? pictures + drag.position : drag.position;
    const before = version.rows;
    this.run(new MoveRowTo(row.id, target));
    // Nothing moved: redraw anyway to clear the drag marks.
    if (activeVersion(this.ctx.store.get().project).rows === before)
      this.draw(version, this.ctx.store.get().project.media);
  }

  /* Rename and delete */

  private openMenu(event: MouseEvent, row: Row, name: HTMLElement): void {
    event.preventDefault();
    this.closeMenu();
    const box = this.body.getBoundingClientRect();
    const item = (label: string, onClick: () => void, danger = false): HTMLButtonElement =>
      h(
        'button',
        {
          class: cx('dc-layers__menu-item', danger && 'dc-layers__menu-item--danger'),
          attrs: { type: 'button', role: 'menuitem' },
          on: {
            click: () => {
              this.closeMenu();
              onClick();
            },
          },
        },
        label,
      );
    this.menu = h(
      'div',
      {
        class: 'dc-layers__menu',
        attrs: { role: 'menu', 'aria-label': `${row.name} options` },
        style: { left: `${event.clientX - box.left}px`, top: `${event.clientY - box.top}px` },
        on: { keydown: (e) => e.key === 'Escape' && (e.stopPropagation(), this.closeMenu()) },
      },
      item('Rename', () => this.rename(row, name)),
      item('Delete row', () => this.run(new RemoveRow(row.id)), true),
    );
    this.body.append(this.menu);
    this.menu.querySelector('button')?.focus();
  }

  private closeMenu(): void {
    this.menu?.remove();
    this.menu = null;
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
      if (save && value && value !== row.name) this.run(new RenameRow(row.id, value));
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

/** What's on a row, in a few words: "camera.mp4", "Recording_1, Recording_2", "Ep. 12 · Outro". */
export function summary(row: Row, names: Map<string, string>): string {
  if (row.kind === 'text') {
    const texts = row.clips.map((c) => c.text).filter((t): t is string => Boolean(t));
    return texts.length > 0 ? texts.join(' · ') : 'Empty';
  }
  const files = [
    ...new Set(row.clips.map((c) => (c.mediaId ? names.get(c.mediaId) : undefined)).filter(Boolean)),
  ] as string[];
  if (files.length === 0) return 'Empty';
  if (files.length === 1) return files[0]!;
  return files.map((f) => f.replace(/\.[^.]+$/, '')).join(', ');
}

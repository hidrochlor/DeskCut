import { cleanBoard } from '@shared/board/board';
import type { BoardPicture, ProjectBoard } from '@shared/types/project';
import { h } from '../core/dom';
import type { AppContext } from '../state/AppContext';
import type { BoardFields } from './BoardFields';
import { shrinkImage } from './shrinkImage';

const TONES = 3;

/** References: picture tiles and note or link tiles, then a tile that takes a drop or a paste. */
export class ReferencesCard {
  constructor(
    private readonly ctx: AppContext,
    private readonly fields: BoardFields,
  ) {}

  build(board: ProjectBoard): HTMLElement {
    return h(
      'section',
      { class: 'dc-board__card' },
      h('span', { class: 'dc-board__label' }, 'REFERENCES · WHAT IT SHOULD FEEL LIKE'),
      h(
        'div',
        { class: 'dc-board__tiles' },
        ...(board.pictures ?? []).map((p, i) => this.picture(p, i)),
        ...(board.refs ?? []).map((r, i) => this.note(r, i)),
        this.dropTile(),
      ),
    );
  }

  private picture(picture: BoardPicture, index: number): HTMLElement {
    return h(
      'div',
      { class: 'dc-board__ref' },
      h('img', { class: 'dc-board__ref-box', attrs: { src: picture.data, alt: picture.note } }),
      h(
        'div',
        { class: 'dc-board__tools' },
        this.fields.remove('Remove this picture', () => this.pictures((list) => list.splice(index, 1))),
      ),
      this.fields.input(
        picture.note,
        'What you like about it',
        (note) => this.pictures((list) => (list[index] = { ...list[index]!, note })),
        `pictures-${index}`,
      ),
    );
  }

  private note(text: string, index: number): HTMLElement {
    const area = this.fields.area(text, 'A note or a link', (v) => this.refs((list) => (list[index] = v)));
    area.classList.add('dc-board__ref-box', `dc-board__ref-box--${index % TONES}`);
    return h(
      'div',
      { class: 'dc-board__ref' },
      area,
      h(
        'div',
        { class: 'dc-board__tools' },
        this.fields.remove('Remove this reference', () => this.refs((list) => list.splice(index, 1))),
      ),
    );
  }

  private dropTile(): HTMLElement {
    const text = this.fields.input(
      '',
      'Paste a link or a note',
      (v) => {
        if (v.trim()) this.refs((list) => list.push(v));
      },
      'ref-new',
    );
    const file = h('input', {
      attrs: { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Choose a picture' },
      on: { change: () => void this.addPictures(Array.from(file.files ?? [])) },
    });
    return h(
      'div',
      {
        class: 'dc-board__drop',
        on: {
          dragover: (e) => e.preventDefault(),
          drop: (e) => {
            // Marks the drop as taken, so it isn't imported as footage too.
            e.preventDefault();
            void this.addPictures(Array.from(e.dataTransfer?.files ?? []));
          },
          paste: (e) => {
            const files = Array.from(e.clipboardData?.files ?? []);
            if (files.length === 0) return;
            e.preventDefault();
            void this.addPictures(files);
          },
        },
      },
      h('span', {}, 'Drop an image or paste a link'),
      h(
        'button',
        { class: 'dc-board__ghost', attrs: { type: 'button' }, on: { click: () => file.click() } },
        'Choose image',
      ),
      text,
      file,
    );
  }

  private async addPictures(files: File[]): Promise<void> {
    for (const file of files.filter((f) => f.type.startsWith('image/'))) {
      try {
        const data = await shrinkImage(file);
        this.pictures((list) => list.push({ data, note: file.name.replace(/\.[^.]+$/, '') }));
      } catch {
        this.ctx.actions.notify(`Couldn’t read ${file.name}.`);
      }
    }
  }

  private refs(change: (list: string[]) => unknown): void {
    const list = [...(cleanBoard(this.ctx.store.get().project.board).refs ?? [])];
    change(list);
    this.ctx.actions.editBoard({ refs: list });
  }

  private pictures(change: (list: BoardPicture[]) => unknown): void {
    const list = [...(cleanBoard(this.ctx.store.get().project.board).pictures ?? [])];
    change(list);
    this.ctx.actions.editBoard({ pictures: list });
  }
}

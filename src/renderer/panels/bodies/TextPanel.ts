import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import type { TextKind } from '@shared/style/brandKit';
import type { Clip, Row } from '@shared/types/project';
import { Component } from '../../core/Component';
import { cx, h } from '../../core/dom';
import { icon } from '../../core/icons';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import { AutoCaptions } from './AutoCaptions';
import './TextPanel.css';

const KIND_LABEL: Record<TextKind, string> = { title: 'Title', caption: 'Caption', callout: 'Callout' };
const ADD: ReadonlyArray<[TextKind, string]> = [
  ['title', '+ Title'],
  ['caption', '+ Caption'],
  ['callout', '+ Callout'],
];

/**
 * Text (screen 14): the text on the canvas. Every text item in this version, in time order
 * (click to jump there and select it, double-click to edit it), buttons to add more at the
 * playhead, and auto captions. How text looks (fonts, sizes, colours) lives in Style.
 */
export class TextPanel extends Component {
  private readonly list = h('ul', { class: 'dc-textp__list' });

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    const style = h(
      'button',
      {
        class: 'dc-clip__link',
        attrs: { type: 'button' },
        on: { click: () => this.ctx.actions.openPanel('style') },
      },
      'Style',
    );
    return h(
      'div',
      { class: 'dc-textp' },
      h('div', { class: 'dc-textp__label' }, 'ON THE CANVAS'),
      this.list,
      h(
        'div',
        { class: 'dc-textp__add' },
        ...ADD.map(([kind, label], i) =>
          h(
            'button',
            {
              class: cx('dc-textp__add-btn', i === 0 && 'dc-text__add'),
              attrs: { type: 'button', title: `Add ${KIND_LABEL[kind].toLowerCase()} at playhead` },
              on: { click: () => this.ctx.style.addTextAtPlayhead(kind, { edit: false }) },
            },
            label,
          ),
        ),
      ),
      h('div', { class: 'dc-textp__label dc-textp__label--line' }, 'AUTO CAPTIONS'),
      h('div', { class: 'dc-textp__auto' }),
      h(
        'p',
        { class: 'dc-textp__hint' },
        'Fonts, sizes and colours are in ',
        style,
        '. Drag text on the frame to move it.',
      ),
    );
  }

  protected override onMount(): void {
    const auto = this.el.querySelector('.dc-textp__auto');
    if (auto) this.child(new AutoCaptions(this.ctx), auto);
    this.own(
      this.ctx.store.select(
        (s) => ({ version: activeVersion(s.project), selected: s.editor.selectedClipIds }),
        () => this.drawList(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private drawList(state: Readonly<AppState>): void {
    const version = activeVersion(state.project);
    const items: Array<{ clip: Clip; row: Row }> = version.rows
      .filter((r) => r.kind === 'text')
      .flatMap((row) => row.clips.filter((c) => c.text !== undefined).map((clip) => ({ clip, row })))
      .sort((a, b) => a.clip.startSec - b.clip.startSec);
    if (items.length === 0) {
      this.list.replaceChildren(
        h('li', { class: 'dc-textp__empty' }, 'No text yet. Add a title, a caption or a callout below.'),
      );
      return;
    }
    const selected = new Set(state.editor.selectedClipIds);
    this.list.replaceChildren(
      ...items.map(({ clip, row }) => {
        const words = (clip.text ?? '').replace(/\*/g, '').trim() || 'Empty text';
        const kind = clip.textKind ?? 'title';
        return h(
          'li',
          {
            class: cx(
              'dc-textp__item',
              selected.has(clip.id) && 'dc-textp__item--on',
              row.hidden && 'dc-textp__item--hidden',
            ),
            attrs: { tabindex: 0, title: `${KIND_LABEL[kind]} · double-click to edit` },
            dataset: { clip: clip.id },
            on: {
              click: () => this.pick(clip),
              dblclick: () => this.ctx.actions.selectClips([clip.id], { openPanel: true }),
              keydown: (e) => {
                if (e.key === 'Enter') this.ctx.actions.selectClips([clip.id], { openPanel: true });
              },
            },
          },
          h('span', { class: cx('dc-textp__kind', `dc-textp__kind--${kind}`) }, icon('text', 12)),
          h('span', { class: 'dc-textp__words' }, words),
          h('span', { class: 'dc-textp__time' }, formatTime(clip.startSec)),
          h(
            'button',
            {
              class: 'dc-textp__delete',
              attrs: {
                type: 'button',
                'aria-label': `Delete ${words}`,
                title: row.locked ? `${row.name} is locked` : 'Delete this text',
                disabled: row.locked,
              },
              on: {
                click: (e) => {
                  // Not also a click or Enter on the item itself.
                  e.stopPropagation();
                  this.ctx.edit.deleteClip(clip.id);
                },
                dblclick: (e) => e.stopPropagation(),
                keydown: (e) => e.stopPropagation(),
              },
            },
            icon('trash', 13),
          ),
        );
      }),
    );
  }

  /** Jumps to the text and selects it (shown on the frame, ready to drag). */
  private pick(clip: Clip): void {
    this.ctx.playback.seek(clip.startSec + 0.01);
    this.ctx.actions.selectClips([clip.id]);
  }
}

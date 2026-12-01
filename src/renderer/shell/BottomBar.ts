import { activeVersion } from '@shared/project/createProject';
import type { AspectRatio } from '@shared/types/project';
import { Component } from '../core/Component';
import { cx, h } from '../core/dom';
import { icon, type IconName } from '../core/icons';
import type { AppContext } from '../state/AppContext';
import './BottomBar.css';

const SHAPES: ReadonlyArray<{ aspect: AspectRatio; icon: IconName; label: string }> = [
  { aspect: '16:9', icon: 'landscape', label: 'Landscape 16:9' },
  { aspect: '9:16', icon: 'portrait', label: 'Vertical 9:16' },
  { aspect: '1:1', icon: 'square', label: 'Square 1:1' },
];

const INSERT_TOOLS: ReadonlyArray<{ icon: IconName; label: string }> = [
  { icon: 'scissors', label: 'Split at playhead' },
  { icon: 'text', label: 'Add text' },
  { icon: 'image', label: 'Add image' },
  { icon: 'diamond', label: 'Add transition' },
  { icon: 'pip', label: 'Picture in picture' },
];

/** Bottom bar: video shape, insert tools, undo/redo, save state. */
export class BottomBar extends Component {
  private readonly shapeButtons = new Map<AspectRatio, HTMLButtonElement>();

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    const shapes = SHAPES.map((s) => {
      const btn = h(
        'button',
        {
          class: 'dc-bottombar__btn',
          attrs: { type: 'button', 'aria-label': s.label, title: s.label, 'aria-pressed': 'false' },
          on: { click: () => this.ctx.actions.setAspect(s.aspect) },
        },
        icon(s.icon, 16),
      );
      this.shapeButtons.set(s.aspect, btn);
      return btn;
    });

    const tools = INSERT_TOOLS.map((t) =>
      h(
        'button',
        {
          class: 'dc-bottombar__btn',
          attrs: {
            type: 'button',
            'aria-label': t.label,
            title: `${t.label} · arrives in P2`,
            disabled: true,
          },
        },
        icon(t.icon, 16),
      ),
    );

    return h(
      'div',
      { class: 'dc-bottombar' },
      h(
        'div',
        { class: 'dc-bottombar__group', attrs: { role: 'group', 'aria-label': 'Video shape' } },
        ...shapes,
      ),
      h('div', { class: 'dc-bottombar__spacer' }),
      h('div', { class: 'dc-bottombar__group', attrs: { role: 'group', 'aria-label': 'Insert' } }, ...tools),
      h('div', { class: 'dc-bottombar__spacer' }),
      this.plainButton('undo', 'Undo'),
      this.plainButton('redo', 'Redo'),
      h('span', { class: 'dc-label' }, 'Draft · not saved'),
    );
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => activeVersion(s.project).aspect,
        (aspect) => {
          for (const [value, btn] of this.shapeButtons) {
            const on = value === aspect;
            btn.className = cx('dc-bottombar__btn', on && 'dc-bottombar__btn--on');
            btn.setAttribute('aria-pressed', String(on));
          }
        },
      ),
    );
  }

  private plainButton(name: IconName, label: string): HTMLButtonElement {
    return h(
      'button',
      {
        class: 'dc-bottombar__plain',
        attrs: { type: 'button', 'aria-label': label, title: label, disabled: true },
      },
      icon(name, 16),
    );
  }
}

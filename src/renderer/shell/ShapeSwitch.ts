import { activeVersion } from '@shared/project/createProject';
import type { AspectRatio } from '@shared/types/project';
import { Component } from '../core/Component';
import { cx, h } from '../core/dom';
import { icon, type IconName } from '../core/icons';
import type { AppContext } from '../state/AppContext';

const SHAPES: ReadonlyArray<{ aspect: AspectRatio; icon: IconName; label: string }> = [
  { aspect: '16:9', icon: 'landscape', label: 'Landscape 16:9' },
  { aspect: '9:16', icon: 'portrait', label: 'Vertical 9:16' },
  { aspect: '1:1', icon: 'square', label: 'Square 1:1' },
];

/** The video's shape (16:9 / 9:16 / 1:1) as three small icon buttons in the top bar. */
export class ShapeSwitch extends Component {
  private readonly buttons = new Map<AspectRatio, HTMLButtonElement>();

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    return h(
      'div',
      { class: 'dc-shape', attrs: { role: 'group', 'aria-label': 'Video shape' } },
      ...SHAPES.map((s) => {
        const btn = h(
          'button',
          {
            class: 'dc-shape__btn',
            attrs: { type: 'button', 'aria-label': s.label, title: s.label, 'aria-pressed': 'false' },
            dataset: { aspect: s.aspect },
            on: { click: () => this.ctx.versions.goToShape(s.aspect) },
          },
          icon(s.icon, 13),
        );
        this.buttons.set(s.aspect, btn);
        return btn;
      }),
    );
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => activeVersion(s.project).aspect,
        (aspect) => {
          for (const [value, btn] of this.buttons) {
            const on = value === aspect;
            btn.className = cx('dc-shape__btn', on && 'dc-shape__btn--on');
            btn.setAttribute('aria-pressed', String(on));
          }
        },
      ),
    );
  }
}

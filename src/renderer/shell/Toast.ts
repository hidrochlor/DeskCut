import { Component } from '../core/Component';
import { h } from '../core/dom';
import type { AppContext } from '../state/AppContext';
import './Toast.css';

const SHOW_MS = 3200;

/** Short message at the bottom of the work area, e.g. why an edit couldn't happen. */
export class Toast extends Component {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    return h('div', { class: 'dc-toast', attrs: { role: 'status', 'aria-live': 'polite', hidden: true } });
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => s.editor.notice,
        (notice) => this.show(notice),
      ),
    );
    this.own(() => {
      if (this.timer) clearTimeout(this.timer);
    });
  }

  private show(notice: string | null): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.el.hidden = notice === null;
    this.el.textContent = notice ?? '';
    if (notice !== null) this.timer = setTimeout(() => this.ctx.actions.clearNotice(), SHOW_MS);
  }
}

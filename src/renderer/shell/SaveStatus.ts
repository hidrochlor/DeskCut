import { Component } from '../core/Component';
import { h } from '../core/dom';
import { shallowEqual } from '../core/Store';
import type { AppContext } from '../state/AppContext';
import type { SaveState } from '../state/AppState';

/**
 * A small dot next to the project name: green saved, yellow edited or saving, red failed,
 * grey for a draft that isn't saved anywhere. The tooltip says which; clicking saves now.
 */
export class SaveStatus extends Component<HTMLButtonElement> {
  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLButtonElement {
    return h('button', {
      class: 'dc-save',
      attrs: { type: 'button' },
      on: { click: () => void this.ctx.session.saveNow() },
    });
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({ save: s.session.save, folder: s.session.folder, error: s.session.saveError }),
        ({ save, folder, error }) => this.show(save, folder, error),
        shallowEqual,
      ),
    );
  }

  private show(save: SaveState, folder: string | null, error: string | null): void {
    const [text, detail] = !folder
      ? ['Draft, not saved', 'This project only lives in this window.']
      : save === 'saved'
        ? ['Saved', `Saved in ${folder}`]
        : save === 'saving'
          ? ['Saving…', `Saving to ${folder}`]
          : save === 'failed'
            ? ["Couldn't save. Click to retry", error ?? 'Saving failed.']
            : ['Edited', 'Saves by itself in a moment (Ctrl+S saves now).'];
    const el = this.el;
    el.setAttribute('aria-label', text);
    el.title = `${text} · ${detail}`;
    el.dataset['state'] = folder ? save : 'draft';
    el.disabled = !folder;
  }
}

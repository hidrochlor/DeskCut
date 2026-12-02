import { activeVersion } from '@shared/project/createProject';
import { SetClipTransform } from '@shared/commands/clipCommands';
import { findClip } from '@shared/timeline/timeline';
import { CORNER_TRANSFORM } from '@shared/timeline/geometry';
import type { AspectRatio } from '@shared/types/project';
import { Component } from '../core/Component';
import { cx, h } from '../core/dom';
import { icon, type IconName } from '../core/icons';
import { shallowEqual } from '../core/Store';
import type { AppContext } from '../state/AppContext';
import type { SaveState } from '../state/AppState';
import { anchorOf } from './anchor';
import './BottomBar.css';

const SHAPES: ReadonlyArray<{ aspect: AspectRatio; icon: IconName; label: string }> = [
  { aspect: '16:9', icon: 'landscape', label: 'Landscape 16:9' },
  { aspect: '9:16', icon: 'portrait', label: 'Vertical 9:16' },
  { aspect: '1:1', icon: 'square', label: 'Square 1:1' },
];

type ToolId = 'split' | 'text' | 'image' | 'transition' | 'pip';

const INSERT_TOOLS: ReadonlyArray<{ id: ToolId; icon: IconName; label: string; later?: string }> = [
  { id: 'split', icon: 'scissors', label: 'Split at playhead (S)' },
  { id: 'text', icon: 'text', label: 'Add text at the playhead (T)' },
  { id: 'image', icon: 'image', label: 'Add a video or image from Media' },
  { id: 'transition', icon: 'diamond', label: 'Add transition to the selected clip' },
  { id: 'pip', icon: 'pip', label: 'Picture in picture: move the selected clip to the corner' },
];

/** Bottom bar: video shape, insert tools, undo/redo, save state. Tools for later phases stay visible but disabled. */
export class BottomBar extends Component {
  private readonly shapeButtons = new Map<AspectRatio, HTMLButtonElement>();
  private readonly toolButtons = new Map<ToolId, HTMLButtonElement>();
  private undoButton: HTMLButtonElement | null = null;
  private readonly saveLabel = h('button', {
    class: 'dc-bottombar__save',
    attrs: { type: 'button' },
    on: { click: () => void this.ctx.session.saveNow() },
  });
  private redoButton: HTMLButtonElement | null = null;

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
          on: { click: () => this.ctx.versions.goToShape(s.aspect) },
        },
        icon(s.icon, 16),
      );
      this.shapeButtons.set(s.aspect, btn);
      return btn;
    });

    const tools = INSERT_TOOLS.map((t) => {
      const title = t.later ? `${t.label} · arrives in ${t.later}` : t.label;
      const btn = h(
        'button',
        {
          class: 'dc-bottombar__btn',
          attrs: { type: 'button', 'aria-label': t.label, title, disabled: true },
          on: { click: () => this.runTool(t.id, btn) },
        },
        icon(t.icon, 16),
      );
      this.toolButtons.set(t.id, btn);
      return btn;
    });
    this.undoButton = this.plainButton('undo', 'Undo', () => this.ctx.actions.undo());
    this.redoButton = this.plainButton('redo', 'Redo', () => this.ctx.actions.redo());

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
      this.undoButton,
      this.redoButton,
      this.saveLabel,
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
    this.own(this.ctx.store.subscribe(() => this.refreshTools()));
    this.own(
      this.ctx.store.select(
        (s) => ({ save: s.session.save, folder: s.session.folder, error: s.session.saveError }),
        ({ save, folder, error }) => this.showSave(save, folder, error),
        shallowEqual,
      ),
    );
    this.refreshTools();
  }

  private refreshTools(): void {
    const state = this.ctx.store.get();
    const version = activeVersion(state.project);
    const set = (id: ToolId, enabled: boolean): void => {
      const btn = this.toolButtons.get(id);
      if (btn) btn.disabled = !enabled;
    };
    set('split', this.ctx.edit.canSplit());
    set('image', true);
    set('text', true);
    const ids = state.editor.selectedClipIds;
    const found = ids.length === 1 ? findClip(version, ids[0]!) : null;
    set('transition', found !== null && found.row.kind === 'video' && found.clip.text === undefined);
    set('pip', found !== null && found.row.kind === 'video' && !found.row.locked);

    const { past, future } = state.history;
    const lastDone = past[past.length - 1];
    const nextRedo = future[future.length - 1];
    this.describe(
      this.undoButton,
      lastDone ? `Undo ${lastDone.label.toLowerCase()} (Ctrl+Z)` : 'Nothing to undo',
    );
    this.describe(
      this.redoButton,
      nextRedo ? `Redo ${nextRedo.label.toLowerCase()} (Ctrl+Shift+Z)` : 'Nothing to redo',
    );
    if (this.undoButton) this.undoButton.disabled = !lastDone;
    if (this.redoButton) this.redoButton.disabled = !nextRedo;
  }

  private showSave(save: SaveState, folder: string | null, error: string | null): void {
    const [text, title] = !folder
      ? ['DRAFT · NOT SAVED', 'This project only lives in this window.']
      : save === 'saved'
        ? ['SAVED', `Saved in ${folder}`]
        : save === 'saving'
          ? ['SAVING…', `Saving to ${folder}`]
          : save === 'failed'
            ? ["COULDN'T SAVE · RETRY", error ?? 'Saving failed.']
            : ['EDITED', 'Saves by itself in a moment (Ctrl+S saves now).'];
    this.saveLabel.textContent = text;
    this.saveLabel.title = title;
    this.saveLabel.dataset['state'] = folder ? save : 'draft';
    this.saveLabel.disabled = !folder;
  }

  private describe(btn: HTMLButtonElement | null, text: string): void {
    if (!btn || btn.title === text) return;
    btn.title = text;
    btn.setAttribute('aria-label', text);
  }

  private runTool(id: ToolId, button: HTMLButtonElement): void {
    if (id === 'split') this.ctx.edit.splitAtPlayhead();
    if (id === 'text') this.ctx.style.addTextAtPlayhead();
    if (id === 'image') this.ctx.actions.openPanel('media', anchorOf(button));
    if (id === 'transition') this.ctx.actions.openPanel('transitions', anchorOf(button));
    if (id === 'pip') {
      const clipId = this.ctx.store.get().editor.selectedClipIds[0];
      if (clipId) this.ctx.actions.execute(new SetClipTransform(clipId, CORNER_TRANSFORM));
    }
  }

  private plainButton(name: IconName, label: string, onClick: () => void): HTMLButtonElement {
    return h(
      'button',
      {
        class: 'dc-bottombar__plain',
        attrs: { type: 'button', 'aria-label': label, title: label, disabled: true },
        on: { click: onClick },
      },
      icon(name, 16),
    );
  }
}

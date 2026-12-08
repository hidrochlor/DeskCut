import { activeVersion } from '@shared/project/createProject';
import { SetClipTransform } from '@shared/commands/clipCommands';
import { findClip } from '@shared/timeline/timeline';
import { CORNER_TRANSFORM } from '@shared/timeline/geometry';
import { Component } from '../core/Component';
import { h } from '../core/dom';
import { icon, type IconName } from '../core/icons';
import type { AppContext } from '../state/AppContext';
import { anchorOf } from '../shell/anchor';
import { isPanelShown } from '../state/AppState';
import { HISTORY_PANEL_ID } from '../panels/bodies/HistoryPanel';

type ToolId =
  | 'split'
  | 'duplicate'
  | 'text'
  | 'image'
  | 'transition'
  | 'pip'
  | 'keyframe'
  | 'recipe'
  | 'undo'
  | 'redo'
  | 'history'
  | 'fit';

const TOOLS: ReadonlyArray<{ id: ToolId; icon: IconName; label: string } | 'divider'> = [
  { id: 'split', icon: 'scissors', label: 'Split at playhead (S)' },
  { id: 'duplicate', icon: 'copy', label: 'Duplicate to a new row above (D)' },
  { id: 'text', icon: 'text', label: 'Add text at the playhead (T)' },
  { id: 'image', icon: 'image', label: 'Add a video or image from Media' },
  { id: 'transition', icon: 'diamond', label: 'Add transition to the selected clip' },
  { id: 'pip', icon: 'pip', label: 'Picture in picture: move the selected clip to the corner' },
  { id: 'keyframe', icon: 'keyframe', label: 'Add a keyframe at the playhead (K)' },
  { id: 'recipe', icon: 'recipe', label: 'Recipes' },
  'divider',
  { id: 'undo', icon: 'undo', label: 'Undo' },
  { id: 'redo', icon: 'redo', label: 'Redo' },
  { id: 'history', icon: 'clock', label: 'History (H)' },
  'divider',
  { id: 'fit', icon: 'fit', label: 'Fit the whole video' },
];

/** The timeline's tool row: insert tools, undo/redo and fit, as small icon buttons. */
export class TimelineTools extends Component {
  private readonly buttons = new Map<ToolId, HTMLButtonElement>();

  constructor(
    private readonly ctx: AppContext,
    private readonly onFit: () => void,
  ) {
    super();
  }

  protected render(): HTMLElement {
    return h(
      'div',
      { class: 'dc-tl__tools', attrs: { role: 'toolbar', 'aria-label': 'Timeline tools' } },
      ...TOOLS.map((t) => {
        if (t === 'divider')
          return h('span', { class: 'dc-tl__tools-divider', attrs: { 'aria-hidden': 'true' } });
        const btn = h(
          'button',
          {
            class: 'dc-tl__tool',
            attrs: { type: 'button', 'aria-label': t.label, title: t.label },
            dataset: { tool: t.id },
            on: { click: () => this.run(t.id, btn) },
          },
          icon(t.icon, 13),
        );
        this.buttons.set(t.id, btn);
        return btn;
      }),
    );
  }

  protected override onMount(): void {
    this.own(this.ctx.store.subscribe(() => this.refresh()));
    this.refresh();
  }

  private refresh(): void {
    const state = this.ctx.store.get();
    const version = activeVersion(state.project);
    const ids = state.editor.selectedClipIds;
    const found = ids.length === 1 ? findClip(version, ids[0]!) : null;
    const { past, future } = state.history;
    const lastDone = past[past.length - 1];
    const nextRedo = future[future.length - 1];

    this.enable('split', this.ctx.edit.canSplit());
    this.enable('duplicate', found !== null && !found.row.locked);
    this.enable('transition', found !== null && found.row.kind === 'video' && found.clip.text === undefined);
    this.enable('pip', found !== null && found.row.kind === 'video' && !found.row.locked);
    const key = this.ctx.edit.keyframeTarget();
    this.enable('keyframe', key !== null);
    this.describe(
      'keyframe',
      key?.key
        ? 'Remove the keyframe at the playhead (K)'
        : key
          ? 'Add a keyframe at the playhead (K): then drag or resize on the frame'
          : 'Keyframes: select a picture or text clip and put the playhead on it',
    );
    this.buttons.get('keyframe')?.classList.toggle('dc-tl__tool--on', Boolean(key?.key));
    this.describe('history', `History: ${past.length} step${past.length === 1 ? '' : 's'} (H)`);
    this.buttons
      .get('history')
      ?.classList.toggle('dc-tl__tool--on', isPanelShown(state.ui, HISTORY_PANEL_ID));
    this.enable('undo', Boolean(lastDone));
    this.enable('redo', Boolean(nextRedo));
    this.describe('undo', lastDone ? `Undo ${lastDone.label.toLowerCase()} (Ctrl+Z)` : 'Nothing to undo');
    this.describe(
      'redo',
      nextRedo ? `Redo ${nextRedo.label.toLowerCase()} (Ctrl+Shift+Z)` : 'Nothing to redo',
    );
  }

  private enable(id: ToolId, on: boolean): void {
    const btn = this.buttons.get(id);
    if (btn) btn.disabled = !on;
  }

  private describe(id: ToolId, text: string): void {
    const btn = this.buttons.get(id);
    if (!btn || btn.title === text) return;
    btn.title = text;
    btn.setAttribute('aria-label', text);
  }

  private run(id: ToolId, button: HTMLButtonElement): void {
    const { actions, edit, style, store } = this.ctx;
    if (id === 'split') edit.splitAtPlayhead();
    if (id === 'text') style.addTextAtPlayhead();
    if (id === 'image') actions.openPanel('media', anchorOf(button));
    if (id === 'transition') actions.openPanel('transitions', anchorOf(button));
    if (id === 'undo') actions.undo();
    if (id === 'redo') actions.redo();
    if (id === 'fit') this.onFit();
    if (id === 'history') actions.togglePanel(HISTORY_PANEL_ID, anchorOf(button));
    if (id === 'keyframe') edit.toggleKeyframe();
    if (id === 'duplicate') edit.duplicateSelected();
    if (id === 'recipe') actions.openPanel('transitions', anchorOf(button));
    if (id === 'pip') {
      const clipId = store.get().editor.selectedClipIds[0];
      if (clipId) actions.execute(new SetClipTransform(clipId, CORNER_TRANSFORM));
    }
  }
}

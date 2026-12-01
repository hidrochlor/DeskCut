import { SetClipTransform, SetClipVolume } from '@shared/commands/clipCommands';
import { SetRowFlag } from '@shared/commands/rowCommands';
import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import { CORNER_TRANSFORM, pictureBox, snapPosition } from '@shared/timeline/geometry';
import { clipDuration, DEFAULT_TRANSFORM, findClip, transformOf } from '@shared/timeline/timeline';
import type { Clip, ClipTransform, MediaItem, Row } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { icon } from '../../core/icons';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import './ClipPanel.css';

interface Selected {
  clip: Clip;
  row: Row;
  media: MediaItem | undefined;
}

/** Ready-made layouts. Corner = small picture in the bottom-right, like a facecam. */
const LAYOUTS: ReadonlyArray<{ id: string; label: string; transform: ClipTransform }> = [
  { id: 'full', label: 'Full', transform: DEFAULT_TRANSFORM },
  { id: 'corner', label: 'Corner', transform: CORNER_TRANSFORM },
];

/**
 * Settings for the selected clip: size and position (pictures), volume (sound),
 * plus split and delete. Common controls are visible; the rest sit under "More".
 *
 * Built once per selected clip and then only updated, so a slider being dragged is never replaced.
 */
export class ClipPanel extends Component {
  private body!: HTMLElement;
  private builtFor = '';
  private sizeInput: HTMLInputElement | null = null;
  private sizeValue: HTMLElement | null = null;
  private volumeInput: HTMLInputElement | null = null;
  private volumeValue: HTMLElement | null = null;
  private timing: HTMLElement | null = null;
  private gridButtons: HTMLButtonElement[] = [];

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-clip' });
    return this.body;
  }

  protected override onMount(): void {
    const update = (state: Readonly<AppState>): void => this.update(state);
    update(this.ctx.store.get());
    let last: unknown[] = [];
    this.own(
      this.ctx.store.subscribe((state) => {
        const key = [state.project, state.editor.selectedClipIds];
        if (key.every((v, i) => v === last[i])) return;
        last = key;
        update(state);
      }),
    );
  }

  private selected(state: Readonly<AppState>): Selected[] {
    const version = activeVersion(state.project);
    return state.editor.selectedClipIds.flatMap((id) => {
      const found = findClip(version, id);
      if (!found) return [];
      const media = state.project.media.find((m) => m.id === found.clip.mediaId);
      return [{ ...found, media }];
    });
  }

  private update(state: Readonly<AppState>): void {
    const selected = this.selected(state);
    const one = selected.length === 1 ? selected[0]! : null;
    const signature = one
      ? `${one.clip.id}|${one.row.id}|${one.row.locked}|${one.row.hidden}|${one.media?.id}|${one.media?.info?.hasAudio}`
      : `many:${selected.length}`;
    if (signature !== this.builtFor) {
      this.builtFor = signature;
      clear(this.body);
      this.sizeInput = this.volumeInput = null;
      this.gridButtons = [];
      if (one) this.build(one);
      else this.body.append(this.multiple(selected.length));
    }
    if (one) this.refresh(one, state);
  }

  private multiple(count: number): HTMLElement {
    if (count === 0) {
      return h('p', { class: 'dc-clip__empty' }, 'Click a clip on the timeline or in the preview.');
    }
    return h(
      'div',
      { class: 'dc-clip__section' },
      h('p', { class: 'dc-clip__empty' }, `${count} clips selected.`),
      this.footer(),
    );
  }

  private build(sel: Selected): void {
    const { clip, row, media } = sel;
    const picture = row.kind === 'video';
    const hasSound = row.kind === 'sound' || (media?.kind === 'video' && media.info?.hasAudio === true);
    const locked = row.locked;
    this.timing = h('span', { class: 'dc-clip__timing' });

    this.body.append(
      h(
        'div',
        { class: 'dc-clip__head' },
        h(
          'span',
          { class: 'dc-clip__name', attrs: { title: media?.path ?? '' } },
          media?.name ?? 'Missing file',
        ),
        h('span', { class: 'dc-clip__meta' }, row.name, ' · ', this.timing),
      ),
    );
    if (locked) {
      this.body.append(
        h(
          'p',
          { class: 'dc-clip__note' },
          icon('lock', 12),
          `"${row.name}" is locked. Unlock it in Layers to edit.`,
        ),
      );
    }

    if (picture) {
      this.sizeValue = h('span', { class: 'dc-clip__value' });
      this.sizeInput = h('input', {
        class: 'dc-clip__range',
        attrs: { type: 'range', min: 5, max: 300, step: 1, disabled: locked, 'aria-label': 'Size' },
        on: {
          input: () =>
            this.setTransform(clip.id, { scale: Number(this.sizeInput?.value ?? 100) / 100 }, 'size'),
        },
      });
      const grid = h('div', {
        class: 'dc-clip__grid',
        attrs: { role: 'group', 'aria-label': 'Snap position' },
      });
      for (let i = 0; i < 9; i += 1) {
        const btn = h('button', {
          class: 'dc-clip__cell',
          attrs: { type: 'button', disabled: locked, 'aria-label': `Position ${i + 1} of 9` },
          on: { click: () => this.snapTo(clip.id, i) },
        });
        this.gridButtons.push(btn);
        grid.append(btn);
      }
      const chips = h(
        'div',
        { class: 'dc-clip__chips' },
        ...LAYOUTS.map((l) =>
          h(
            'button',
            {
              class: 'dc-clip__chip',
              attrs: { type: 'button', disabled: locked },
              on: { click: () => this.ctx.actions.execute(new SetClipTransform(clip.id, l.transform)) },
            },
            l.label,
          ),
        ),
        h(
          'button',
          {
            class: 'dc-clip__chip',
            attrs: { type: 'button', title: 'Hide or show the whole row' },
            on: { click: () => this.ctx.actions.execute(new SetRowFlag(row.id, 'hidden', !row.hidden)) },
          },
          row.hidden ? 'Show row' : 'Hide row',
        ),
      );
      this.body.append(
        section('Layout', chips),
        section('Size', h('div', { class: 'dc-clip__slider' }, this.sizeInput, this.sizeValue)),
        section('Snap to', grid),
      );
    }

    if (hasSound) {
      this.volumeValue = h('span', { class: 'dc-clip__value' });
      this.volumeInput = h('input', {
        class: 'dc-clip__range',
        attrs: { type: 'range', min: 0, max: 100, step: 1, disabled: locked, 'aria-label': 'Volume' },
        on: {
          input: () =>
            this.ctx.actions.execute(
              new SetClipVolume(clip.id, Number(this.volumeInput?.value ?? 100) / 100),
              {
                mergeKey: `volume:${clip.id}`,
              },
            ),
        },
      });
      this.body.append(
        section('Volume', h('div', { class: 'dc-clip__slider' }, this.volumeInput, this.volumeValue)),
      );
    }

    this.body.append(
      h(
        'details',
        { class: 'dc-clip__more' },
        h('summary', {}, 'More'),
        h('p', { class: 'dc-clip__soon' }, 'Speed, crop, fade in/out and colour arrive in later updates.'),
      ),
      this.footer(),
    );
  }

  private footer(): HTMLElement {
    return h(
      'div',
      { class: 'dc-clip__footer' },
      h(
        'button',
        {
          class: 'dc-clip__btn',
          attrs: { type: 'button', title: 'Split at playhead (S)' },
          on: { click: () => this.ctx.edit.splitAtPlayhead() },
        },
        icon('scissors', 14),
        'Split',
      ),
      h(
        'button',
        {
          class: 'dc-clip__btn dc-clip__btn--danger',
          attrs: { type: 'button', title: 'Delete (Del)' },
          on: { click: () => this.ctx.edit.deleteSelection() },
        },
        icon('trash', 14),
        'Delete',
      ),
    );
  }

  private refresh(sel: Selected, state: Readonly<AppState>): void {
    const { clip } = sel;
    this.timing?.replaceChildren(`${formatTime(clip.startSec)} · ${clipDuration(clip).toFixed(1)}s`);
    const t = transformOf(clip);
    const scale = Math.round(t.scale * 100);
    if (this.sizeInput && document.activeElement !== this.sizeInput) this.sizeInput.value = String(scale);
    this.sizeValue?.replaceChildren(`${scale}%`);
    const volume = Math.round(Math.min(1, clip.volume ?? 1) * 100);
    if (this.volumeInput && document.activeElement !== this.volumeInput)
      this.volumeInput.value = String(volume);
    this.volumeValue?.replaceChildren(`${volume}%`);

    if (this.gridButtons.length > 0) {
      const box = pictureBox(sel.media, activeVersion(state.project).aspect, t);
      this.gridButtons.forEach((btn, i) => {
        const p = snapPosition(i, box);
        const on = Math.abs(p.x - t.x) < 0.005 && Math.abs(p.y - t.y) < 0.005;
        btn.className = cx('dc-clip__cell', on && 'dc-clip__cell--on');
      });
    }
  }

  private setTransform(clipId: string, patch: Partial<ClipTransform>, mergeKey: string): void {
    const found = findClip(activeVersion(this.ctx.store.get().project), clipId);
    if (!found) return;
    this.ctx.actions.execute(new SetClipTransform(clipId, { ...transformOf(found.clip), ...patch }), {
      mergeKey: `${mergeKey}:${clipId}`,
    });
  }

  private snapTo(clipId: string, index: number): void {
    const state = this.ctx.store.get();
    const found = findClip(activeVersion(state.project), clipId);
    if (!found) return;
    const media = state.project.media.find((m) => m.id === found.clip.mediaId);
    const t = transformOf(found.clip);
    const box = pictureBox(media, activeVersion(state.project).aspect, t);
    this.ctx.actions.execute(new SetClipTransform(clipId, { ...t, ...snapPosition(index, box) }));
  }
}

function section(title: string, content: HTMLElement): HTMLElement {
  return h(
    'div',
    { class: 'dc-clip__section' },
    h('span', { class: 'dc-label dc-clip__section-title' }, title),
    content,
  );
}

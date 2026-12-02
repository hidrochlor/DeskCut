import { MoveClip, TrimClip } from '@shared/commands/clipCommands';
import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import {
  clipDuration,
  findClip,
  snap,
  snapPoints,
  sortClips,
  versionDuration,
} from '@shared/timeline/timeline';
import type { Clip, MediaItem, Row } from '@shared/types/project';
import { Component } from '../core/Component';
import { clear, cx, h } from '../core/dom';
import { icon } from '../core/icons';
import { shallowEqual } from '../core/Store';
import type { AppContext } from '../state/AppContext';
import type { AppState } from '../state/AppState';
import { MEDIA_DRAG_TYPE } from './dragTypes';
import { mainVideoRow, rowColors, type RowColors } from './rowColors';
import { drawPeaks, WaveformCache } from './waveforms';
import './TimelineView.css';

/** Snap when within this many pixels of a clip edge or the playhead. */
const SNAP_PX = 8;
const DRAG_THRESHOLD_PX = 3;
/** Empty time shown after the last clip, so there is room to drop and drag. */
const TAIL_SEC = 30;
/** Ruler steps, in seconds; the smallest one that leaves ~70px between labels is used. */
const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
const MIN_TICK_PX = 70;

type Drag =
  | { kind: 'scrub' }
  | {
      kind: 'move';
      clipId: string;
      /** Where in the clip the pointer grabbed it, in seconds from its start. */
      grabSec: number;
      startX: number;
      moved: boolean;
      key: string;
    }
  | { kind: 'trim'; clipId: string; edge: 'start' | 'end'; key: string };

let dragCounter = 0;

/**
 * The timeline: a ruler, one lane per row (top row is drawn on top in the preview),
 * clips you can move, trim and select, and the playhead.
 *
 * Re-renders the lanes when the project, zoom or selection changes; the playhead
 * moves on its own so playback doesn't rebuild anything.
 */
export class TimelineView extends Component {
  private labels!: HTMLElement;
  private viewport!: HTMLElement;
  private content!: HTMLElement;
  private ruler!: HTMLElement;
  private lanes!: HTMLElement;
  private playhead!: HTMLElement;
  private drag: Drag | null = null;
  private lastDuration = 0;
  private readonly waveforms: WaveformCache;

  constructor(
    private readonly ctx: AppContext,
    waveforms?: WaveformCache,
  ) {
    super();
    this.waveforms = waveforms ?? new WaveformCache();
  }

  protected render(): HTMLElement {
    this.labels = h('div', { class: 'dc-tl__labels' });
    this.ruler = h('div', { class: 'dc-tl__ruler', dataset: { zone: 'ruler' } });
    this.lanes = h('div', { class: 'dc-tl__lanes' });
    this.playhead = h('div', { class: 'dc-tl__playhead', attrs: { 'aria-hidden': 'true' } });
    this.content = h('div', { class: 'dc-tl__content' }, this.ruler, this.lanes, this.playhead);
    this.viewport = h('div', { class: 'dc-tl__viewport' }, this.content);

    return h(
      'section',
      { class: 'dc-tl', attrs: { 'aria-label': 'Timeline' } },
      h(
        'div',
        { class: 'dc-tl__header' },
        h('span', { class: 'dc-tl__title' }, 'TIMELINE'),
        h('div', { class: 'dc-tl__spacer' }),
        h('span', { class: 'dc-tl__hint' }, 'CTRL + SCROLL TO ZOOM'),
      ),
      h('div', { class: 'dc-tl__body' }, this.labels, this.viewport),
    );
  }

  protected override onMount(): void {
    const vp = this.viewport;
    vp.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    vp.addEventListener('pointermove', (e) => this.onPointerMove(e));
    vp.addEventListener('pointerup', (e) => this.endDrag(e));
    vp.addEventListener('pointercancel', (e) => this.endDrag(e));
    vp.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    vp.addEventListener('dragover', (e) => this.onDragOver(e));
    vp.addEventListener('dragleave', () => this.markDropRow(null));
    vp.addEventListener('drop', (e) => this.onDrop(e));

    this.own(
      this.ctx.store.select(
        (s) => [
          activeVersion(s.project),
          s.project.media,
          s.editor.zoom,
          s.editor.selectedClipIds,
          s.session.missing,
        ],
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
    this.own(
      this.ctx.store.select(
        (s) => s.editor.playheadSec,
        (t) => this.movePlayhead(t),
      ),
    );
  }

  /* Drawing */

  private draw(state: Readonly<AppState>): void {
    const version = activeVersion(state.project);
    const duration = versionDuration(version);
    // First clip on an empty timeline: show all of it.
    if (this.lastDuration === 0 && duration > 0 && this.viewport.clientWidth > 0) {
      this.lastDuration = duration;
      this.fit();
      this.draw(this.ctx.store.get());
      return;
    }
    this.lastDuration = duration;
    const { zoom, selectedClipIds } = state.editor;
    const media = new Map(state.project.media.map((m) => [m.id, m]));
    const seconds = Math.max(duration + TAIL_SEC, this.viewport.clientWidth / zoom || 60);
    this.content.style.width = `${Math.ceil(seconds * zoom)}px`;

    this.drawRuler(seconds, zoom);
    clear(this.labels);
    clear(this.lanes);
    this.labels.append(h('div', { class: 'dc-tl__ruler-gap' }));

    const main = mainVideoRow(version);
    const firstSound = version.rows.find((r) => r.kind === 'sound');
    for (const row of version.rows) {
      const height = row === main ? 40 : row.kind === 'video' ? 30 : row === firstSound ? 26 : 22;
      const colors = rowColors(version, row);
      this.labels.append(this.label(row, height, row === main));
      const lane = h('div', {
        class: cx(
          'dc-tl__lane',
          `dc-tl__lane--${row.kind}`,
          row.hidden && 'dc-tl__lane--hidden',
          row.locked && 'dc-tl__lane--locked',
        ),
        dataset: { row: row.id, zone: 'lane' },
        style: { height: `${height}px` },
      });
      if (row === main && version.rows.every((r) => r.clips.length === 0)) {
        lane.append(h('span', { class: 'dc-tl__lane-hint' }, 'Drag files here from Media'));
      }
      sortClips(row.clips).forEach((clip, i) => {
        const item = clip.mediaId ? media.get(clip.mediaId) : undefined;
        lane.append(
          this.clipEl(clip, row, item, zoom, selectedClipIds.includes(clip.id), colors, i % 2 === 1),
        );
      });
      this.lanes.append(lane);
    }
    this.movePlayhead(state.editor.playheadSec);
  }

  private drawRuler(seconds: number, zoom: number): void {
    clear(this.ruler);
    const step = TICK_STEPS.find((s) => s * zoom >= MIN_TICK_PX) ?? TICK_STEPS[TICK_STEPS.length - 1]!;
    for (let t = 0; t <= seconds; t += step) {
      const label = step < 1 && t % 1 !== 0 ? '' : formatTime(t);
      this.ruler.append(h('span', { class: 'dc-tl__tick', style: { left: `${t * zoom}px` } }, label));
    }
  }

  private label(row: Row, height: number, main: boolean): HTMLElement {
    return h(
      'div',
      {
        class: cx('dc-tl__label', main && 'dc-tl__label--main', row.hidden && 'dc-tl__label--hidden'),
        dataset: { row: row.id },
        attrs: { title: row.name },
        style: { height: `${height}px` },
      },
      h('span', { class: 'dc-tl__label-name' }, row.name.toUpperCase()),
      row.hidden ? icon(row.kind === 'sound' ? 'volumeOff' : 'eyeOff', 11) : null,
      row.locked ? icon('lock', 11) : null,
    );
  }

  private clipEl(
    clip: Clip,
    row: Row,
    item: MediaItem | undefined,
    zoom: number,
    selected: boolean,
    colors: RowColors,
    alternate: boolean,
  ): HTMLElement {
    const width = clipDuration(clip) * zoom;
    const name = clip.text ?? item?.name ?? 'Missing file';
    const el = h(
      'div',
      {
        class: cx('dc-tl__clip', `dc-tl__clip--${row.kind}`, selected && 'dc-tl__clip--selected'),
        dataset: { clip: clip.id },
        style: {
          left: `${clip.startSec * zoom}px`,
          width: `${Math.max(2, width)}px`,
          background: alternate ? colors.altFill : colors.fill,
          'border-color': alternate ? colors.altLine : colors.line,
          color: colors.text,
        },
        attrs: { title: name },
      },
      h('span', { class: 'dc-tl__clip-name' }, name),
    );
    if (row.kind === 'sound' && item?.waveformPath) {
      const canvas = h('canvas', { class: 'dc-tl__wave', style: { color: colors.line } });
      el.prepend(canvas);
      void this.waveforms.get(item.waveformPath).then((peaks) => {
        if (peaks && canvas.isConnected) drawPeaks(canvas, peaks, clip.inSec, clip.outSec, width);
      });
    }
    if (!row.locked && width >= 14) {
      el.append(
        h('span', { class: 'dc-tl__trim dc-tl__trim--start', dataset: { trim: 'start', clip: clip.id } }),
        h('span', { class: 'dc-tl__trim dc-tl__trim--end', dataset: { trim: 'end', clip: clip.id } }),
      );
    }
    return el;
  }

  private movePlayhead(t: number): void {
    const { zoom, playing } = this.ctx.store.get().editor;
    const x = t * zoom;
    this.playhead.style.transform = `translateX(${x}px)`;
    if (!playing) return;
    // Keep the playhead in view while playing.
    const vp = this.viewport;
    if (x > vp.scrollLeft + vp.clientWidth - 40 || x < vp.scrollLeft) vp.scrollLeft = Math.max(0, x - 40);
  }

  /** Zooms so the whole video fits in the visible width. */
  fit(): void {
    const duration = versionDuration(activeVersion(this.ctx.store.get().project));
    if (duration <= 0) return;
    this.ctx.actions.setZoom((this.viewport.clientWidth - 48) / duration);
    this.viewport.scrollLeft = 0;
  }

  /* Pointer: scrub, select, move, trim */

  private timeAt(clientX: number): number {
    const rect = this.content.getBoundingClientRect();
    return Math.max(0, (clientX - rect.left) / this.ctx.store.get().editor.zoom);
  }

  private onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    const state = this.ctx.store.get();
    const version = activeVersion(state.project);
    const clipEl = target.closest<HTMLElement>('[data-clip]');
    const clipId = clipEl?.dataset['clip'];

    if (clipId) {
      const found = findClip(version, clipId);
      if (!found) return;
      const selected = state.editor.selectedClipIds;
      if (event.shiftKey || event.ctrlKey || event.metaKey) {
        const next = selected.includes(clipId)
          ? selected.filter((id) => id !== clipId)
          : [...selected, clipId];
        this.ctx.actions.selectClips(next);
        return;
      }
      if (!selected.includes(clipId) || selected.length > 1 || state.ui.openPanel !== 'clip') {
        this.ctx.actions.selectClips([clipId], { openPanel: true });
      }
      if (found.row.locked) return;
      const edge = target.dataset['trim'];
      dragCounter += 1;
      this.drag =
        edge === 'start' || edge === 'end'
          ? { kind: 'trim', clipId, edge, key: `trim:${clipId}:${dragCounter}` }
          : {
              kind: 'move',
              clipId,
              grabSec: this.timeAt(event.clientX) - found.clip.startSec,
              startX: event.clientX,
              moved: false,
              key: `move:${clipId}:${dragCounter}`,
            };
    } else {
      // Empty lane or ruler: move the playhead there and keep following the pointer.
      if (target.closest('[data-zone="lane"]') && state.editor.selectedClipIds.length > 0) {
        this.ctx.actions.selectClips([]);
      }
      this.ctx.playback.seek(this.timeAt(event.clientX));
      this.drag = { kind: 'scrub' };
    }
    this.viewport.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }

  private onPointerMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    const t = this.timeAt(event.clientX);
    if (drag.kind === 'scrub') {
      this.ctx.playback.seek(t);
      return;
    }
    const state = this.ctx.store.get();
    const version = activeVersion(state.project);
    const found = findClip(version, drag.clipId);
    if (!found) return;
    const threshold = SNAP_PX / state.editor.zoom;
    const points = snapPoints(version, state.editor.playheadSec, [drag.clipId]);

    if (drag.kind === 'trim') {
      this.ctx.actions.execute(new TrimClip(drag.clipId, drag.edge, snap(t, points, threshold)), {
        mergeKey: drag.key,
      });
      return;
    }

    if (!drag.moved && Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD_PX) return;
    drag.moved = true;
    const duration = clipDuration(found.clip);
    const raw = Math.max(0, t - drag.grabSec);
    // Snap whichever edge is closer to a snap point.
    const start = snapEdges(raw, duration, points, threshold);
    const row = this.rowAt(event.clientY, found.row);
    if (row.id === found.row.id && Math.abs(start - found.clip.startSec) < 1e-4) return;
    this.ctx.actions.execute(new MoveClip(drag.clipId, row.id, Math.max(0, start)), { mergeKey: drag.key });
  }

  /** The unlocked row of the same kind under the pointer; the clip's own row otherwise. */
  private rowAt(clientY: number, current: Row): Row {
    const version = activeVersion(this.ctx.store.get().project);
    for (const lane of Array.from(this.lanes.children) as HTMLElement[]) {
      const rect = lane.getBoundingClientRect();
      if (clientY < rect.top || clientY > rect.bottom) continue;
      const row = version.rows.find((r) => r.id === lane.dataset['row']);
      if (row && row.kind === current.kind && !row.locked) return row;
    }
    return current;
  }

  private endDrag(event: PointerEvent): void {
    if (!this.drag) return;
    this.drag = null;
    this.viewport.releasePointerCapture?.(event.pointerId);
  }

  /* Wheel: Ctrl zooms around the pointer, otherwise scroll sideways */

  private onWheel(event: WheelEvent): void {
    const vp = this.viewport;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const { zoom } = this.ctx.store.get().editor;
      const x = event.clientX - vp.getBoundingClientRect().left;
      const t = (vp.scrollLeft + x) / zoom;
      this.ctx.actions.setZoom(zoom * Math.exp(-event.deltaY * 0.002));
      vp.scrollLeft = Math.max(0, t * this.ctx.store.get().editor.zoom - x);
      return;
    }
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX) && !event.shiftKey) {
      event.preventDefault();
      vp.scrollLeft += event.deltaY;
    }
  }

  /* Dropping files from the Media panel */

  private onDragOver(event: DragEvent): void {
    if (!Array.from(event.dataTransfer?.types ?? []).includes(MEDIA_DRAG_TYPE)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    this.markDropRow(
      (event.target as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset['row'] ?? null,
    );
  }

  private onDrop(event: DragEvent): void {
    const mediaId = event.dataTransfer?.getData(MEDIA_DRAG_TYPE);
    this.markDropRow(null);
    if (!mediaId) return;
    event.preventDefault();
    event.stopPropagation();
    const rowId = (event.target as HTMLElement).closest<HTMLElement>('[data-row]')?.dataset['row'];
    this.ctx.edit.addMedia(mediaId, { ...(rowId ? { rowId } : {}), atSec: this.timeAt(event.clientX) });
  }

  private markDropRow(rowId: string | null): void {
    for (const lane of Array.from(this.lanes.children) as HTMLElement[]) {
      lane.classList.toggle('dc-tl__lane--drop', lane.dataset['row'] === rowId);
    }
  }
}

/** Snaps a moving clip by whichever of its edges is closer to a snap point. */
function snapEdges(start: number, duration: number, points: readonly number[], threshold: number): number {
  const end = start + duration;
  const snappedStart = snap(start, points, threshold);
  const snappedEnd = snap(end, points, threshold);
  const dStart = snappedStart === start ? Infinity : Math.abs(snappedStart - start);
  const dEnd = snappedEnd === end ? Infinity : Math.abs(snappedEnd - end);
  if (dStart === Infinity && dEnd === Infinity) return start;
  return dStart <= dEnd ? snappedStart : snappedEnd - duration;
}

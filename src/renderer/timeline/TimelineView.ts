import { MoveClip, TrimClip } from '@shared/commands/clipCommands';
import { mediaUrl } from '@shared/media/mediaUrl';
import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import {
  clipDuration,
  findClip,
  overlaps,
  snap,
  snapPoints,
  versionDuration,
} from '@shared/timeline/timeline';
import type { Clip, MediaItem, Row } from '@shared/types/project';
import { Component } from '../core/Component';
import { clear, cx, h } from '../core/dom';
import { icon } from '../core/icons';
import { shallowEqual } from '../core/Store';
import type { AppContext } from '../state/AppContext';
import type { AppState } from '../state/AppState';
import { removedRanges } from '@shared/ai/edits';
import { REVIEW_PANEL_ID } from '../state/actions';
import { MEDIA_DRAG_TYPE } from './dragTypes';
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
/** Minimum height of the timeline lanes area when resized, and minimum space left for the frame. */
const MIN_BODY_PX = 64;
const MIN_CANVAS_PX = 180;

type Drag =
  | { kind: 'scrub' }
  | {
      kind: 'move';
      clipId: string;
      /** Where in the clip the pointer grabbed it, in seconds from its start. */
      grabSec: number;
      startX: number;
      moved: boolean;
      /** Where it would land, shown live; written as one edit when the pointer is released. */
      rowId: string;
      start: number;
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
  private root!: HTMLElement;
  private resizer!: HTMLElement;
  private body!: HTMLElement;
  private labels!: HTMLElement;
  private viewport!: HTMLElement;
  private content!: HTMLElement;
  private ruler!: HTMLElement;
  private lanes!: HTMLElement;
  private playhead!: HTMLElement;
  private drag: Drag | null = null;
  private readonly legend = h(
    'span',
    { class: 'dc-tl__legend', attrs: { hidden: true } },
    h('span', { class: 'dc-tl__legend-swatch' }),
    'Would be removed',
  );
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
    this.playhead = h(
      'div',
      { class: 'dc-tl__playhead', attrs: { 'aria-hidden': 'true' } },
      h('span', { class: 'dc-tl__playhead-head' }),
    );
    this.content = h('div', { class: 'dc-tl__content' }, this.ruler, this.lanes, this.playhead);
    this.viewport = h('div', { class: 'dc-tl__viewport' }, this.content);

    const fit = h(
      'button',
      {
        class: 'dc-tl__tool',
        attrs: { type: 'button', title: 'Fit the whole video', 'aria-label': 'Fit the whole video' },
        on: { click: () => this.fit() },
      },
      icon('fit', 14),
    );

    this.resizer = h('div', {
      class: 'dc-tl__resizer',
      attrs: {
        role: 'separator',
        'aria-orientation': 'horizontal',
        'aria-label': 'Resize timeline',
        title: 'Drag to resize timeline (double-click to reset)',
      },
    });
    this.body = h('div', { class: 'dc-tl__body' }, this.labels, this.viewport);
    this.root = h(
      'section',
      { class: 'dc-tl', attrs: { 'aria-label': 'Timeline' } },
      this.resizer,
      h(
        'div',
        { class: 'dc-tl__header' },
        h('span', { class: 'dc-label' }, 'Timeline'),
        h('div', { class: 'dc-tl__spacer' }),
        this.legend,
        h('span', { class: 'dc-label dc-tl__hint' }, 'Ctrl + scroll to zoom'),
        fit,
      ),
      this.body,
    );
    return this.root;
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
    this.attachResizer();

    this.own(
      this.ctx.store.select(
        (s) => [
          activeVersion(s.project),
          s.project.media,
          s.editor.zoom,
          s.editor.selectedClipIds,
          s.session.missing,
          s.ui.openPanel,
          s.review,
          s.project.proposals,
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

    const firstVideo = version.rows.find((r) => r.kind === 'video');
    for (const row of version.rows) {
      this.labels.append(this.label(row));
      const lane = h('div', {
        class: cx(
          'dc-tl__lane',
          `dc-tl__lane--${row.kind}`,
          row.hidden && 'dc-tl__lane--hidden',
          row.locked && 'dc-tl__lane--locked',
        ),
        dataset: { row: row.id, zone: 'lane' },
      });
      if (row === firstVideo && version.rows.every((r) => r.clips.length === 0)) {
        lane.append(h('span', { class: 'dc-tl__lane-hint' }, 'Drag files here from Media'));
      }
      for (const clip of row.clips) {
        const item = clip.mediaId ? media.get(clip.mediaId) : undefined;
        const el = this.clipEl(clip, row, item, zoom, selectedClipIds.includes(clip.id));
        if (clip.mediaId && state.session.missing.includes(clip.mediaId)) {
          el.classList.add('dc-tl__clip--missing');
          el.title = `File missing: ${item?.path ?? ''}`;
        }
        lane.append(el);
      }
      this.lanes.append(lane);
    }
    this.drawRemoved(state, zoom);
    this.movePlayhead(state.editor.playheadSec);
  }

  /** While reviewing AI edits: the stretches they would remove, hatched over every row. */
  private drawRemoved(state: Readonly<AppState>, zoom: number): void {
    for (const el of Array.from(this.content.querySelectorAll('.dc-tl__removed'))) el.remove();
    const reviewing =
      state.ui.openPanel === REVIEW_PANEL_ID &&
      state.review.original === null &&
      this.ctx.review.proposal(state)?.status === 'pending';
    const ranges = reviewing
      ? removedRanges(this.ctx.review.selectedChanges(state), versionDuration(activeVersion(state.project)))
      : [];
    this.legend.hidden = ranges.length === 0;
    for (const r of ranges) {
      this.content.append(
        h('div', {
          class: 'dc-tl__removed',
          style: { left: `${r.from * zoom}px`, width: `${Math.max(2, (r.to - r.from) * zoom)}px` },
          attrs: { title: `Would be removed: ${formatTime(r.from)}–${formatTime(r.to)}` },
        }),
      );
    }
  }

  private drawRuler(seconds: number, zoom: number): void {
    clear(this.ruler);
    const step = TICK_STEPS.find((s) => s * zoom >= MIN_TICK_PX) ?? TICK_STEPS[TICK_STEPS.length - 1]!;
    for (let t = 0; t <= seconds; t += step) {
      const label = step < 1 && t % 1 !== 0 ? '' : formatTime(t);
      this.ruler.append(h('span', { class: 'dc-tl__tick', style: { left: `${t * zoom}px` } }, label));
    }
  }

  private label(row: Row): HTMLElement {
    return h(
      'div',
      {
        class: cx('dc-tl__label', `dc-tl__label--${row.kind}`, row.hidden && 'dc-tl__label--hidden'),
        dataset: { row: row.id },
        attrs: { title: row.name },
      },
      h('span', { class: 'dc-tl__label-name' }, row.name),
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
  ): HTMLElement {
    const width = clipDuration(clip) * zoom;
    const name = clip.text !== undefined ? clip.text.replace(/\*/g, '') : (item?.name ?? 'Missing file');
    const el = h(
      'div',
      {
        class: cx('dc-tl__clip', `dc-tl__clip--${row.kind}`, selected && 'dc-tl__clip--selected'),
        dataset: { clip: clip.id },
        style: { left: `${clip.startSec * zoom}px`, width: `${Math.max(2, width)}px` },
        attrs: { title: name },
      },
      h('span', { class: 'dc-tl__clip-name' }, name),
    );
    if (row.kind === 'video' && item?.thumbnailPath) {
      el.style.setProperty('--dc-thumb', `url("${mediaUrl(item.thumbnailPath)}")`);
      el.classList.add('dc-tl__clip--thumbs');
    }
    if (row.kind === 'sound' && item?.waveformPath) {
      const canvas = h('canvas', { class: 'dc-tl__wave' });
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
              rowId: found.row.id,
              start: found.clip.startSec,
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
    const start = Math.max(0, snapEdges(raw, duration, points, threshold));
    const row = this.rowAt(event.clientY, found.row);
    drag.rowId = row.id;
    drag.start = start;

    // Move the clip on screen only; the project changes once, on release.
    const el = this.lanes.querySelector<HTMLElement>(`[data-clip="${drag.clipId}"].dc-tl__clip`);
    const lane = this.lanes.querySelector<HTMLElement>(`[data-row="${row.id}"]`);
    if (!el || !lane) return;
    if (el.parentElement !== lane) lane.append(el);
    el.style.left = `${start * state.editor.zoom}px`;
    el.classList.add('dc-tl__clip--dragging');
    // It would overlap here: on release it goes to the nearest free spot instead.
    el.classList.toggle('dc-tl__clip--blocked', overlaps(row, start, duration, drag.clipId));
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
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    this.viewport.releasePointerCapture?.(event.pointerId);
    if (drag.kind !== 'move' || !drag.moved) return;
    const found = findClip(activeVersion(this.ctx.store.get().project), drag.clipId);
    const changed =
      found && (found.row.id !== drag.rowId || Math.abs(found.clip.startSec - drag.start) > 1e-4);
    if (event.type === 'pointerup' && changed) {
      this.ctx.actions.execute(new MoveClip(drag.clipId, drag.rowId, drag.start));
    }
    // Put everything back where the project says it is (also after a move that didn't change anything).
    if (!changed || event.type !== 'pointerup' || this.lanes.querySelector('.dc-tl__clip--dragging')) {
      this.draw(this.ctx.store.get());
    }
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

  private attachResizer(): void {
    let start: { y: number; height: number } | null = null;
    const stop = (e: PointerEvent): void => {
      if (!start) return;
      start = null;
      this.resizer.releasePointerCapture?.(e.pointerId);
      this.resizer.classList.remove('dc-tl__resizer--active');
    };
    this.resizer.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      start = { y: e.clientY, height: this.body.getBoundingClientRect().height };
      this.resizer.setPointerCapture?.(e.pointerId);
      this.resizer.classList.add('dc-tl__resizer--active');
      e.preventDefault();
    });
    this.resizer.addEventListener('pointermove', (e) => {
      if (!start) return;
      const workHeight = this.root.parentElement?.getBoundingClientRect().height ?? 0;
      const max = workHeight > 0 ? Math.max(MIN_BODY_PX, workHeight - MIN_CANVAS_PX) : 520;
      const next = Math.round(Math.min(Math.max(start.height + (start.y - e.clientY), MIN_BODY_PX), max));
      this.root.style.setProperty('--dc-tl-body-height', `${next}px`);
      this.root.style.setProperty('--dc-tl-body-max-height', 'none');
    });
    this.resizer.addEventListener('pointerup', stop);
    this.resizer.addEventListener('pointercancel', stop);
    this.resizer.addEventListener('dblclick', () => {
      this.root.style.removeProperty('--dc-tl-body-height');
      this.root.style.removeProperty('--dc-tl-body-max-height');
    });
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

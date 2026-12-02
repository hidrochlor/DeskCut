import { SetClipTransform } from '@shared/commands/clipCommands';
import { mediaUrl } from '@shared/media/mediaUrl';
import { activeVersion } from '@shared/project/createProject';
import { frameAt, type ActiveLayer } from '@shared/timeline/frameAt';
import { pictureBox } from '@shared/timeline/geometry';
import { findClip, transformOf } from '@shared/timeline/timeline';
import type { AspectRatio, ClipTransform } from '@shared/types/project';
import { Component } from '../core/Component';
import { h } from '../core/dom';
import type { AppContext } from '../state/AppContext';
import type { AppState, EditorState } from '../state/AppState';
import './PreviewEngine.css';

/** How far ahead upcoming clips are loaded, so cuts don't flash black. */
const PRELOAD_SEC = 1.5;
/** While playing, correct a clip's time only when it drifts more than this. */
const DRIFT_SEC = 0.25;
const DRAG_THRESHOLD_PX = 3;

type Picture = HTMLVideoElement | HTMLImageElement;

interface Drag {
  clipId: string;
  mode: 'move' | 'scale';
  startX: number;
  startY: number;
  start: ClipTransform;
  frame: DOMRect;
  /** Distance from the picture's centre to the pointer when scaling started. */
  startDistance: number;
  moved: boolean;
  key: string;
}

let dragCounter = 0;

/**
 * Plays the timeline inside the frame. It doesn't keep its own time: it reads the playhead
 * and makes every visible video, image and sound match it.
 * Pictures can be clicked to select them, dragged to move, and resized from the corners.
 */
export class PreviewEngine extends Component {
  private readonly pictures = new Map<string, Picture>();
  private readonly sounds = new Map<string, HTMLAudioElement>();
  private selection: HTMLElement | null = null;
  private badge: HTMLElement | null = null;
  private drag: Drag | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    const handles = (['nw', 'ne', 'sw', 'se'] as const).map((corner) =>
      h('span', { class: `dc-preview__handle dc-preview__handle--${corner}`, dataset: { handle: corner } }),
    );
    this.badge = h('span', { class: 'dc-preview__badge' });
    this.selection = h(
      'div',
      { class: 'dc-preview__selection', attrs: { hidden: true } },
      ...handles,
      this.badge,
    );
    const root = h('div', { class: 'dc-preview', attrs: { 'aria-label': 'Preview' } }, this.selection);
    root.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    root.addEventListener('pointermove', (e) => this.onPointerMove(e));
    root.addEventListener('pointerup', (e) => this.onPointerUp(e));
    root.addEventListener('pointercancel', () => (this.drag = null));
    return root;
  }

  protected override onMount(): void {
    let last: unknown[] = [];
    const sync = (state: Readonly<AppState>): void => {
      const key = [
        state.project.versions,
        state.project.activeVersionId,
        state.project.media,
        state.project.style,
        state.project.settings,
        state.settings?.brandKit,
        state.editor,
      ];
      if (key.every((v, i) => v === last[i])) return;
      last = key;
      this.sync(state);
    };
    sync(this.ctx.store.get());
    this.own(this.ctx.store.subscribe((state) => sync(state)));
    // A text picture finished drawing: show it.
    this.own(this.ctx.text.onDrawn(() => this.isMounted && this.sync(this.ctx.store.get())));
    this.own(() => {
      for (const el of [...this.pictures.values(), ...this.sounds.values()]) stopMedia(el);
      this.pictures.clear();
      this.sounds.clear();
    });
  }

  private sync(state: Readonly<AppState>): void {
    const version = activeVersion(state.project);
    const { media } = state.project;
    const { editor } = state;
    const frame = frameAt(version, media, editor.playheadSec);
    const wantedPictures = new Set<string>();

    for (const layer of frame.pictures) {
      if (layer.clip.text !== undefined) {
        const el = this.ensureText(state, layer, version.aspect);
        if (!el) continue;
        wantedPictures.add(layer.clip.id);
        el.style.zIndex = String(layer.depth + 1);
        continue;
      }
      const el = this.ensurePicture(layer);
      if (!el) continue;
      wantedPictures.add(layer.clip.id);
      this.place(el, layer, version.aspect);
      el.style.zIndex = String(layer.depth + 1);
      el.style.visibility = 'visible';
      if (el instanceof HTMLVideoElement) {
        const audible = frame.sounds.includes(layer);
        setVolume(el, audible ? layer.volume : 0, editor.muted);
        syncTime(el, layer.sourceSec, editor);
      }
    }

    if (editor.playing) {
      const upcoming = frameAt(version, media, editor.playheadSec + PRELOAD_SEC);
      for (const layer of upcoming.pictures) {
        if (wantedPictures.has(layer.clip.id)) continue;
        const el = this.ensurePicture(layer);
        if (!el) continue;
        wantedPictures.add(layer.clip.id);
        el.style.visibility = 'hidden';
        if (el instanceof HTMLVideoElement && !el.paused) el.pause();
        if (el instanceof HTMLVideoElement && Math.abs(el.currentTime - layer.clip.inSec) > 0.1)
          el.currentTime = layer.clip.inSec;
      }
    }
    for (const [id, el] of this.pictures) {
      if (!wantedPictures.has(id)) {
        stopMedia(el);
        this.pictures.delete(id);
      }
    }

    const wantedSounds = new Set<string>();
    for (const layer of frame.sounds) {
      if (layer.media?.kind !== 'audio') continue;
      wantedSounds.add(layer.clip.id);
      let el = this.sounds.get(layer.clip.id);
      if (!el) {
        el = h('audio', { attrs: { preload: 'auto', src: mediaUrl(layer.media.path) } });
        this.sounds.set(layer.clip.id, el);
      }
      setVolume(el, layer.volume, editor.muted);
      syncTime(el, layer.sourceSec, editor);
    }
    for (const [id, el] of this.sounds) {
      if (!wantedSounds.has(id)) {
        stopMedia(el);
        this.sounds.delete(id);
      }
    }

    this.showSelection(state, frame.pictures);
  }

  private ensurePicture(layer: ActiveLayer): Picture | null {
    const item = layer.media;
    if (!item || (item.kind !== 'video' && item.kind !== 'image')) return null;
    const src = mediaUrl(item.kind === 'video' ? (item.proxyPath ?? item.path) : item.path);
    let el = this.pictures.get(layer.clip.id);
    if (el && el.getAttribute('src') !== src) {
      // The editing copy finished: switch to it at the same moment.
      const time = el instanceof HTMLVideoElement ? el.currentTime : 0;
      el.setAttribute('src', src);
      if (el instanceof HTMLVideoElement) el.currentTime = time;
    }
    if (!el) {
      el =
        item.kind === 'video'
          ? h('video', { class: 'dc-preview__layer', attrs: { src, preload: 'auto', playsinline: true } })
          : h('img', { class: 'dc-preview__layer', attrs: { src, alt: '', draggable: 'false' } });
      el.dataset['clip'] = layer.clip.id;
      this.el.insertBefore(el, this.selection);
      this.pictures.set(layer.clip.id, el);
    }
    return el;
  }

  /** Text is drawn as a picture the size of the frame (its position is part of the drawing). */
  private ensureText(state: Readonly<AppState>, layer: ActiveLayer, aspect: AspectRatio): Picture | null {
    const src = this.ctx.text.url(layer.clip, this.ctx.style.style(state), state.project, aspect);
    let el = this.pictures.get(layer.clip.id);
    if (!src) return el ?? null; // keep the old drawing until the new one is ready
    if (el && el.getAttribute('src') !== src) el.setAttribute('src', src);
    if (!el) {
      el = h('img', {
        class: 'dc-preview__layer dc-preview__text',
        attrs: { src, alt: '', draggable: 'false' },
      });
      this.el.insertBefore(el, this.selection);
      this.pictures.set(layer.clip.id, el);
    }
    return el;
  }

  private place(el: HTMLElement, layer: ActiveLayer, aspect: Parameters<typeof pictureBox>[1]): void {
    const box = pictureBox(layer.media, aspect, layer.transform);
    el.style.left = `${box.left * 100}%`;
    el.style.top = `${box.top * 100}%`;
    el.style.width = `${box.width * 100}%`;
    el.style.height = `${box.height * 100}%`;
  }

  private showSelection(state: Readonly<AppState>, pictures: readonly ActiveLayer[]): void {
    const sel = this.selection;
    if (!sel) return;
    const ids = state.editor.selectedClipIds;
    const layer = ids.length === 1 ? pictures.find((p) => p.clip.id === ids[0]) : undefined;
    if (!layer || layer.clip.text !== undefined) {
      sel.hidden = true;
      return;
    }
    const box = pictureBox(layer.media, activeVersion(state.project).aspect, layer.transform);
    sel.hidden = false;
    sel.dataset['clip'] = layer.clip.id;
    sel.style.left = `${box.left * 100}%`;
    sel.style.top = `${box.top * 100}%`;
    sel.style.width = `${box.width * 100}%`;
    sel.style.height = `${box.height * 100}%`;
    this.badge?.replaceChildren(
      `${layer.row.name.toUpperCase()} · ${Math.round(layer.transform.scale * 100)}%`,
    );
  }

  /* Selecting, moving and resizing pictures in the frame */

  private onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    const handle = target.dataset['handle'];
    const clipId = target.dataset['clip'] ?? (handle ? this.selection?.dataset['clip'] : undefined);
    if (!clipId) {
      this.ctx.actions.selectClips([]);
      return;
    }
    const state = this.ctx.store.get();
    const found = findClip(activeVersion(state.project), clipId);
    if (!found) return;
    if (!state.editor.selectedClipIds.includes(clipId) || state.ui.openPanel !== 'clip') {
      this.ctx.actions.selectClips([clipId], { openPanel: true });
    }
    if (found.row.locked) return;

    const frame = this.el.getBoundingClientRect();
    const start = transformOf(found.clip);
    const cx = frame.left + start.x * frame.width;
    const cy = frame.top + start.y * frame.height;
    this.drag = {
      clipId,
      mode: handle ? 'scale' : 'move',
      startX: event.clientX,
      startY: event.clientY,
      start,
      frame,
      startDistance: Math.max(1, Math.hypot(event.clientX - cx, event.clientY - cy)),
      moved: false,
      key: `transform:${clipId}:${(dragCounter += 1)}`,
    };
    this.el.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }

  private onPointerMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    drag.moved = true;

    let next: ClipTransform;
    if (drag.mode === 'move') {
      next = {
        ...drag.start,
        x: drag.start.x + dx / drag.frame.width,
        y: drag.start.y + dy / drag.frame.height,
      };
    } else {
      const cx = drag.frame.left + drag.start.x * drag.frame.width;
      const cy = drag.frame.top + drag.start.y * drag.frame.height;
      const ratio = Math.hypot(event.clientX - cx, event.clientY - cy) / drag.startDistance;
      next = { ...drag.start, scale: drag.start.scale * ratio };
    }
    this.ctx.actions.execute(new SetClipTransform(drag.clipId, next), { mergeKey: drag.key });
  }

  private onPointerUp(event: PointerEvent): void {
    if (this.drag) this.el.releasePointerCapture?.(event.pointerId);
    this.drag = null;
  }
}

function syncTime(el: HTMLMediaElement, target: number, editor: EditorState): void {
  if (el.playbackRate !== editor.rate) el.playbackRate = editor.rate;
  if (editor.playing) {
    if (Math.abs(el.currentTime - target) > DRIFT_SEC) el.currentTime = target;
    if (el.paused) el.play()?.catch(() => undefined);
  } else {
    if (!el.paused) el.pause();
    if (Math.abs(el.currentTime - target) > 0.03) el.currentTime = target;
  }
}

/** HTML media can't go above 100% volume; louder-than-original arrives with the audio mixer later. */
function setVolume(el: HTMLMediaElement, volume: number, muted: boolean): void {
  const v = Math.min(1, Math.max(0, volume));
  if (el.volume !== v) el.volume = v;
  if (el.muted !== muted) el.muted = muted;
}

function stopMedia(el: HTMLElement): void {
  if (el instanceof HTMLMediaElement) {
    el.pause();
    el.removeAttribute('src');
    el.load?.();
  }
  el.remove();
}

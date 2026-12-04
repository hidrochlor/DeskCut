import { SetClipKeys, SetClipTransform } from '@shared/commands/clipCommands';
import { fullPose, keyAt, keyPoseAt, withKey, type ClipKey } from '@shared/motion/keyframes';
import { maskAt, maskCss, type ClipMask } from '@shared/motion/mask';
import type { Pose } from '@shared/motion/MotionSpec';
import { SetFocus } from '@shared/versions/versions';
import { mediaUrl } from '@shared/media/mediaUrl';
import { activeVersion } from '@shared/project/createProject';
import { poseBox } from '@shared/motion/motionWindows';
import { frameAt, type ActiveLayer } from '@shared/timeline/frameAt';
import { APP_ZONES, aspectValue, placement, type Box } from '@shared/timeline/geometry';
import { colorRecipe, svgMatrix } from '@shared/look/look';
import { fadeGain, gainAt } from '@shared/sound/sound';
import { SoundMix } from '../services/SoundMix';
import { findClip, transformOf } from '@shared/timeline/timeline';
import type { AspectRatio, ClipTransform } from '@shared/types/project';
import { Component } from '../core/Component';
import { elementAt, h } from '../core/dom';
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
  /** Pictures in a strip: dragging moves the crop window, not the picture. */
  strip: { pictureWidth: number; pictureHeight: number } | null;
  /** Distance from the picture's centre to the pointer when scaling started. */
  startDistance: number;
  moved: boolean;
  key: string;
  /** The clip has keyframes: the drag sets the key at this moment (clip seconds) instead of the base position. */
  keyed: { t: number; pose: Pose; keys: readonly ClipKey[] } | null;
}

let dragCounter = 0;

/**
 * Plays the timeline inside the frame. It doesn't keep its own time: it reads the playhead
 * and makes every visible video, image and sound match it.
 * Pictures can be clicked to select them, dragged to move, and resized from the corners.
 */
export class PreviewEngine extends Component {
  private readonly pictures = new Map<string, Picture>();
  /** A grab area over each text on screen, so text can be clicked and dragged. */
  private readonly textHits = new Map<string, HTMLElement>();
  private readonly sounds = new Map<string, HTMLAudioElement>();
  private selection: HTMLElement | null = null;
  private badge: HTMLElement | null = null;
  private zones: HTMLElement | null = null;
  /** SVG filters for colour fixes, one per clip that has one. */
  private readonly defs = svgEl('defs', {});
  private readonly filters = new Map<string, SVGElement>();
  private readonly mix = new SoundMix();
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
    // Where phone apps put their buttons (vertical versions).
    this.zones = h(
      'div',
      { class: 'dc-preview__zones', attrs: { hidden: true, 'aria-hidden': 'true' } },
      ...APP_ZONES.map((z, i) =>
        h(
          'div',
          {
            class: 'dc-preview__zone',
            style: { left: pct(z.left), top: pct(z.top), width: pct(z.width), height: pct(z.height) },
          },
          i === 1 ? 'APP BUTTONS COVER THIS' : '',
        ),
      ),
    );
    const root = h(
      'div',
      { class: 'dc-preview', attrs: { 'aria-label': 'Preview' } },
      this.zones,
      this.selection,
    );
    root.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    root.addEventListener('pointermove', (e) => this.onPointerMove(e));
    root.addEventListener('pointerup', (e) => this.onPointerUp(e));
    root.addEventListener('pointercancel', () => (this.drag = null));
    root.addEventListener('dblclick', (e) => this.onDoubleClick(e));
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
    // Sound levels arrived: the music may now dip under speech.
    this.own(this.mix.onChange(() => this.isMounted && this.sync(this.ctx.store.get())));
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
    const wantedHits = new Set<string>();
    const duck = this.mix.envelope(version, media);
    // Fades and "lower it when someone talks": the same numbers the export uses.
    const mixGain = (layer: ActiveLayer): number =>
      fadeGain(layer.clip, editor.playheadSec) * (layer.clip.duck ? gainAt(duck, editor.playheadSec) : 1);
    if (this.zones) this.zones.hidden = !(version.aspect === '9:16' && (version.vertical?.showZones ?? true));

    for (const layer of frame.pictures) {
      if (layer.clip.text !== undefined) {
        const el = this.ensureText(state, layer, version.aspect);
        if (!el) continue;
        wantedPictures.add(layer.clip.id);
        el.style.zIndex = String(layer.depth + 1);
        if (this.placeText(el, layer, state, version.aspect)) wantedHits.add(layer.clip.id);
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
        setVolume(el, audible ? layer.volume * mixGain(layer) : 0, editor.muted);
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
    for (const [id, el] of this.textHits) {
      if (!wantedHits.has(id)) {
        el.remove();
        this.textHits.delete(id);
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
      setVolume(el, layer.volume * mixGain(layer), editor.muted);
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
    // Videos play their editing copy; HEIC/HEIF photos show their JPG copy (proxyPath).
    const src = mediaUrl(item.proxyPath ?? item.path);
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

  /**
   * Moves a text picture by its clip's offset (transform x/y; 0.5, 0.5 = where the style puts
   * it) and keeps a grab area over the text itself. Returns whether the grab area is shown.
   */
  private placeText(
    el: Picture,
    layer: ActiveLayer,
    state: Readonly<AppState>,
    aspect: AspectRatio,
  ): boolean {
    // Dragged offset plus keyframes. The text picture covers the whole frame, so it scales about
    // the frame's centre, exactly like the export (motionFilters with the frame as rest box).
    const { dx, dy } = textOffset(layer.clip);
    const { pose } = layer;
    const mx = dx + pose.x;
    const my = dy + pose.y;
    const drawn = this.ctx.text.box(layer.clip, this.ctx.style.style(state), state.project, aspect);
    const moves = mx !== 0 || my !== 0 || pose.scale !== 1 || pose.rotation !== 0;
    // Text turns about the text itself (the export does the same with the saved box).
    const d = drawn
      ? { x: drawn.left + drawn.width / 2 - 0.5, y: drawn.top + drawn.height / 2 - 0.5 }
      : { x: 0, y: 0 };
    const turn =
      pose.rotation !== 0
        ? ` translate(${pct(d.x)}, ${pct(d.y)}) rotate(${pose.rotation}deg) translate(${pct(-d.x)}, ${pct(-d.y)})`
        : '';
    el.style.transform = moves ? `translate(${pct(mx)}, ${pct(my)}) scale(${pose.scale})${turn}` : '';
    el.style.opacity = pose.opacity === 1 ? '' : String(pose.opacity);
    el.style.filter = pose.blur > 0 ? `blur(${pose.blur * this.el.clientHeight}px)` : '';
    applyMask(el, layer.clip.mask, state.editor.playheadSec - layer.clip.startSec, null, null);
    if (!drawn) return false;
    const box = {
      left: 0.5 + (drawn.left - 0.5) * pose.scale,
      top: 0.5 + (drawn.top - 0.5) * pose.scale,
      width: drawn.width * pose.scale,
      height: drawn.height * pose.scale,
    };
    let hit = this.textHits.get(layer.clip.id);
    if (!hit) {
      hit = h('div', {
        class: 'dc-preview__text-hit',
        dataset: { clip: layer.clip.id },
        attrs: { title: 'Drag to move · double-click to edit' },
      });
      this.el.insertBefore(hit, this.selection);
      this.textHits.set(layer.clip.id, hit);
    }
    Object.assign(hit.style, {
      left: pct(box.left + mx),
      top: pct(box.top + my),
      width: pct(box.width),
      height: pct(box.height),
      zIndex: String(layer.depth + 1),
      transform: pose.rotation !== 0 ? `rotate(${pose.rotation}deg)` : '',
    });
    hit.classList.toggle('dc-preview__text-hit--on', state.editor.selectedClipIds.includes(layer.clip.id));
    return true;
  }

  private place(el: HTMLElement, layer: ActiveLayer, aspect: AspectRatio): void {
    const placed = placement(layer.media, aspect, layer.transform, layer.sourceSec);
    const look = layer.clip.look;
    let box: Box;
    let visible: Box | null;
    if (placed.cut === 'strip') {
      // Strips of a vertical layout don't take part in transitions yet.
      box = placed.box;
      visible = placed.clip;
    } else {
      // A transition may be moving this picture: same maths the export uses (poseBox),
      // applied to the part that shows; cropped edges move along with it.
      const shown = placed.clip ?? placed.box;
      const moved = poseBox(shown, layer.pose);
      const k = shown.width > 0 ? moved.width / shown.width : 1;
      const kh = shown.height > 0 ? moved.height / shown.height : 1;
      box = placed.clip
        ? {
            left: moved.left - (shown.left - placed.box.left) * k,
            top: moved.top - (shown.top - placed.box.top) * kh,
            width: placed.box.width * k,
            height: placed.box.height * kh,
          }
        : moved;
      visible = placed.clip ? moved : null;
    }
    const opacity = (placed.cut === 'strip' ? 1 : layer.pose.opacity) * (look?.opacity ?? 1);
    el.style.opacity = opacity === 1 ? '' : String(opacity);
    el.style.left = pct(box.left);
    el.style.top = pct(box.top);
    el.style.width = pct(box.width);
    el.style.height = pct(box.height);
    // Strips and cropped edges show only their part; rounded corners round that part.
    const radius = placed.cut === 'strip' ? 0 : (look?.radius ?? 0);
    el.style.clipPath =
      visible || radius > 0 ? insetOf(box, visible ?? box, radius, aspectValue(aspect)) : '';
    const blur = placed.cut === 'strip' ? 0 : layer.pose.blur;
    el.style.filter = [this.colorFilter(layer.clip), blur > 0 ? `blur(${blur * this.el.clientHeight}px)` : '']
      .filter(Boolean)
      .join(' ');
    // Turned about the centre of the part that shows, as the export turns the cropped picture.
    const rotation = placed.cut === 'strip' ? 0 : layer.pose.rotation;
    if (rotation !== 0) {
      const shown = visible ?? box;
      const ox = box.width > 0 ? ((shown.left + shown.width / 2 - box.left) / box.width) * 100 : 50;
      const oy = box.height > 0 ? ((shown.top + shown.height / 2 - box.top) / box.height) * 100 : 50;
      el.style.transformOrigin = `${ox}% ${oy}%`;
      el.style.transform = `rotate(${rotation}deg)`;
    } else {
      el.style.transform = '';
      el.style.transformOrigin = '';
    }
    applyMask(
      el,
      placed.cut === 'strip' ? undefined : layer.clip.mask,
      layer.sourceSec - layer.clip.inSec,
      box,
      visible,
    );
  }

  /** The SVG filter for a clip's colour fix (same numbers as the export), or ''. */
  private colorFilter(clip: ActiveLayer['clip']): string {
    const recipe = colorRecipe(clip.look);
    if (!recipe) return '';
    const id = `dc-look-${clip.id}`;
    const key = `${svgMatrix(recipe)}|${recipe.contrast}`;
    let filter = this.filters.get(id);
    if (!filter || filter.dataset['key'] !== key) {
      filter?.remove();
      filter = svgEl('filter', { id, 'color-interpolation-filters': 'sRGB' });
      filter.dataset['key'] = key;
      filter.append(svgEl('feColorMatrix', { type: 'matrix', values: svgMatrix(recipe) }));
      if (recipe.contrast !== 1) {
        const transfer = svgEl('feComponentTransfer', {});
        const intercept = String(0.5 * (1 - recipe.contrast));
        for (const f of ['feFuncR', 'feFuncG', 'feFuncB'])
          transfer.append(svgEl(f, { type: 'linear', slope: String(recipe.contrast), intercept }));
        filter.append(transfer);
      }
      this.defs.append(filter);
      this.filters.set(id, filter);
    }
    return `url(#${id})`;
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
    const placed = placement(
      layer.media,
      activeVersion(state.project).aspect,
      layer.transform,
      layer.sourceSec,
    );
    // Follows keyframes and transitions, like the picture itself (strips stay put).
    const box =
      placed.cut === 'strip' ? (placed.clip ?? placed.box) : poseBox(placed.clip ?? placed.box, layer.pose);
    sel.hidden = false;
    sel.dataset['clip'] = layer.clip.id;
    sel.classList.toggle('dc-preview__selection--strip', placed.cut === 'strip');
    sel.style.left = pct(box.left);
    sel.style.top = pct(box.top);
    sel.style.width = pct(box.width);
    sel.style.height = pct(box.height);
    this.badge?.replaceChildren(
      placed.cut === 'strip'
        ? `${layer.row.name.toUpperCase()} · ${layer.transform.focus?.length ? 'FOLLOWING' : 'DRAG TO MOVE THE CROP'}`
        : `${layer.row.name.toUpperCase()} · ${Math.round(layer.transform.scale * 100)}%`,
    );
  }

  /* Selecting, moving and resizing pictures in the frame */

  /** Double-clicking a picture in the frame opens its properties. */
  private onDoubleClick(event: MouseEvent): void {
    const clipId = elementAt(event)?.closest<HTMLElement>('[data-clip]')?.dataset['clip'];
    if (clipId) this.ctx.actions.selectClips([clipId], { openPanel: true });
  }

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
    // A click selects; a double-click opens the properties (see onDoubleClick).
    if (state.editor.selectedClipIds.length !== 1 || state.editor.selectedClipIds[0] !== clipId) {
      this.ctx.actions.selectClips([clipId]);
    }
    if (found.row.locked) return;

    const frame = this.el.getBoundingClientRect();
    const start = transformOf(found.clip);
    const placed = start.band
      ? placement(
          state.project.media.find((m) => m.id === found.clip.mediaId),
          activeVersion(state.project).aspect,
          start,
          found.clip.inSec,
        )
      : null;
    const keyT = state.editor.playheadSec - found.clip.startSec;
    const keyed =
      !placed && found.clip.keys?.length
        ? { t: keyT, pose: keyPoseAt(found.clip.keys, keyT), keys: found.clip.keys }
        : null;
    // The picture's centre right now (keyframes move it from its base position).
    const cx = frame.left + (start.x + (keyed?.pose.x ?? 0)) * frame.width;
    const cy = frame.top + (start.y + (keyed?.pose.y ?? 0)) * frame.height;
    this.drag = {
      clipId,
      mode: handle ? 'scale' : 'move',
      startX: event.clientX,
      startY: event.clientY,
      start,
      frame,
      startDistance: Math.max(1, Math.hypot(event.clientX - cx, event.clientY - cy)),
      strip: placed
        ? { pictureWidth: placed.box.width * frame.width, pictureHeight: placed.box.height * frame.height }
        : null,
      moved: false,
      key: `transform:${clipId}:${(dragCounter += 1)}`,
      keyed,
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

    if (drag.strip && drag.mode === 'move') {
      // Moving the picture right shows more of its left side; a manual crop stops following.
      this.ctx.actions.execute(
        new SetFocus(drag.clipId, {
          x: drag.start.x - dx / drag.strip.pictureWidth,
          y: drag.start.y - dy / drag.strip.pictureHeight,
          keys: null,
        }),
        { mergeKey: drag.key },
      );
      return;
    }
    if (drag.keyed) {
      // Keyframed clip: the drag shapes the key at the playhead (made if it isn't there).
      const { t, pose, keys } = drag.keyed;
      let change: Partial<Pose>;
      if (drag.mode === 'move') {
        change = { x: pose.x + dx / drag.frame.width, y: pose.y + dy / drag.frame.height };
      } else {
        const cx = drag.frame.left + (drag.start.x + pose.x) * drag.frame.width;
        const cy = drag.frame.top + (drag.start.y + pose.y) * drag.frame.height;
        const ratio = Math.hypot(event.clientX - cx, event.clientY - cy) / drag.startDistance;
        change = { scale: pose.scale * ratio };
      }
      const base = keyAt(keys, t) ? {} : fullPose(pose);
      this.ctx.actions.execute(
        new SetClipKeys(drag.clipId, withKey(keys, t, { ...base, ...change }), 'Move keyframe'),
        { mergeKey: drag.key },
      );
      return;
    }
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

function pct(v: number): string {
  return `${v * 100}%`;
}

/**
 * CSS clip-path that cuts an element (placed at `box`) down to `clip`, both in frame fractions,
 * with corners rounded by `radius` × the clip's shorter side (frame is `frame` wide, 1 high).
 */
function insetOf(box: Box, clip: Box, radius = 0, frame = 1): string {
  const top = Math.max(0, (clip.top - box.top) / box.height);
  const bottom = Math.max(0, (box.top + box.height - (clip.top + clip.height)) / box.height);
  const left = Math.max(0, (clip.left - box.left) / box.width);
  const right = Math.max(0, (box.left + box.width - (clip.left + clip.width)) / box.width);
  let round = '';
  if (radius > 0) {
    const r = radius * Math.min(clip.width * frame, clip.height);
    round = ` round ${(r / (box.width * frame)) * 100}% / ${(r / box.height) * 100}%`;
  }
  return `inset(${top * 100}% ${right * 100}% ${bottom * 100}% ${left * 100}%${round})`;
}

function svgEl(tag: string, attrs: Record<string, string>): SVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

/** How far a text clip was dragged from where its style puts it, as fractions of the frame. */
function textOffset(clip: { transform?: ClipTransform }): { dx: number; dy: number } {
  const t = clip.transform;
  return t ? { dx: t.x - 0.5, dy: t.y - 0.5 } : { dx: 0, dy: 0 };
}

/**
 * Puts a clip's mask on its element as a CSS mask (same shape the export draws, see
 * shared/motion/mask.ts), or clears it. With cropped edges (`visible` inside `box`), the mask
 * covers only the part that shows, as in the export.
 */
function applyMask(
  el: HTMLElement,
  mask: ClipMask | undefined,
  tInClip: number,
  box: Box | null,
  visible: Box | null,
): void {
  const style = el.style;
  if (!mask) {
    if (style.maskImage || style.webkitMaskImage) {
      style.maskImage = style.webkitMaskImage = '';
      style.maskComposite = style.maskSize = style.maskPosition = style.maskRepeat = '';
    }
    return;
  }
  const css = maskCss(maskAt(mask, tInClip));
  style.maskImage = css.image;
  style.webkitMaskImage = css.image;
  style.maskComposite = css.composite;
  style.maskRepeat = 'no-repeat';
  if (box && visible && (visible.width < box.width - 1e-6 || visible.height < box.height - 1e-6)) {
    const sizeX = visible.width / box.width;
    const sizeY = visible.height / box.height;
    const posX = sizeX < 1 ? (visible.left - box.left) / (box.width - visible.width) : 0;
    const posY = sizeY < 1 ? (visible.top - box.top) / (box.height - visible.height) : 0;
    style.maskSize = `${pct(sizeX)} ${pct(sizeY)}`;
    style.maskPosition = `${pct(posX)} ${pct(posY)}`;
  } else {
    style.maskSize = '100% 100%';
    style.maskPosition = '0 0';
  }
}

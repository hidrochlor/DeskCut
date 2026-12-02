import type {
  AspectRatio,
  ClipTransform,
  FocusKey,
  FrameBand,
  MediaItem,
  VerticalLayout,
} from '../types/project';

/** Small picture in the bottom-right corner, like a facecam over gameplay. */
export const CORNER_TRANSFORM: ClipTransform = { x: 0.82, y: 0.8, scale: 0.3 };

export interface Box {
  /** Fractions of the frame (0..1); may go outside when a picture is pushed off the edge. */
  left: number;
  top: number;
  width: number;
  height: number;
}

export function aspectValue(aspect: AspectRatio): number {
  return aspect === '16:9' ? 16 / 9 : aspect === '9:16' ? 9 / 16 : 1;
}

/**
 * Where a picture lands in the frame. At scale 1 it fits inside the frame without cropping
 * (a vertical clip in a 16:9 frame gets bars on the sides); scale grows or shrinks it from its centre.
 */
export function pictureBox(media: MediaItem | undefined, aspect: AspectRatio, transform: ClipTransform): Box {
  const frame = aspectValue(aspect);
  const w0 = media?.info?.width;
  const h0 = media?.info?.height;
  const crop = transform.crop;
  const keptW = crop ? 1 - crop.left - crop.right : 1;
  const keptH = crop ? 1 - crop.top - crop.bottom : 1;
  // A cropped picture is placed by what's left of it.
  const picture = w0 && h0 ? (w0 * keptW) / (h0 * keptH) : frame;
  let width = 1;
  let height = 1;
  if (picture > frame) height = frame / picture;
  else width = picture / frame;
  width *= transform.scale;
  height *= transform.scale;
  return { left: transform.x - width / 2, top: transform.y - height / 2, width, height };
}

/** Preset spots for the 3×3 "snap to" grid, with a small margin from the edges. */
export function snapPosition(
  index: number,
  box: Pick<Box, 'width' | 'height'>,
  margin = 0.03,
): { x: number; y: number } {
  const col = index % 3;
  const row = Math.floor(index / 3);
  const pick = (i: number, size: number): number =>
    i === 0 ? margin + size / 2 : i === 1 ? 0.5 : 1 - margin - size / 2;
  return { x: pick(col, box.width), y: pick(row, box.height) };
}

/* P7: pictures that fill a strip of a vertical frame */

export const MAX_FOCUS_KEYS = 60;

/** Where the strip looks at a moment of the source: the focus keys, eased linearly; else x. */
export function focusAt(transform: ClipTransform, sourceSec: number): number {
  const keys = transform.focus;
  if (!keys || keys.length === 0) return transform.x;
  if (sourceSec <= keys[0]!.s) return keys[0]!.x;
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!;
    if (sourceSec <= b.s) {
      const a = keys[i - 1]!;
      const f = b.s > a.s ? (sourceSec - a.s) / (b.s - a.s) : 1;
      return a.x + (b.x - a.x) * f;
    }
  }
  return keys.at(-1)!.x;
}

export interface Placement {
  /** Where the whole picture is (may stick out of the frame). */
  box: Box;
  /** The part of the frame it shows in; null = all of it (no strip, no cropped edges). */
  clip: Box | null;
  /** What cuts it: a vertical layout's strip, or edges cropped off the picture. */
  cut: 'strip' | 'edges' | null;
}

/**
 * Where a picture goes, strips included: in a strip it is scaled to cover the strip (times the
 * zoom) and moved so its focus point sits in the middle, without ever leaving a gap.
 */
export function placement(
  media: MediaItem | undefined,
  aspect: AspectRatio,
  transform: ClipTransform,
  sourceSec = 0,
): Placement {
  const band = transform.band;
  if (!band) {
    const visible = pictureBox(media, aspect, transform);
    const crop = transform.crop;
    if (!crop) return { box: visible, clip: null, cut: null };
    // The whole picture sits so that its kept part lands on `visible`.
    const width = visible.width / Math.max(0.1, 1 - crop.left - crop.right);
    const height = visible.height / Math.max(0.1, 1 - crop.top - crop.bottom);
    return {
      box: { left: visible.left - crop.left * width, top: visible.top - crop.top * height, width, height },
      clip: visible,
      cut: 'edges',
    };
  }
  const frame = aspectValue(aspect);
  const w0 = media?.info?.width;
  const h0 = media?.info?.height;
  const picture = w0 && h0 ? w0 / h0 : frame;
  const zoom = Math.max(1, transform.scale);
  // Frame-height units: the frame is `frame` wide and 1 high.
  const coverW = Math.max(frame, band.height * picture) * zoom;
  const width = coverW / frame;
  const height = coverW / picture;
  const fx = clamp01(focusAt(transform, sourceSec));
  const fy = clamp01(transform.y);
  const left = clamp(0.5 - fx * width, 1 - width, 0);
  const middle = band.top + band.height / 2;
  const top = clamp(middle - fy * height, band.top + band.height - height, band.top);
  return {
    box: { left, top, width, height },
    clip: { left: 0, top: band.top, width: 1, height: band.height },
    cut: 'strip',
  };
}

/** The strips each layout uses: camera above, main picture below. */
export const VERTICAL_BANDS: Record<VerticalLayout, { camera: FrameBand | null; main: FrameBand }> = {
  'camera-top': { camera: { top: 0, height: 0.36 }, main: { top: 0.36, height: 0.64 } },
  split: { camera: { top: 0, height: 0.5 }, main: { top: 0.5, height: 0.5 } },
  'no-camera': { camera: null, main: { top: 0, height: 1 } },
};

/**
 * Where phone apps (Shorts, Reels, TikTok) put their buttons and captions, as frame fractions:
 * a column on the right and a strip along the bottom.
 */
export const APP_ZONES: readonly Box[] = [
  { left: 0.85, top: 0.34, width: 0.15, height: 0.66 },
  { left: 0, top: 0.85, width: 0.85, height: 0.15 },
];

/**
 * Keeps a few key points of a focus path: drops points the line through their neighbours
 * already passes within `tolerance` (Ramer–Douglas–Peucker), then caps the count.
 */
export function simplifyFocus(keys: readonly FocusKey[], tolerance = 0.02, max = MAX_FOCUS_KEYS): FocusKey[] {
  if (keys.length <= 2) return keys.map((k) => ({ ...k }));
  const keep = new Array<boolean>(keys.length).fill(false);
  keep[0] = keep[keys.length - 1] = true;
  const stack: Array<[number, number]> = [[0, keys.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const ka = keys[a]!;
      const kb = keys[b]!;
      const f = kb.s > ka.s ? (keys[i]!.s - ka.s) / (kb.s - ka.s) : 0;
      const d = Math.abs(keys[i]!.x - (ka.x + (kb.x - ka.x) * f));
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > tolerance && at > 0) {
      keep[at] = true;
      stack.push([a, at], [at, b]);
    }
  }
  let out = keys.filter((_, i) => keep[i]).map((k) => ({ s: round3(k.s), x: round3(k.x) }));
  if (out.length > max) {
    const step = (out.length - 1) / (max - 1);
    out = Array.from({ length: max }, (_, i) => out[Math.round(i * step)]!);
  }
  return out;
}

function clamp(v: number, lo: number, hi: number): number {
  return lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v));
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

import { poseInWindow, type MotionWindow } from '@shared/motion/motionWindows';
import type { Channel } from '@shared/motion/MotionSpec';

/** Seconds and fractions with no exponent notation, so FFmpeg expressions stay plain. */
export function num(value: number, places = 3): string {
  const f = 10 ** places;
  return String(Math.round(value * f) / f);
}

/** Straight lines between sampled points, as an FFmpeg expression in the time variable `v`. */
export function piecewise(points: ReadonlyArray<readonly [number, number]>, v: 't' | 'T'): string {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return '0';
  if (points.every((p) => p[1] === first[1])) return num(first[1], 5);
  let expr = num(last[1], 5);
  for (let k = points.length - 2; k >= 0; k -= 1) {
    const [t0, v0] = points[k]!;
    const [t1, v1] = points[k + 1]!;
    expr = `if(lt(${v},${num(t1, 4)}),${num(v0, 5)}+(${num(v1 - v0, 5)})*(${v}-${num(t0, 4)})/${num(t1 - t0, 4)},${expr})`;
  }
  return expr;
}

export interface MotionClip {
  /** FFmpeg label of the clip's picture, already scaled to its rest size and timed on the timeline. */
  label: string;
  /** A name that makes the labels made here unique. */
  id: string;
  /** Label of the picture built so far. */
  current: string;
  fps: number;
  frame: { width: number; height: number };
  /** The clip's picture at rest: size in pixels, top-left in pixels. */
  rest: { w: number; h: number; x: number; y: number };
  startSec: number;
  endSec: number;
  windows: readonly MotionWindow[];
}

interface Segment {
  from: number;
  to: number;
  window?: MotionWindow;
}

/**
 * Draws one clip whose picture a transition moves. The clip is cut into stretches:
 * - at rest: a plain overlay, as for any clip;
 * - inside a window: the picture is sized and placed by expressions sampled from the same
 *   `evalMotion` the preview uses, and faded with `blend` when its opacity changes.
 * Only these windows pay for the per-frame work.
 */
export function motionFilters(clip: MotionClip): { filters: string[]; current: string } {
  const { W, H } = { W: clip.frame.width, H: clip.frame.height };
  const segments: Segment[] = [];
  let cursor = clip.startSec;
  for (const w of clip.windows) {
    if (w.startSec > cursor + 1e-3) segments.push({ from: cursor, to: w.startSec });
    segments.push({ from: w.startSec, to: w.endSec, window: w });
    cursor = w.endSec;
  }
  if (clip.endSec > cursor + 1e-3) segments.push({ from: cursor, to: clip.endSec });

  const filters: string[] = [];
  const parts = segments.map((_, i) => `${clip.id}s${i}`);
  if (parts.length === 1) parts[0] = clip.label;
  else filters.push(`[${clip.label}]split=${parts.length}${parts.map((p) => `[${p}]`).join('')}`);

  let current = clip.current;
  segments.forEach((seg, i) => {
    const part = parts[i]!;
    const next = `${clip.id}o${i}`;
    const enable = `enable='between(t,${num(seg.from)},${num(seg.to)})'`;
    const cut = `trim=start=${num(seg.from)}:end=${num(seg.to)}`;
    if (!seg.window) {
      filters.push(`[${part}]${cut}[${part}t]`);
      filters.push(
        `[${current}][${part}t]overlay=x=${clip.rest.x}:y=${clip.rest.y}:eof_action=pass:${enable}[${next}]`,
      );
      current = next;
      return;
    }

    const steps = Math.min(24, Math.max(4, Math.ceil((seg.to - seg.from) * clip.fps)));
    const samples = Array.from({ length: steps + 1 }, (_, k) => {
      const t = seg.from + ((seg.to - seg.from) * k) / steps;
      return { t, pose: poseInWindow(seg.window!, t) };
    });
    const curve = (channel: Channel, v: 't' | 'T' = 't'): string =>
      piecewise(
        samples.map((s) => [s.t, s.pose[channel]] as const),
        v,
      );
    const constant = (channel: Channel): boolean =>
      samples.every((s) => s.pose[channel] === samples[0]!.pose[channel]);

    const size = constant('scale')
      ? `scale=${Math.max(2, Math.round((clip.rest.w * samples[0]!.pose.scale) / 2) * 2)}:${Math.max(2, Math.round((clip.rest.h * samples[0]!.pose.scale) / 2) * 2)}`
      : `scale=w='max(2,trunc(${clip.rest.w}*(${curve('scale')})/2)*2)':h='max(2,trunc(${clip.rest.h}*(${curve('scale')})/2)*2)':eval=frame`;
    filters.push(`[${part}]${cut},${size}[${part}t]`);

    // Centre of the picture at rest, plus how far the transition has moved it.
    const cx = clip.rest.x + clip.rest.w / 2;
    const cy = clip.rest.y + clip.rest.h / 2;
    const place = `x='${num(cx)}+(${curve('x')})*${W}-overlay_w/2':y='${num(cy)}+(${curve('y')})*${H}-overlay_h/2'`;

    if (constant('opacity') && samples[0]!.pose.opacity === 1) {
      filters.push(`[${current}][${part}t]overlay=${place}:eof_action=pass:${enable}[${next}]`);
    } else {
      // Fade: draw the picture fully, then mix that with what was there by the opacity.
      filters.push(`[${current}]split[${part}a][${part}b]`);
      filters.push(`[${part}a][${part}t]overlay=${place}:eof_action=pass:${enable}[${part}f]`);
      filters.push(
        `[${part}b][${part}f]blend=all_expr='A+(B-A)*(${curve('opacity', 'T')})':${enable}[${next}]`,
      );
    }
    current = next;
  });
  return { filters, current };
}

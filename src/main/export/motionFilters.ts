import { hasKeys, keyPoseAt, keySampleTimes, stackPoses, type ClipKey } from '@shared/motion/keyframes';
import { poseAt, poseInWindow, type MotionWindow } from '@shared/motion/motionWindows';
import type { Channel, Pose } from '@shared/motion/MotionSpec';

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
  /** P9: the clip's keyframes (times from the clip start). With keys the whole clip is animated. */
  keys?: readonly ClipKey[];
}

interface Segment {
  from: number;
  to: number;
  /** The pose over this stretch and the moments to sample it at; absent = at rest. */
  moving?: { pose: (t: number) => Pose; times: number[] };
}

/**
 * Draws one clip whose picture a transition or keyframes move. The clip is cut into stretches:
 * - at rest: a plain overlay, as for any clip;
 * - moving: the picture is sized and placed by expressions sampled from the same poses the
 *   preview uses, and faded with `blend` when its opacity changes.
 * Only moving stretches pay for the per-frame work; a clip with keyframes is one moving stretch.
 */
export function motionFilters(clip: MotionClip): { filters: string[]; current: string } {
  const { W, H } = { W: clip.frame.width, H: clip.frame.height };
  const segments: Segment[] = [];
  const windowTimes = (w: MotionWindow): number[] => {
    const steps = Math.min(24, Math.max(4, Math.ceil((w.endSec - w.startSec) * clip.fps)));
    return Array.from({ length: steps + 1 }, (_, k) => w.startSec + ((w.endSec - w.startSec) * k) / steps);
  };
  if (hasKeys(clip.keys)) {
    // Keyframes: one stretch for the whole clip, keys and transitions sampled together, the
    // same way the preview combines them (shared/timeline/frameAt.ts poseOf).
    const keys = clip.keys;
    const times = new Set<number>(
      keySampleTimes(keys, 0, clip.endSec - clip.startSec).map((t) => t + clip.startSec),
    );
    for (const w of clip.windows) for (const t of windowTimes(w)) times.add(t);
    segments.push({
      from: clip.startSec,
      to: clip.endSec,
      moving: {
        pose: (t) => stackPoses(keyPoseAt(keys, t - clip.startSec), poseAt(clip.windows, t)),
        times: [...times].filter((t) => t >= clip.startSec && t <= clip.endSec).sort((a, b) => a - b),
      },
    });
  } else {
    let cursor = clip.startSec;
    for (const w of clip.windows) {
      if (w.startSec > cursor + 1e-3) segments.push({ from: cursor, to: w.startSec });
      segments.push({
        from: w.startSec,
        to: w.endSec,
        moving: { pose: (t) => poseInWindow(w, t), times: windowTimes(w) },
      });
      cursor = w.endSec;
    }
    if (clip.endSec > cursor + 1e-3) segments.push({ from: cursor, to: clip.endSec });
  }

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
    if (!seg.moving) {
      filters.push(`[${part}]${cut}[${part}t]`);
      filters.push(
        `[${current}][${part}t]overlay=x=${clip.rest.x}:y=${clip.rest.y}:eof_action=pass:${enable}[${next}]`,
      );
      current = next;
      return;
    }

    const { pose, times } = seg.moving;
    const samples = times.map((t) => ({ t, pose: pose(t) }));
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

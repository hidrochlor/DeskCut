import { channelAt, keySampleTimes, type Timed } from './keyframes';
import { EASES, type Ease } from './MotionSpec';

/**
 * Masks (P9 step 2): hide part of a clip's picture. Data, never code; the preview (a CSS mask)
 * and the export (an FFmpeg alpha) both follow `maskAlpha`, so they agree.
 *
 *  edge  keeps one side of a straight line: the side `angle` points to. Angles are CSS gradient
 *        angles (0 = up, 90 = right, 180 = down, 270 = left); `at` is where the line sits along
 *        that direction, 0..1 across the picture (corner to corner, as a CSS gradient runs).
 *        Keep what is below a horizon 60% of the way down: { kind: 'edge', angle: 180, at: 0.6 }.
 *        Reveal from the left: angle 270 (the kept side grows from the left edge), `at` keyed 1 → 0.
 *  rect  keeps a box (fractions of the picture).
 *
 * Positions are of the picture as it shows (after cropped edges are cut off). `feather` softens
 * the edge (fraction of the picture along the edge's direction). `invert` keeps the other part.
 * Keys animate at / the box / feather over the clip, like pose keyframes (times from clip start).
 */
export interface ClipMask {
  kind: 'edge' | 'rect';
  angle?: number;
  at?: number;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  feather?: number;
  invert?: boolean;
  keys?: MaskKey[];
}

export type MaskChannel = 'at' | 'left' | 'top' | 'width' | 'height' | 'feather';
export const MASK_CHANNELS: readonly MaskChannel[] = ['at', 'left', 'top', 'width', 'height', 'feather'];

export interface MaskKey extends Partial<Record<MaskChannel, number>>, Timed {}

/** A mask at one moment: every value filled in. */
export interface MaskShape {
  kind: 'edge' | 'rect';
  angle: number;
  at: number;
  left: number;
  top: number;
  width: number;
  height: number;
  feather: number;
  invert: boolean;
}

const DEFAULTS = { angle: 180, at: 0.5, left: 0.25, top: 0.25, width: 0.5, height: 0.5, feather: 0.02 };
const MAX_FEATHER = 0.5;
const MAX_MASK_KEYS = 64;

/** The mask `t` seconds into the clip (keys applied). */
export function maskAt(mask: ClipMask, t: number): MaskShape {
  const keys = mask.keys ?? [];
  const value = (ch: MaskChannel): number =>
    (keys.length ? channelAt(keys, (k) => k[ch], t) : undefined) ?? mask[ch] ?? DEFAULTS[ch];
  return {
    kind: mask.kind,
    angle: mask.angle ?? DEFAULTS.angle,
    at: value('at'),
    left: value('left'),
    top: value('top'),
    width: value('width'),
    height: value('height'),
    feather: Math.max(0, value('feather')),
    invert: mask.invert === true,
  };
}

/** 0..1 ramp from a to b (a hard step when they meet). */
function ramp(x: number, a: number, b: number): number {
  if (b - a <= 1e-9) return x >= a ? 1 : 0;
  return Math.min(1, Math.max(0, (x - a) / (b - a)));
}

/**
 * Where a point of the picture sits along an edge mask's direction, 0..1 (as a CSS linear
 * gradient measures it). `u, v` are 0..1 across and down the picture; `aspect` is its width / height.
 */
export function edgePosition(angle: number, u: number, v: number, aspect: number): number {
  const rad = (angle * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const length = Math.abs(aspect * dx) + Math.abs(dy);
  return ((u - 0.5) * aspect * dx + (v - 0.5) * dy) / length + 0.5;
}

/** How visible a point of the picture is under the mask, 0..1. The one formula both renderers follow. */
export function maskAlpha(m: MaskShape, u: number, v: number, aspect: number): number {
  const f = m.feather;
  let a: number;
  if (m.kind === 'edge') {
    a = ramp(edgePosition(m.angle, u, v, aspect), m.at - f / 2, m.at + f / 2);
  } else {
    const across =
      ramp(u, m.left - f / 2, m.left + f / 2) *
      (1 - ramp(u, m.left + m.width - f / 2, m.left + m.width + f / 2));
    const down =
      ramp(v, m.top - f / 2, m.top + f / 2) *
      (1 - ramp(v, m.top + m.height - f / 2, m.top + m.height + f / 2));
    a = across * down;
  }
  return m.invert ? 1 - a : a;
}

/* Preview: a CSS mask */

const pc = (v: number): string => `${Math.round(v * 10000) / 100}%`;

/** CSS for a mask at one moment: `mask-image` and `mask-composite` (same shape as maskAlpha). */
export function maskCss(m: MaskShape): { image: string; composite: string } {
  const f = m.feather;
  const [off, on] = m.invert ? ['#000', 'transparent'] : ['transparent', '#000'];
  if (m.kind === 'edge') {
    return {
      image: `linear-gradient(${m.angle}deg, ${off} ${pc(m.at - f / 2)}, ${on} ${pc(m.at + f / 2)})`,
      composite: 'add',
    };
  }
  const band = (dir: string, start: number, size: number): string =>
    `linear-gradient(${dir}, transparent ${pc(start - f / 2)}, #000 ${pc(start + f / 2)}, #000 ${pc(start + size - f / 2)}, transparent ${pc(start + size + f / 2)})`;
  const across = band('to right', m.left, m.width);
  const down = band('to bottom', m.top, m.height);
  // Box = across ∩ down. Inverted: everything, excluding the box.
  return m.invert
    ? { image: `linear-gradient(#000, #000), ${down}, ${across}`, composite: 'exclude, intersect, add' }
    : { image: `${down}, ${across}`, composite: 'intersect, add' };
}

/* Export: an FFmpeg geq expression */

const n = (v: number): string => String(Math.round(v * 100000) / 100000);

/**
 * The mask as an FFmpeg `geq` brightness expression (0..255) over a picture whose width / height
 * is `aspect`. X, Y, W, H are the mask image's own pixels; T is timeline seconds, so animated
 * values are curves sampled from the same keys (`clipStart` places them on the timeline).
 */
export function maskGeq(mask: ClipMask, clipStart: number, clipLength: number, aspect: number): string {
  const keys = mask.keys ?? [];
  const value = (ch: MaskChannel): string => {
    const set = keys.filter((k) => k[ch] !== undefined);
    if (set.length === 0) return n(maskAt(mask, 0)[ch]);
    const times = keySampleTimes(set, 0, clipLength);
    const points = times.map((t) => [t + clipStart, maskAt(mask, t)[ch]] as const);
    if (points.every((p) => p[1] === points[0]![1])) return n(points[0]![1]);
    let expr = n(points[points.length - 1]![1]);
    for (let i = points.length - 2; i >= 0; i -= 1) {
      const [t0, v0] = points[i]!;
      const [t1, v1] = points[i + 1]!;
      expr = `if(lt(T,${n(t1)}),${n(v0)}+(${n(v1 - v0)})*(T-${n(t0)})/${n(t1 - t0)},${expr})`;
    }
    return `(${expr})`;
  };
  const f = value('feather');
  const rampE = (x: string, a: string): string =>
    // ramp(x, a - f/2, a + f/2), with a hard step when there is no feather.
    `if(gt(${f},0.00001),clip((${x}-(${a}-${f}/2))/${f},0,1),gte(${x},${a}))`;
  const u = '(X/W)';
  const v = '(Y/H)';
  let alpha: string;
  if (mask.kind === 'edge') {
    const rad = ((mask.angle ?? DEFAULTS.angle) * Math.PI) / 180;
    const dx = Math.sin(rad);
    const dy = -Math.cos(rad);
    const length = Math.abs(aspect * dx) + Math.abs(dy);
    const s = `((${u}-0.5)*${n((aspect * dx) / length)}+(${v}-0.5)*${n(dy / length)}+0.5)`;
    alpha = rampE(s, value('at'));
  } else {
    const l = value('left');
    const t = value('top');
    const r = `(${l}+${value('width')})`;
    const b = `(${t}+${value('height')})`;
    alpha = `${rampE(u, l)}*(1-${rampE(u, r)})*${rampE(v, t)}*(1-${rampE(v, b)})`;
  }
  return `255*${mask.invert ? `(1-${alpha})` : alpha}`;
}

/* Reading untrusted masks */

/**
 * A mask from anywhere (the user, the AI, an old file), made safe: known kind, values clamped,
 * keys sorted and limited. Null when it isn't a mask. `notes` hears about changes.
 */
export function cleanMask(raw: unknown, notes: (text: string) => void = () => undefined): ClipMask | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r['kind'] !== 'edge' && r['kind'] !== 'rect') return null;
  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  const clampNote = (name: string, v: number | undefined, lo: number, hi: number): number | undefined => {
    if (v === undefined) return undefined;
    const c = Math.min(hi, Math.max(lo, v));
    if (c !== v) notes(`Mask ${name} ${v} was kept within ${lo}..${hi}.`);
    return c;
  };
  const out: ClipMask = { kind: r['kind'] };
  const angle = num(r['angle']);
  if (angle !== undefined) out.angle = ((angle % 360) + 360) % 360;
  const limits: Record<MaskChannel, [number, number]> = {
    at: [-0.5, 1.5],
    left: [-1, 2],
    top: [-1, 2],
    width: [0, 3],
    height: [0, 3],
    feather: [0, MAX_FEATHER],
  };
  for (const ch of MASK_CHANNELS) {
    const v = clampNote(ch, num(r[ch]), ...limits[ch]);
    if (v !== undefined) out[ch] = v;
  }
  if (r['invert'] === true) out.invert = true;
  if (Array.isArray(r['keys'])) {
    const keys: MaskKey[] = [];
    for (const item of r['keys'].slice(0, MAX_MASK_KEYS)) {
      if (!item || typeof item !== 'object') continue;
      const k = item as Record<string, unknown>;
      const t = num(k['t']);
      if (t === undefined) continue;
      const key: MaskKey = { t: Math.min(Math.max(t, -3600), 3600) };
      for (const ch of MASK_CHANNELS) {
        const v = clampNote(ch, num(k[ch]), ...limits[ch]);
        if (v !== undefined) key[ch] = v;
      }
      if (EASES.includes(k['ease'] as Ease)) key.ease = k['ease'] as Ease;
      if (MASK_CHANNELS.some((ch) => key[ch] !== undefined)) keys.push(key);
    }
    if (r['keys'].length > MAX_MASK_KEYS) notes(`Only the first ${MAX_MASK_KEYS} mask keys were kept.`);
    keys.sort((a, b) => a.t - b.t);
    if (keys.length) out.keys = keys;
  }
  return out;
}

/** A mask with its keys moved so the clip can start `from` seconds later (split / trim). */
export function shiftMask(mask: ClipMask | undefined, from: number): { mask?: ClipMask } {
  if (!mask) return {};
  if (!mask.keys?.length || from === 0) return { mask };
  return { mask: { ...mask, keys: mask.keys.map((k) => ({ ...k, t: k.t - from })) } };
}

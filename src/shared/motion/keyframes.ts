import { ease } from './evalMotion';
import { ANIMATED_CHANNELS, EASES, LIMITS, REST, type Channel, type Ease, type Pose } from './MotionSpec';

/**
 * Keyframes (P9): poses at moments inside a clip, for the clip's whole length (transitions only
 * cover its first and last moments). Data, never code: the preview and the export both read it
 * through `keyPoseAt`, so they agree.
 *
 * Each channel is animated on its own, between the keys that set it:
 * - before the first key that sets a channel, it holds that key's value;
 * - after the last one, it holds the last value;
 * - between two keys, it eases with the *later* key's ease ("how we arrive here").
 * A channel no key sets stays at rest.
 */
export interface ClipKey {
  /** Seconds from the start of the clip. */
  t: number;
  /** Only the channels this key sets (x, y, scale, opacity, rotation, blur; see ANIMATED_CHANNELS). */
  pose: Partial<Pose>;
  /** How the move into this key eases. Default "inOut". */
  ease?: Ease;
}

export const MAX_KEYS = 64;
/** Two keys closer than this are the same moment (about a frame at 60 fps). */
export const KEY_SNAP_SEC = 1 / 60;

/** Anything keyed in time: a moment and how the move into it eases. */
export interface Timed {
  t: number;
  ease?: Ease;
}

/**
 * One channel of time-sorted keys at time t: holds before the first key that sets it and after
 * the last, eases between (with the later key's ease). Undefined when no key sets it.
 */
export function channelAt<K extends Timed>(
  keys: readonly K[],
  value: (k: K) => number | undefined,
  t: number,
): number | undefined {
  let before: K | null = null;
  let after: K | null = null;
  for (const k of keys) {
    if (value(k) === undefined) continue;
    if (k.t <= t) before = k;
    else {
      after = k;
      break;
    }
  }
  if (!before && !after) return undefined;
  if (!after) return value(before!);
  if (!before) return value(after);
  const span = after.t - before.t;
  const k = span > 0 ? ease(after.ease ?? 'inOut', (t - before.t) / span) : 1;
  const a = value(before)!;
  return a + (value(after)! - a) * k;
}

/** The pose `t` seconds into a clip with these keys (rest when there are none). */
export function keyPoseAt(keys: readonly ClipKey[] | undefined, t: number): Pose {
  const pose = { ...REST };
  if (!keys || keys.length === 0) return pose;
  for (const ch of ANIMATED_CHANNELS) {
    const v = channelAt(keys, (k) => k.pose[ch], t);
    if (v !== undefined) pose[ch] = v;
  }
  return pose;
}

/**
 * Two poses on top of each other (keyframes, then a transition): moves add, sizes and
 * see-through multiply.
 */
export function stackPoses(a: Pose, b: Pose): Pose {
  return {
    x: a.x + b.x,
    y: a.y + b.y,
    scale: a.scale * b.scale,
    rotation: a.rotation + b.rotation,
    opacity: a.opacity * b.opacity,
    blur: Math.max(a.blur, b.blur),
    wipe: Math.min(a.wipe, b.wipe),
  };
}

/** True when the keys actually move something (one key alone just holds a pose, which also counts). */
export function hasKeys(keys: readonly ClipKey[] | undefined): keys is readonly ClipKey[] {
  return Boolean(keys && keys.length > 0);
}

/**
 * Moments to sample the keys at between `from` and `to` (clip seconds), so straight lines
 * between samples follow the eases closely enough for the export.
 */
export function keySampleTimes<K extends Timed>(keys: readonly K[], from: number, to: number): number[] {
  const times = new Set<number>([from, to]);
  let previous: Timed | null = null;
  for (const k of keys) {
    if (k.t >= from && k.t <= to) times.add(k.t);
    if (previous && k.t > from && previous.t < to) {
      const steps = (k.ease ?? 'inOut') === 'linear' ? 1 : 12;
      for (let i = 1; i < steps; i += 1) {
        const t = previous.t + ((k.t - previous.t) * i) / steps;
        if (t > from && t < to) times.add(t);
      }
    }
    previous = k;
  }
  return [...times].sort((a, b) => a - b);
}

/**
 * Keys from anywhere (the user, the AI, an old file), made safe: sorted, inside the clip,
 * values clamped, unknown channels dropped, keys at the same moment merged, at most MAX_KEYS.
 * `notes` hears about anything that was changed.
 */
export function cleanKeys(
  raw: unknown,
  clipLength: number,
  notes: (text: string) => void = () => undefined,
): ClipKey[] {
  if (!Array.isArray(raw)) return [];
  const out: ClipKey[] = [];
  for (const item of raw.slice(0, MAX_KEYS * 2)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const tRaw = typeof r['t'] === 'number' && Number.isFinite(r['t']) ? r['t'] : null;
    if (tRaw === null) continue;
    // Rounded to 0.1 ms so times made by subtraction stay tidy (1.2, not 1.2000000000000002).
    const t = Math.round(Math.min(Math.max(tRaw, 0), Math.max(0, clipLength)) * 10000) / 10000;
    if (t !== tRaw) notes(`A keyframe at ${tRaw.toFixed(2)} s was moved inside the clip.`);
    const poseRaw = (r['pose'] && typeof r['pose'] === 'object' ? r['pose'] : {}) as Record<string, unknown>;
    const pose: Partial<Pose> = {};
    for (const [name, value] of Object.entries(poseRaw)) {
      const ch = name as Channel;
      if (!ANIMATED_CHANNELS.includes(ch)) {
        notes(`Keyframes can't animate "${name}" yet (they do ${ANIMATED_CHANNELS.join(', ')}).`);
        continue;
      }
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const [lo, hi] = LIMITS[ch];
      pose[ch] = Math.min(Math.max(value, lo), hi);
      if (pose[ch] !== value) notes(`Keyframe ${name} ${value} was kept within ${lo}..${hi}.`);
    }
    if (Object.keys(pose).length === 0) continue;
    const easeName = EASES.includes(r['ease'] as Ease) ? (r['ease'] as Ease) : undefined;
    const same = out.find((k) => Math.abs(k.t - t) < KEY_SNAP_SEC);
    if (same) {
      same.pose = { ...same.pose, ...pose };
      if (easeName) same.ease = easeName;
    } else out.push({ t, pose, ...(easeName ? { ease: easeName } : {}) });
  }
  out.sort((a, b) => a.t - b.t);
  if (out.length > MAX_KEYS) notes(`Only the first ${MAX_KEYS} keyframes were kept.`);
  return out.slice(0, MAX_KEYS);
}

/** The key at a moment (within KEY_SNAP_SEC), if there is one. */
export function keyAt(keys: readonly ClipKey[] | undefined, t: number): ClipKey | undefined {
  return keys?.find((k) => Math.abs(k.t - t) < KEY_SNAP_SEC);
}

/** Keys with the pose at `t` set (merged into a key already there, or a new key). */
export function withKey(keys: readonly ClipKey[] | undefined, t: number, pose: Partial<Pose>): ClipKey[] {
  const list = [...(keys ?? [])];
  const i = list.findIndex((k) => Math.abs(k.t - t) < KEY_SNAP_SEC);
  if (i >= 0) list[i] = { ...list[i]!, pose: { ...list[i]!.pose, ...pose } };
  else list.push({ t, pose });
  return list.sort((a, b) => a.t - b.t);
}

/** Every animated channel of a pose, as a key's pose (so a new key holds exactly what shows). */
export function fullPose(pose: Pose): Partial<Pose> {
  const out: Partial<Pose> = {};
  for (const ch of ANIMATED_CHANNELS) out[ch] = Math.round(pose[ch] * 10000) / 10000;
  return out;
}

/**
 * The keys of the part of a clip from `from` to `to` (clip seconds), timed from that part's
 * start. Used when a clip is split or trimmed, so what shows doesn't move: keys outside are
 * replaced by keys at the new edges holding the pose that showed there.
 */
export function sliceKeys(
  keys: readonly ClipKey[] | undefined,
  from: number,
  to: number,
): ClipKey[] | undefined {
  if (!keys || keys.length === 0) return undefined;
  const inside = keys
    .filter((k) => k.t >= from - 1e-6 && k.t <= to + 1e-6)
    .map((k) => ({ ...k, t: Math.max(0, k.t - from) }));
  const out = [...inside];
  if (keys.some((k) => k.t < from - 1e-6) && !inside.some((k) => k.t < KEY_SNAP_SEC))
    out.unshift({ t: 0, pose: fullPose(keyPoseAt(keys, from)) });
  if (keys.some((k) => k.t > to + 1e-6) && !inside.some((k) => Math.abs(k.t - (to - from)) < KEY_SNAP_SEC))
    out.push({ t: to - from, pose: fullPose(keyPoseAt(keys, to)), ease: 'linear' });
  return out;
}

/** `{ keys }` for a clip part (see sliceKeys), or nothing when the clip has no keys. */
export function keysOfPart(
  keys: readonly ClipKey[] | undefined,
  from: number,
  to: number,
): { keys?: ClipKey[] } {
  const sliced = sliceKeys(keys, from, to);
  return sliced ? { keys: sliced } : {};
}

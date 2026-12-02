import { CHANNELS, REST, type Ease, type MotionSpec, type PhaseName, type Pose } from './MotionSpec';

const c1 = 1.70158;
const c3 = c1 + 1;

const EASING: Record<Ease, (t: number) => number> = {
  linear: (t) => t,
  in: (t) => t * t * t,
  out: (t) => 1 - (1 - t) ** 3,
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  outBack: (t) => 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2,
  inBack: (t) => c3 * t * t * t - c1 * t * t,
};

export function ease(name: Ease, t: number): number {
  return EASING[name](Math.min(1, Math.max(0, t)));
}

/**
 * The pose of a clip `progress` (0..1) of the way through one phase of a motion. Pure: the
 * preview and the export both call this, so they agree. A missing phase means the rest pose.
 */
export function evalMotion(spec: MotionSpec, phase: PhaseName, progress: number): Pose {
  const p = spec[phase];
  if (!p) return { ...REST };
  const k = ease(p.ease, progress);
  const pose = { ...REST };
  for (const ch of CHANNELS) {
    const from = p.from[ch] ?? REST[ch];
    const to = p.to[ch] ?? REST[ch];
    pose[ch] = from + (to - from) * k;
  }
  return pose;
}

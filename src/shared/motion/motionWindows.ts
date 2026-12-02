import { clipDuration, clipEnd } from '../timeline/timeline';
import type { Box } from '../timeline/geometry';
import type { Clip, Row, Version } from '../types/project';
import { findBuiltinMotion, type MotionLookup } from './builtins';
import { evalMotion } from './evalMotion';
import { REST, type MotionSpec, type PhaseName, type Pose } from './MotionSpec';

/** A transition is "at a cut" when a clip starts or ends within this many seconds of it. */
export const CUT_TOLERANCE_SEC = 0.02;

/** A stretch of one clip during which a motion plays. */
export interface MotionWindow {
  spec: MotionSpec;
  phase: PhaseName;
  startSec: number;
  endSec: number;
}

/**
 * Where motion plays on this clip. A transition at a cut plays `out` on the clip that ends there
 * and `in` on the clip that starts there; the two share the transition's length (half each). At an
 * edge with no neighbour (the first or last clip) the one clip gets all of it. Nothing overlaps,
 * so no extra source footage is needed.
 */
export function windowsOf(
  version: Version,
  row: Row,
  clip: Clip,
  lookup: MotionLookup = findBuiltinMotion,
): MotionWindow[] {
  const out: MotionWindow[] = [];
  const length = clipDuration(clip);
  const end = clipEnd(clip);
  for (const t of version.transitions) {
    if (t.rowId !== row.id) continue;
    const spec = t.motion ?? lookup(t.type);
    if (!spec) continue;
    const others = row.clips.filter((c) => c.id !== clip.id);
    if (Math.abs(t.atSec - clip.startSec) <= CUT_TOLERANCE_SEC && spec.in) {
      const hasPrevious = others.some((c) => Math.abs(clipEnd(c) - t.atSec) <= CUT_TOLERANCE_SEC);
      const len = Math.min(hasPrevious ? t.durationSec / 2 : t.durationSec, length / 2);
      if (len > 0) out.push({ spec, phase: 'in', startSec: clip.startSec, endSec: clip.startSec + len });
    }
    if (Math.abs(t.atSec - end) <= CUT_TOLERANCE_SEC && spec.out) {
      const hasNext = others.some((c) => Math.abs(c.startSec - t.atSec) <= CUT_TOLERANCE_SEC);
      const len = Math.min(hasNext ? t.durationSec / 2 : t.durationSec, length / 2);
      if (len > 0) out.push({ spec, phase: 'out', startSec: end - len, endSec: end });
    }
  }
  return out.sort((a, b) => a.startSec - b.startSec);
}

/** The pose inside one window at time t (clamped to the window). */
export function poseInWindow(w: MotionWindow, t: number): Pose {
  const progress = (t - w.startSec) / (w.endSec - w.startSec);
  return evalMotion(w.spec, w.phase, progress);
}

/** The pose of a clip at time t: rest unless t is inside one of its windows. */
export function poseAt(windows: readonly MotionWindow[], t: number): Pose {
  for (const w of windows) if (t >= w.startSec && t <= w.endSec) return poseInWindow(w, t);
  return { ...REST };
}

/** Where a picture box ends up with a pose applied (its centre moves, its size scales). */
export function poseBox(box: Box, pose: Pose): Box {
  const width = box.width * pose.scale;
  const height = box.height * pose.scale;
  const cx = box.left + box.width / 2 + pose.x;
  const cy = box.top + box.height / 2 + pose.y;
  return { left: cx - width / 2, top: cy - height / 2, width, height };
}

import { findBuiltinMotion, type MotionLookup } from '../motion/builtins';
import { poseAt, windowsOf } from '../motion/motionWindows';
import { keyPoseAt, stackPoses } from '../motion/keyframes';
import { REST, type Pose } from '../motion/MotionSpec';
import type { Clip, ClipTransform, MediaItem, Row, Version } from '../types/project';
import { clipAt, transformOf } from './timeline';

/**
 * Where a clip's picture is posed at time t: its keyframes, with a transition's move on top
 * (pictures only). Sound clips stay at rest. Export samples this same function.
 */
export function poseOf(
  version: Version,
  row: Row,
  clip: Clip,
  t: number,
  motions: MotionLookup = findBuiltinMotion,
): Pose {
  if (row.kind === 'sound') return { ...REST };
  const keyed = keyPoseAt(clip.keys, t - clip.startSec);
  if (row.kind !== 'video') return keyed;
  return stackPoses(keyed, poseAt(windowsOf(version, row, clip, motions), t));
}

/** One thing that is visible or audible at a moment on the timeline. */
export interface ActiveLayer {
  clip: Clip;
  row: Row;
  media: MediaItem | undefined;
  /** Where in the source file this moment is. */
  sourceSec: number;
  /** 0 = bottom. Only meaningful for pictures. */
  depth: number;
  transform: ClipTransform;
  /** Where keyframes and transitions have moved the picture right now (rest = not moved). */
  pose: Pose;
  /** 0..2 after row mute. */
  volume: number;
}

export interface Frame {
  pictures: ActiveLayer[];
  sounds: ActiveLayer[];
}

/**
 * What plays at time t: pictures bottom to top, plus sounds. Used by the preview now,
 * and by export later, so both agree on what the timeline means.
 * Rows higher in the list draw on top. Hidden picture rows don't show; hidden sound rows are muted.
 */
export function frameAt(
  version: Version,
  media: readonly MediaItem[],
  t: number,
  motions: MotionLookup = findBuiltinMotion,
): Frame {
  const byId = new Map(media.map((m) => [m.id, m]));
  const pictures: ActiveLayer[] = [];
  const sounds: ActiveLayer[] = [];
  const rows = version.rows;

  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]!;
    const clip = clipAt(row, t);
    if (!clip) continue;
    const item = clip.mediaId ? byId.get(clip.mediaId) : undefined;
    const layer: ActiveLayer = {
      clip,
      row,
      media: item,
      sourceSec: clip.inSec + (t - clip.startSec),
      depth: rows.length - 1 - i,
      transform: transformOf(clip),
      pose: poseOf(version, row, clip, t, motions),
      volume: row.hidden ? 0 : (clip.volume ?? 1),
    };
    if (row.kind === 'sound') {
      sounds.push(layer);
    } else if (!row.hidden) {
      pictures.push(layer);
      // Video clips carry their own sound.
      if (item?.kind === 'video' && item.info?.hasAudio) sounds.push(layer);
    }
  }
  return { pictures, sounds };
}

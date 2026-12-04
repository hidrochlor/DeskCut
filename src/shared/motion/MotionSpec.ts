/**
 * A motion spec: data that describes how a clip moves in or out (or how two clips swap).
 * The AI can author one; DeskCut reads it with `evalMotion` for the preview and compiles the very
 * same numbers for export. It is a fixed vocabulary, never code.
 */

/** How the picture is placed at one moment. The rest pose is "as the clip normally sits". */
export interface Pose {
  /** Offset as a fraction of the frame width (1 = one full frame to the right). */
  x: number;
  /** Offset as a fraction of the frame height (1 = one full frame down). */
  y: number;
  /** 1 = normal size. */
  scale: number;
  /** Degrees, clockwise. */
  rotation: number;
  /** 0 = invisible, 1 = fully visible. */
  opacity: number;
  /** Blur radius as a fraction of the frame height. */
  blur: number;
  /** How much is revealed from the left, 0..1 (1 = all). */
  wipe: number;
}

export type Channel = keyof Pose;

export const REST: Readonly<Pose> = {
  x: 0,
  y: 0,
  scale: 1,
  rotation: 0,
  opacity: 1,
  blur: 0,
  wipe: 1,
};

/** Allowed range per channel (values outside are clamped when reading untrusted data). */
export const LIMITS: Readonly<Record<Channel, readonly [number, number]>> = {
  x: [-2, 2],
  y: [-2, 2],
  scale: [0, 4],
  rotation: [-360, 360],
  opacity: [0, 1],
  blur: [0, 0.1],
  wipe: [0, 1],
};

export const CHANNELS = Object.keys(REST) as Channel[];

/**
 * Channels both the preview and the export can do today. The others are part of the format but
 * are refused when reading a spec, so the two renderers never disagree.
 */
export const ANIMATED_CHANNELS: readonly Channel[] = ['x', 'y', 'scale', 'opacity', 'rotation', 'blur'];

export const EASES = ['linear', 'in', 'out', 'inOut', 'outBack', 'inBack'] as const;
export type Ease = (typeof EASES)[number];

export const MAX_PHASE_SECONDS = 3;
export const MIN_PHASE_SECONDS = 0.05;

/** One move: from one pose to another over `dur` seconds. Channels left out stay at rest. */
export interface MotionPhase {
  dur: number;
  ease: Ease;
  from: Partial<Pose>;
  to: Partial<Pose>;
}

export type PhaseName = 'in' | 'out';

export interface MotionSpec {
  /** Lowercase letters, digits and dashes. */
  id: string;
  name: string;
  /** Plays as a clip arrives (or as the second clip of a transition arrives). */
  in?: MotionPhase;
  /** Plays as a clip leaves (or as the first clip of a transition leaves). */
  out?: MotionPhase;
}

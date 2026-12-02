import type { MotionSpec } from './MotionSpec';

/**
 * The transitions DeskCut ships with. They are motion specs like any the AI could make, so
 * built-in and AI-made transitions take exactly the same path through preview and export.
 * A transition at a cut plays `out` on the clip before it and `in` on the clip after it.
 */
export const BUILTIN_MOTIONS: readonly MotionSpec[] = [
  {
    id: 'fade',
    name: 'Fade',
    out: { dur: 0.5, ease: 'in', from: {}, to: { opacity: 0 } },
    in: { dur: 0.5, ease: 'out', from: { opacity: 0 }, to: {} },
  },
  {
    id: 'slide-left',
    name: 'Slide left',
    out: { dur: 0.5, ease: 'in', from: {}, to: { x: -1 } },
    in: { dur: 0.5, ease: 'out', from: { x: 1 }, to: {} },
  },
  {
    id: 'slide-right',
    name: 'Slide right',
    out: { dur: 0.5, ease: 'in', from: {}, to: { x: 1 } },
    in: { dur: 0.5, ease: 'out', from: { x: -1 }, to: {} },
  },
  {
    id: 'slide-up',
    name: 'Slide up',
    out: { dur: 0.5, ease: 'in', from: {}, to: { y: -1 } },
    in: { dur: 0.5, ease: 'out', from: { y: 1 }, to: {} },
  },
  {
    id: 'slide-down',
    name: 'Slide down',
    out: { dur: 0.5, ease: 'in', from: {}, to: { y: 1 } },
    in: { dur: 0.5, ease: 'out', from: { y: -1 }, to: {} },
  },
  {
    id: 'zoom',
    name: 'Zoom',
    out: { dur: 0.5, ease: 'in', from: {}, to: { scale: 1.6, opacity: 0 } },
    in: { dur: 0.5, ease: 'out', from: { scale: 0.6, opacity: 0 }, to: {} },
  },
];

/** Finds a motion by id: DeskCut's own, then the ones saved in the project. */
export type MotionLookup = (id: string) => MotionSpec | undefined;

export const findBuiltinMotion: MotionLookup = (id) => BUILTIN_MOTIONS.find((m) => m.id === id);

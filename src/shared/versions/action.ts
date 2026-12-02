import type { FocusKey } from '../types/project';
import { simplifyFocus } from '../timeline/geometry';

/** Where the action is in a video file, over time (from how the picture changes). */
export interface ActionTrack {
  schemaVersion: 1;
  /** Samples per second. */
  rate: number;
  /** For each sample: the middle of the action, 0..1 of the picture's width. */
  x: number[];
}

export const ACTION_RATE = 2;
export const ACTION_WIDTH = 64;
export const ACTION_HEIGHT = 36;

export interface TrackOptions {
  /** How much of the picture's width the crop shows (the window the action should fit in). */
  window: number;
  /** Fastest the crop may pan, in picture widths per second (keeps it calm). */
  maxSpeed: number;
  /** Below this much change per pixel, nothing is happening: keep looking where we were. */
  quiet: number;
}

const DEFAULTS: TrackOptions = { window: 0.45, maxSpeed: 0.18, quiet: 2.5 };

/**
 * Builds a track from small grey frames (ACTION_WIDTH × ACTION_HEIGHT, one byte per pixel):
 * per frame, the window position that holds the most change since the last frame, then
 * smoothed and speed-limited so the crop glides instead of jumping.
 */
export class ActionTracker {
  private previous: Uint8Array | null = null;
  private readonly raw: number[] = [];
  private readonly options: TrackOptions;

  constructor(options: Partial<TrackOptions> = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  push(frame: Uint8Array): void {
    const prev = this.previous;
    this.previous = frame;
    if (!prev) {
      this.raw.push(Number.NaN);
      return;
    }
    const cols = new Float64Array(ACTION_WIDTH);
    let total = 0;
    for (let y = 0; y < ACTION_HEIGHT; y++) {
      for (let x = 0; x < ACTION_WIDTH; x++) {
        const i = y * ACTION_WIDTH + x;
        const d = Math.abs(frame[i]! - prev[i]!);
        cols[x] = (cols[x] ?? 0) + d;
        total += d;
      }
    }
    if (total / (ACTION_WIDTH * ACTION_HEIGHT) < this.options.quiet) {
      this.raw.push(Number.NaN);
      return;
    }
    const span = Math.max(1, Math.round(this.options.window * ACTION_WIDTH));
    let sum = 0;
    for (let x = 0; x < span; x++) sum += cols[x]!;
    let best = sum;
    let bestAt = 0;
    for (let x = span; x < ACTION_WIDTH; x++) {
      sum += cols[x]! - cols[x - span]!;
      if (sum > best) {
        best = sum;
        bestAt = x - span + 1;
      }
    }
    this.raw.push((bestAt + span / 2) / ACTION_WIDTH);
  }

  finish(): ActionTrack {
    const { maxSpeed } = this.options;
    const step = maxSpeed / ACTION_RATE;
    const x: number[] = [];
    let at = 0.5;
    // Hold through quiet stretches; ease towards the action, never faster than maxSpeed.
    for (const target of this.raw) {
      const goal = Number.isNaN(target) ? at : at + (target - at) * 0.5;
      at += Math.max(-step, Math.min(step, goal - at));
      x.push(Math.round(at * 1000) / 1000);
    }
    return { schemaVersion: 1, rate: ACTION_RATE, x };
  }
}

export function readActionTrack(raw: unknown): ActionTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Partial<ActionTrack>;
  if (t.schemaVersion !== 1 || typeof t.rate !== 'number' || t.rate <= 0 || !Array.isArray(t.x)) return null;
  if (!t.x.every((v) => typeof v === 'number' && v >= 0 && v <= 1)) return null;
  return { schemaVersion: 1, rate: t.rate, x: t.x };
}

/** Focus keys for the part of a file a clip uses, simplified to a few points. */
export function keysFromTrack(track: ActionTrack, inSec: number, outSec: number): FocusKey[] {
  const keys: FocusKey[] = [];
  const first = Math.max(0, Math.floor(inSec * track.rate));
  const last = Math.min(track.x.length - 1, Math.ceil(outSec * track.rate));
  for (let i = first; i <= last; i++) keys.push({ s: i / track.rate, x: track.x[i]! });
  return simplifyFocus(keys);
}

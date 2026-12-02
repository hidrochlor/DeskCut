import { round, stamp } from '@shared/mcp/describe';
import { frameAt } from '@shared/timeline/frameAt';
import { versionDuration } from '@shared/timeline/timeline';
import type { MediaItem, Project, Version } from '@shared/types/project';

export interface Peaks {
  peaksPerSecond: number;
  /** Linear peak level per bucket, 0..255. */
  data: Uint8Array;
}

export interface LevelsOptions {
  from?: number;
  to?: number;
  every?: number;
}

export interface LevelsResult {
  from: number;
  to: number;
  every: number;
  /** Loudest level in each step, dB (0 = full scale, -60 = silence). */
  levels: Array<{ at: number; label: string; db: number }>;
  quiet: Array<{ from: number; to: number; label: string; length: number }>;
  /** Files whose sound levels aren't measured yet. */
  notReady: string[];
  note: string;
}

const FINE = 0.1;
const FLOOR_DB = -60;
const QUIET_DB = -40;
const QUIET_MIN_SEC = 1;
const MAX_ROWS = 600;

export function toDb(level: number): number {
  return level <= 0 ? FLOOR_DB : Math.max(FLOOR_DB, Math.round(20 * Math.log10(level) * 10) / 10);
}

/**
 * Loudness of the whole timeline over time, from the waveform peaks made at import.
 * Every audible layer at a moment counts (sound rows plus the sound of video clips),
 * combined as a power sum and scaled by clip volume. Hidden sound rows are silent.
 */
export function timelineLevels(
  project: Project,
  version: Version,
  peaksFor: (item: MediaItem) => Peaks | null,
  options: LevelsOptions = {},
): LevelsResult {
  const end = versionDuration(version);
  const from = Math.max(0, Math.min(options.from ?? 0, end));
  const to = Math.max(from, Math.min(options.to ?? end, end));
  let every = Math.max(FINE, options.every ?? 1);
  if ((to - from) / every > MAX_ROWS) every = Math.ceil(((to - from) / MAX_ROWS) * 10) / 10;

  const notReady = new Set<string>();
  const fine: number[] = [];
  for (let t = from; t < to - 1e-9; t += FINE) {
    let power = 0;
    for (const layer of frameAt(version, project.media, t).sounds) {
      const item = layer.media;
      if (!item || layer.volume <= 0) continue;
      const peaks = peaksFor(item);
      if (!peaks) {
        notReady.add(item.name ?? item.id);
        continue;
      }
      const a = Math.floor(layer.sourceSec * peaks.peaksPerSecond);
      const b = Math.max(a + 1, Math.floor((layer.sourceSec + FINE) * peaks.peaksPerSecond));
      let peak = 0;
      for (let i = a; i < b && i < peaks.data.length; i += 1) peak = Math.max(peak, peaks.data[i] ?? 0);
      const level = (peak / 255) * layer.volume;
      power += level * level;
    }
    fine.push(Math.min(1, Math.sqrt(power)));
  }

  const perStep = Math.max(1, Math.round(every / FINE));
  const levels: LevelsResult['levels'] = [];
  for (let i = 0; i < fine.length; i += perStep) {
    const at = from + i * FINE;
    levels.push({ at: round(at), label: stamp(at), db: toDb(Math.max(...fine.slice(i, i + perStep))) });
  }

  const quiet: LevelsResult['quiet'] = [];
  let start = -1;
  const close = (endIndex: number): void => {
    if (start < 0) return;
    const a = from + start * FINE;
    const b = from + endIndex * FINE;
    if (b - a >= QUIET_MIN_SEC - 1e-9)
      quiet.push({ from: round(a), to: round(b), label: `${stamp(a)}–${stamp(b)}`, length: round(b - a, 1) });
    start = -1;
  };
  fine.forEach((level, i) => {
    if (toDb(level) < QUIET_DB) {
      if (start < 0) start = i;
    } else close(i);
  });
  close(fine.length);

  return {
    from: round(from),
    to: round(to),
    every: round(every, 1),
    levels,
    quiet,
    notReady: [...notReady],
    note: `dB per ${round(every, 1)} s step (loudest moment in the step). Quiet = below ${QUIET_DB} dB for at least ${QUIET_MIN_SEC} s.`,
  };
}

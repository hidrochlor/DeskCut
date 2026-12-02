import { frameAt } from '../timeline/frameAt';
import { clipDuration, clipEnd, sortClips, versionDuration } from '../timeline/timeline';
import type { Clip, MediaItem, Row, Version } from '../types/project';

/** Waveform levels made at import: linear peak per bucket, 0..255. */
export interface Peaks {
  peaksPerSecond: number;
  data: Uint8Array;
}

/** A volume change over time: at `t` seconds on the timeline, multiply by `gain`. */
export interface GainKey {
  t: number;
  gain: number;
}

export const FADE_CHOICES = [0, 0.5, 1, 2] as const;
export const MAX_FADE_SEC = 10;

/** How ducking behaves (the same numbers drive the preview and the export). */
export const DUCK = {
  /** Speech louder than this counts as someone talking. */
  thresholdDb: -32,
  /** How much quieter the music gets (0.3 ≈ −10 dB). */
  gain: 0.3,
  /** Seconds to get quieter / to come back. */
  attack: 0.15,
  release: 0.6,
  /** Pauses shorter than this don't bring the music back. */
  hold: 0.4,
  /** Measured every … seconds. */
  step: 0.1,
};

/** Fade in/out gain for a clip at timeline time t (1 outside the fades). */
export function fadeGain(clip: Clip, t: number): number {
  const length = clipDuration(clip);
  const fi = Math.min(clip.fadeInSec ?? 0, length / 2);
  const fo = Math.min(clip.fadeOutSec ?? 0, length / 2);
  const into = t - clip.startSec;
  const left = clipEnd(clip) - t;
  let g = 1;
  if (fi > 0 && into < fi) g = Math.min(g, Math.max(0, into / fi));
  if (fo > 0 && left < fo) g = Math.min(g, Math.max(0, left / fo));
  return g;
}

/**
 * When someone talks: every audible layer that isn't on a ducked clip counts as speech.
 * Returns how loud the speech is at each step (0..1).
 */
function speechLevels(
  version: Version,
  media: readonly MediaItem[],
  peaksOf: (item: MediaItem) => Peaks | null,
): number[] {
  const end = versionDuration(version);
  const out: number[] = [];
  for (let t = 0; t < end; t += DUCK.step) {
    let power = 0;
    for (const layer of frameAt(version, media, t).sounds) {
      if (layer.clip.duck || !layer.media || layer.volume <= 0) continue;
      const peaks = peaksOf(layer.media);
      if (!peaks) continue;
      const a = Math.floor(layer.sourceSec * peaks.peaksPerSecond);
      const b = Math.max(a + 1, Math.floor((layer.sourceSec + DUCK.step) * peaks.peaksPerSecond));
      let peak = 0;
      for (let i = a; i < b && i < peaks.data.length; i++) peak = Math.max(peak, peaks.data[i] ?? 0);
      const level = (peak / 255) * layer.volume;
      power += level * level;
    }
    out.push(Math.sqrt(power));
  }
  return out;
}

/**
 * The ducking curve for a version: 1 when nobody talks, DUCK.gain while they do, with smooth
 * slopes. Only a few points are kept (where the slope changes).
 */
export function duckEnvelope(
  version: Version,
  media: readonly MediaItem[],
  peaksOf: (item: MediaItem) => Peaks | null,
): GainKey[] {
  if (!version.rows.some((r) => r.kind !== 'text' && r.clips.some((c) => c.duck))) return [];
  const levels = speechLevels(version, media, peaksOf);
  const threshold = Math.pow(10, DUCK.thresholdDb / 20);
  // Talking, with short pauses bridged.
  const talking = levels.map((l) => l >= threshold);
  const holdSteps = Math.round(DUCK.hold / DUCK.step);
  for (let i = 0, last = -Infinity; i < talking.length; i++) {
    if (levels[i]! >= threshold) last = i;
    else if (i - last <= holdSteps) talking[i] = true;
  }
  // Gain per step, moving at most attack/release speed.
  const down = (1 - DUCK.gain) / Math.max(1, DUCK.attack / DUCK.step);
  const up = (1 - DUCK.gain) / Math.max(1, DUCK.release / DUCK.step);
  const gains: number[] = [];
  let g = 1;
  for (const on of talking) {
    g = on ? Math.max(DUCK.gain, g - down) : Math.min(1, g + up);
    gains.push(g);
  }
  // Keep the corners only.
  const keys: GainKey[] = [];
  gains.forEach((v, i) => {
    const prev = gains[i - 1];
    const next = gains[i + 1];
    if (i === 0 || next === undefined || Math.abs(v - prev! - (next - v)) > 1e-6)
      keys.push({ t: round3(i * DUCK.step), gain: round3(v) });
  });
  return keys;
}

/** The envelope's gain at time t (linear between keys; 1 when there is none). */
export function gainAt(keys: readonly GainKey[], t: number): number {
  if (keys.length === 0) return 1;
  if (t <= keys[0]!.t) return keys[0]!.gain;
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!;
    if (t <= b.t) {
      const a = keys[i - 1]!;
      return a.gain + ((b.gain - a.gain) * (t - a.t)) / Math.max(1e-9, b.t - a.t);
    }
  }
  return keys.at(-1)!.gain;
}

/** The part of an envelope a clip covers, as keys in seconds from the clip's start. */
export function clipEnvelope(keys: readonly GainKey[], clip: Clip): GainKey[] {
  const start = clip.startSec;
  const end = clipEnd(clip);
  const inside = keys
    .filter((k) => k.t > start && k.t < end)
    .map((k) => ({ t: round3(k.t - start), gain: k.gain }));
  return [
    { t: 0, gain: round3(gainAt(keys, start)) },
    ...inside,
    { t: round3(end - start), gain: round3(gainAt(keys, end)) },
  ];
}

/** Rows that have ducked clips (shown as "lowers itself" in the Sound panel). */
export function duckedRows(version: Version): Row[] {
  return version.rows.filter((r) => r.clips.some((c) => c.duck));
}

/** Clips on a row, in order; kept here so callers don't need the timeline module. */
export function clipsOf(row: Row): Clip[] {
  return sortClips(row.clips);
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

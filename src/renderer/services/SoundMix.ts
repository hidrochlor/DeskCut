import { duckEnvelope, type GainKey, type Peaks } from '@shared/sound/sound';
import type { MediaItem, Version } from '@shared/types/project';
import { WaveformCache } from '../timeline/waveforms';

/**
 * The preview's share of the sound mix: the "lower it when someone talks" curve, worked out
 * from the same waveform levels and the same function the export uses.
 */
export class SoundMix {
  private readonly peaks = new Map<string, Peaks | null>();
  private readonly loading = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private last: { version: Version; media: readonly MediaItem[]; keys: GainKey[] } | null = null;

  constructor(private readonly waveforms: WaveformCache = new WaveformCache()) {}

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The ducking curve for a version (empty until levels have loaded, or when nothing ducks). */
  envelope(version: Version, media: readonly MediaItem[]): GainKey[] {
    if (this.last && this.last.version === version && this.last.media === media) return this.last.keys;
    if (!version.rows.some((r) => r.clips.some((c) => c.duck))) {
      this.last = { version, media, keys: [] };
      return [];
    }
    for (const item of media) this.load(item);
    const keys = duckEnvelope(version, media, (item) => this.peaks.get(item.id) ?? null);
    this.last = { version, media, keys };
    return keys;
  }

  private load(item: MediaItem): void {
    if (!item.waveformPath || this.peaks.has(item.id) || this.loading.has(item.id)) return;
    this.loading.add(item.id);
    void this.waveforms.get(item.waveformPath).then((p) => {
      this.loading.delete(item.id);
      this.peaks.set(item.id, p);
      this.last = null;
      this.listeners.forEach((l) => l());
    });
  }
}

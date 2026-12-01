import type { WaveformData } from '@shared/types/media';

/**
 * Turns a stream of raw 16-bit sound samples into waveform peaks (one per bucket),
 * without keeping the whole sound in memory.
 */
export class PeakAccumulator {
  private readonly peaks: number[] = [];
  private bucketMax = 0;
  private bucketCount = 0;
  private leftover: Buffer | null = null;
  private samplesSeen = 0;

  constructor(
    private readonly sampleRate: number,
    readonly peaksPerSecond: number,
  ) {}

  private get bucketSize(): number {
    return Math.max(1, Math.round(this.sampleRate / this.peaksPerSecond));
  }

  get samples(): number {
    return this.samplesSeen;
  }

  push(chunk: Buffer): void {
    let data = chunk;
    if (this.leftover) {
      data = Buffer.concat([this.leftover, chunk]);
      this.leftover = null;
    }
    const usable = data.length - (data.length % 2);
    if (usable < data.length) this.leftover = data.subarray(usable);

    const size = this.bucketSize;
    for (let i = 0; i < usable; i += 2) {
      const level = Math.abs(data.readInt16LE(i)) / 32768;
      if (level > this.bucketMax) this.bucketMax = level;
      this.bucketCount += 1;
      this.samplesSeen += 1;
      if (this.bucketCount === size) this.flushBucket();
    }
  }

  /** Finishes the last partial bucket and returns peak levels 0..1. */
  finish(): number[] {
    if (this.bucketCount > 0) this.flushBucket();
    return [...this.peaks];
  }

  toWaveformData(): WaveformData {
    const bytes = Uint8Array.from(this.finish(), (p) => Math.round(p * 255));
    return { version: 1, peaksPerSecond: this.peaksPerSecond, data: Buffer.from(bytes).toString('base64') };
  }

  private flushBucket(): void {
    this.peaks.push(this.bucketMax);
    this.bucketMax = 0;
    this.bucketCount = 0;
  }
}

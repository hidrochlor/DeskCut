/** What DeskCut learned about a file when it was imported (from ffprobe). */
export interface MediaInfo {
  durationSec: number;
  hasVideo: boolean;
  hasAudio: boolean;
  /** Size as shown on screen, after rotation. */
  width?: number;
  height?: number;
  /** Average frames per second. */
  fps?: number;
  /**
   * The file records frames at uneven times (common for phone and screen recordings).
   * Editing copies and exports always come out at a constant rate, which fixes audio drift.
   */
  variableFrameRate: boolean;
  videoCodec?: string;
  audioCodec?: string;
  /** Rotation stored in the file, in degrees. */
  rotation: 0 | 90 | 180 | 270;
}

/** The work done for each file after import, in this order. */
export type PrepareStep = 'thumbnail' | 'waveform' | 'proxy';

export type JobState = 'queued' | 'running' | 'done' | 'failed';

export interface PrepareJob {
  mediaId: string;
  step: PrepareStep;
  state: JobState;
  /** 0..1 */
  progress: number;
  error?: string;
}

/** Waveform file format (JSON). Versioned like every saved file. */
export interface WaveformData {
  version: 1;
  peaksPerSecond: number;
  /** Peak levels 0..255, one byte per bucket, base64-encoded. */
  data: string;
}

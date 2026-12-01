import { rename, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { ImportSource, MediaEvent } from '@shared/ipc';
import { createId } from '@shared/id';
import { fileNameOf, kindFromExtension } from '@shared/media/fileTypes';
import { requiredSteps } from '@shared/media/mediaStatus';
import type { PrepareJob, PrepareStep } from '@shared/types/media';
import type { MediaItem, MediaKind } from '@shared/types/project';
import type { FfmpegPaths } from '../ffmpeg/FfmpegLocator';
import {
  CancelledError,
  clamp01,
  FfmpegProgressParser,
  ProgramMissingError,
  runProcess,
} from '../ffmpeg/runProcess';
import type { JobQueue } from '../jobs/JobQueue';
import { proxyArgs, thumbnailArgs, WAVEFORM_SAMPLE_RATE, waveformArgs } from './ffmpegArgs';
import { MediaCache } from './MediaCache';
import { PeakAccumulator } from './PeakAccumulator';
import { probeFile } from './probe';

export interface MediaServiceDeps {
  ffmpeg: FfmpegPaths;
  cache: MediaCache;
  queue: JobQueue;
  /** Sends progress and results to the UI. */
  emit(event: MediaEvent): void;
  /** Lets the media protocol serve this original file to the UI. */
  allowPath(path: string): void;
}

/** Fast, visible work first; the slow editing copy last. */
const PRIORITY: Record<PrepareStep, number> = { thumbnail: 0, waveform: 1, proxy: 2 };
const PEAKS_PER_SECOND = 50;
const PROGRESS_INTERVAL_MS = 250;
const FFMPEG_MISSING = 'FFmpeg is missing. In the project folder, run "npm run setup", then restart DeskCut.';

/**
 * Imports files and prepares them for editing:
 *   read file info → thumbnail → waveform → light editing copy (proxy).
 * Outputs are cached per file, so re-importing an unchanged file is instant.
 */
export class MediaService {
  private readonly known = new Map<string, MediaItem>();

  constructor(private readonly deps: MediaServiceDeps) {}

  async importPaths(paths: readonly string[], source: ImportSource): Promise<MediaItem[]> {
    const added: MediaItem[] = [];
    for (const path of new Set(paths.map((p) => resolve(p)))) {
      const item = await this.importOne(path, source);
      if (item) added.push(item);
    }
    return added;
  }

  cancelAll(): void {
    this.deps.queue.cancelAll();
  }

  private async importOne(path: string, source: ImportSource): Promise<MediaItem | null> {
    const guess = kindFromExtension(path);
    if (!guess) return this.skip(path, 'Not a supported file type.');

    let info;
    let fingerprint: string;
    let sizeBytes: number;
    try {
      const st = await stat(path);
      if (!st.isFile()) return this.skip(path, 'Not a file.');
      sizeBytes = st.size;
      fingerprint = MediaCache.fingerprint(path, st.size, st.mtimeMs);
      if (this.known.has(fingerprint)) return this.skip(path, 'Already imported.');
      info = await probeFile(this.deps.ffmpeg.ffprobe, path);
    } catch (error) {
      if (error instanceof ProgramMissingError) return this.skip(path, FFMPEG_MISSING);
      return this.skip(path, `Couldn't read this file (${errorMessage(error)}).`);
    }

    const kind: MediaKind | null =
      guess === 'image' ? 'image' : info.hasVideo ? 'video' : info.hasAudio ? 'audio' : null;
    if (!kind) return this.skip(path, 'No picture or sound found in this file.');

    const { cache } = this.deps;
    const item: MediaItem = {
      id: createId('med'),
      path,
      kind,
      name: fileNameOf(path),
      sizeBytes,
      fingerprint,
      addedAt: new Date().toISOString(),
      info,
      ...(kind !== 'image' ? { durationSec: info.durationSec } : {}),
    };
    // Reuse anything made earlier for this exact file.
    const thumb = cache.existing(cache.thumbnailPath(fingerprint));
    const wave = cache.existing(cache.waveformPath(fingerprint));
    const proxy = cache.existing(cache.proxyPath(fingerprint));
    if (thumb) item.thumbnailPath = thumb;
    if (wave) item.waveformPath = wave;
    if (proxy) item.proxyPath = proxy;

    this.known.set(fingerprint, item);
    this.deps.allowPath(path);
    this.deps.emit({ type: 'added', item, source });
    this.prepare(item);
    return item;
  }

  private prepare(item: MediaItem): void {
    for (const step of requiredSteps(item)) {
      const done =
        step === 'thumbnail' ? item.thumbnailPath : step === 'waveform' ? item.waveformPath : item.proxyPath;
      if (!done) this.schedule(item, step);
    }
  }

  private schedule(item: MediaItem, step: PrepareStep): void {
    const report = (job: Omit<PrepareJob, 'mediaId' | 'step'>): void =>
      this.deps.emit({ type: 'job', job: { mediaId: item.id, step, ...job } });

    report({ state: 'queued', progress: 0 });
    this.deps.queue
      .add({
        id: `${item.id}:${step}`,
        priority: PRIORITY[step],
        run: (signal) => this.runStep(item, step, signal, report),
      })
      .then((outputPath) => {
        const patch: Partial<MediaItem> =
          step === 'thumbnail'
            ? { thumbnailPath: outputPath }
            : step === 'waveform'
              ? { waveformPath: outputPath }
              : { proxyPath: outputPath };
        Object.assign(item, patch);
        this.deps.emit({ type: 'updated', id: item.id, patch });
        report({ state: 'done', progress: 1 });
      })
      .catch((error: unknown) => {
        if (error instanceof CancelledError || (error instanceof Error && error.message === 'Cancelled.'))
          return;
        report({
          state: 'failed',
          progress: 0,
          error: error instanceof ProgramMissingError ? FFMPEG_MISSING : errorMessage(error),
        });
      });
  }

  private async runStep(
    item: MediaItem,
    step: PrepareStep,
    signal: AbortSignal,
    report: (job: Omit<PrepareJob, 'mediaId' | 'step'>) => void,
  ): Promise<string> {
    const { cache, ffmpeg } = this.deps;
    const fingerprint = item.fingerprint ?? MediaCache.fingerprint(item.path, item.sizeBytes ?? 0, 0);
    const info = item.info;
    if (!info) throw new Error('Missing file info.');

    let lastSent = 0;
    const progress = (fraction: number): void => {
      const now = Date.now();
      if (now - lastSent < PROGRESS_INTERVAL_MS && fraction < 1) return;
      lastSent = now;
      report({ state: 'running', progress: clamp01(fraction) });
    };
    report({ state: 'running', progress: 0 });

    switch (step) {
      case 'thumbnail': {
        const final = cache.thumbnailPath(fingerprint);
        const temp = final.replace(/\.jpg$/, '.tmp.jpg');
        await runProcess(
          ffmpeg.ffmpeg,
          thumbnailArgs(item.path, temp, info, item.kind === 'image' ? 'image' : 'video'),
          { signal },
        );
        await rename(temp, final);
        return final;
      }
      case 'waveform': {
        const final = cache.waveformPath(fingerprint);
        const peaks = new PeakAccumulator(WAVEFORM_SAMPLE_RATE, PEAKS_PER_SECOND);
        const expected = Math.max(1, info.durationSec * WAVEFORM_SAMPLE_RATE);
        await runProcess(ffmpeg.ffmpeg, waveformArgs(item.path), {
          signal,
          onStdout: (chunk) => {
            peaks.push(chunk);
            progress(peaks.samples / expected);
          },
        });
        const temp = `${final}.tmp`;
        await writeFile(temp, JSON.stringify(peaks.toWaveformData()));
        await rename(temp, final);
        return final;
      }
      case 'proxy': {
        const final = cache.proxyPath(fingerprint);
        const temp = final.replace(/\.mp4$/, '.tmp.mp4');
        const parser = new FfmpegProgressParser(info.durationSec, progress);
        await runProcess(ffmpeg.ffmpeg, proxyArgs(item.path, temp, info), {
          signal,
          onStdout: (c) => parser.push(c),
        });
        await rename(temp, final);
        return final;
      }
    }
  }

  private skip(path: string, reason: string): null {
    this.deps.emit({ type: 'skipped', path, reason });
    return null;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

import { existsSync, readFileSync } from 'node:fs';
import { rename, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  ACTION_HEIGHT,
  ACTION_RATE,
  ACTION_WIDTH,
  ActionTracker,
  readActionTrack,
  type ActionTrack,
} from '@shared/versions/action';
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
import {
  canTryQuickSync,
  photoCopyArgs,
  proxyArgs,
  thumbnailArgs,
  WAVEFORM_SAMPLE_RATE,
  waveformArgs,
} from './ffmpegArgs';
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

  /**
   * Switches to another project's files: forgets the previous project's imports (so the same
   * file can be imported into the new project), lets the UI load these files, and remakes any
   * thumbnail, waveform or editing copy that is no longer in the cache.
   * `missing` are media ids whose original can't be found; they're left alone.
   * Returns the items with paths to generated files that no longer exist removed.
   */
  useProject(items: readonly MediaItem[], missing: ReadonlySet<string> = new Set()): MediaItem[] {
    this.deps.queue.cancelAll();
    this.known.clear();
    const { cache } = this.deps;
    const checked = items.map((original) => {
      const item: MediaItem = { ...original };
      for (const key of ['thumbnailPath', 'waveformPath', 'proxyPath'] as const) {
        const path = item[key];
        if (path && !cache.existing(path)) delete item[key];
      }
      return item;
    });
    for (const item of checked) {
      if (missing.has(item.id)) continue;
      if (item.fingerprint) this.known.set(item.fingerprint, item);
      this.deps.allowPath(item.path);
    }
    // After the caller has replied to the UI, so the UI knows these items before job events arrive.
    setTimeout(() => {
      for (const item of checked) if (!missing.has(item.id)) this.prepare(item);
    }, 0);
    return checked;
  }

  /**
   * Points a media item at a file in a new place (after the user found a moved file).
   * Keeps its fingerprint, so editing copies made earlier are still used.
   */
  async relink(item: MediaItem, path: string): Promise<Partial<MediaItem>> {
    const full = resolve(path);
    const kind = kindFromExtension(full);
    const expected = item.kind === 'audio' ? 'audio' : item.kind === 'image' ? 'image' : 'video';
    if (kind !== expected && !(expected === 'video' && kind === 'audio')) {
      throw new Error(`That doesn't look like the same kind of file (expected ${expected}).`);
    }
    const st = await stat(full);
    if (!st.isFile()) throw new Error('Not a file.');
    const patch: Partial<MediaItem> = { path: full, name: fileNameOf(full), sizeBytes: st.size };
    const updated: MediaItem = { ...item, ...patch };
    if (updated.fingerprint) this.known.set(updated.fingerprint, updated);
    this.deps.allowPath(full);
    setTimeout(() => this.prepare(updated), 0);
    return patch;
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
    const proxy = cache.existing(
      kind === 'image' ? cache.photoPath(fingerprint) : cache.proxyPath(fingerprint),
    );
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
        if (item.kind === 'image') {
          const final = cache.photoPath(fingerprint);
          const temp = final.replace(/\.jpg$/, '.tmp.jpg');
          try {
            await runProcess(ffmpeg.ffmpeg, photoCopyArgs(item.path, temp), { signal });
          } catch (error) {
            if (error instanceof CancelledError || error instanceof ProgramMissingError) throw error;
            throw new Error('couldn’t read this photo type; run "npm run setup" to get FFmpeg 7.1', {
              cause: error,
            });
          }
          await rename(temp, final);
          return final;
        }
        const final = cache.proxyPath(fingerprint);
        const temp = final.replace(/\.mp4$/, '.tmp.mp4');
        const encode = (encoder: 'quicksync' | 'software'): Promise<unknown> => {
          const parser = new FfmpegProgressParser(info.durationSec, progress);
          return runProcess(ffmpeg.ffmpeg, proxyArgs(item.path, temp, info, encoder), {
            signal,
            onStdout: (c) => parser.push(c),
          });
        };
        if (canTryQuickSync(info)) {
          try {
            await encode('quicksync');
          } catch (error) {
            if (signal.aborted || error instanceof CancelledError || error instanceof ProgramMissingError)
              throw error;
            // No video chip, an old driver, or a format it can't read: the processor always works.
            await encode('software');
          }
        } else {
          await encode('software');
        }
        await rename(temp, final);
        return final;
      }
    }
  }

  /**
   * Where the action is in a video, over time (P7 "follow the action"). Reads small grey frames
   * from the editing copy when there is one (faster), and caches the result per file.
   */
  actionTrack(item: Pick<MediaItem, 'path' | 'proxyPath' | 'fingerprint'>): Promise<ActionTrack> {
    const fingerprint = item.fingerprint;
    if (!fingerprint || !/^[\w-]{4,64}$/.test(fingerprint)) return Promise.reject(new Error('Unknown file.'));
    const final = join(this.deps.cache.folderFor(fingerprint), 'action.json');
    try {
      const cached = readActionTrack(JSON.parse(readFileSync(final, 'utf8')));
      if (cached) return Promise.resolve(cached);
    } catch {
      // Not made yet.
    }
    const known = [...this.known.values()].find((m) => m.fingerprint === fingerprint);
    const source =
      (item.proxyPath && this.deps.cache.contains(item.proxyPath) && existsSync(item.proxyPath)
        ? item.proxyPath
        : known?.path) ?? null;
    if (!source) return Promise.reject(new Error('DeskCut can only read files you imported.'));
    return this.deps.queue.add({
      id: `action:${fingerprint}`,
      priority: 0,
      run: async (signal) => {
        const tracker = new ActionTracker();
        const size = ACTION_WIDTH * ACTION_HEIGHT;
        let pending: Buffer = Buffer.alloc(0);
        await runProcess(
          this.deps.ffmpeg.ffmpeg,
          [
            '-hide_banner',
            '-nostdin',
            '-v',
            'error',
            '-i',
            source,
            '-an',
            '-vf',
            `fps=${ACTION_RATE},scale=${ACTION_WIDTH}:${ACTION_HEIGHT},format=gray`,
            '-f',
            'rawvideo',
            '-',
          ],
          {
            signal,
            onStdout: (chunk) => {
              pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
              while (pending.length >= size) {
                tracker.push(new Uint8Array(pending.subarray(0, size)));
                pending = pending.subarray(size);
              }
            },
          },
        );
        const track = tracker.finish();
        await writeFile(`${final}.tmp`, JSON.stringify(track));
        await rename(`${final}.tmp`, final);
        return track;
      },
    });
  }

  private skip(path: string, reason: string): null {
    this.deps.emit({ type: 'skipped', path, reason });
    return null;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

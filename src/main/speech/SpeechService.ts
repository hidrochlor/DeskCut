import { mkdtempSync, rmSync, writeFileSync, renameSync, readFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FfmpegPaths } from '../ffmpeg/FfmpegLocator';
import { CancelledError, runProcess } from '../ffmpeg/runProcess';
import { JobQueue } from '../jobs/JobQueue';
import type { MediaCache } from '../media/MediaCache';
import {
  isSpeechLanguage,
  parseWhisperJson,
  readTranscript,
  type SpeechModel,
  type Transcript,
} from '@shared/speech/transcript';
import type { EngineStatus, SpeechEvent, SpeechSource } from '@shared/ipc';
import { InstallError, type SpeechEngine } from './SpeechEngine';

export interface SpeechServiceDeps {
  engine: SpeechEngine;
  ffmpeg: FfmpegPaths;
  cache: MediaCache;
  emit: (event: SpeechEvent) => void;
  /** Only files the user imported may be read. */
  isAllowed: (path: string) => boolean;
  tempDir?: string;
}

export class SpeechError extends Error {
  override name = 'SpeechError';
}

/**
 * Turns speech in media files into words with times (whisper.cpp), one file at a time, and
 * caches the result per file, model and language.
 */
export class SpeechService {
  private readonly queue = new JobQueue(1);
  private readonly running = new Map<string, Promise<Transcript>>();
  private installing: Promise<EngineStatus> | null = null;
  private installAbort: AbortController | null = null;

  constructor(private readonly deps: SpeechServiceDeps) {}

  status(): EngineStatus {
    return this.deps.engine.status();
  }

  /** Downloads the engine and model once. Concurrent calls share one download. */
  install(model: SpeechModel): Promise<EngineStatus> {
    if (this.installing) return this.installing;
    this.installAbort = new AbortController();
    this.installing = this.deps.engine
      .install(model, (progress) => this.deps.emit({ type: 'install', progress }), this.installAbort.signal)
      .then((status) => {
        this.deps.emit({ type: 'status', status });
        return status;
      })
      .catch((error: unknown) => {
        const message = this.installAbort?.signal.aborted
          ? 'Download cancelled.'
          : error instanceof InstallError
            ? error.message
            : "Couldn't set up speech-to-text. Try again.";
        this.deps.emit({ type: 'error', fingerprint: null, message });
        throw new SpeechError(message);
      })
      .finally(() => {
        this.installing = null;
        this.installAbort = null;
      });
    return this.installing;
  }

  cancelInstall(): void {
    this.installAbort?.abort();
  }

  /** A finished transcript from the cache, or null. */
  cached(fingerprint: string, model: SpeechModel, language: string): Transcript | null {
    if (!/^[\w-]{4,64}$/.test(fingerprint)) return null;
    try {
      return readTranscript(JSON.parse(readFileSync(this.cachePath(fingerprint, model, language), 'utf8')));
    } catch {
      return null;
    }
  }

  /** Writes down what's said in a file (cached). Asking again while it runs joins that run. */
  transcribe(source: SpeechSource, model: SpeechModel, language: string): Promise<Transcript> {
    if ((model !== 'base' && model !== 'small') || !isSpeechLanguage(language))
      return Promise.reject(new SpeechError('Unknown model or language.'));
    const hit = this.cached(source.fingerprint, model, language);
    if (hit) return Promise.resolve(hit);
    const key = `${source.fingerprint}|${model}|${language}`;
    const running = this.running.get(key);
    if (running) return running;
    const job = this.queue
      .add({ id: key, priority: 1, run: (signal) => this.run(source, model, language, signal) })
      .then((t) => {
        this.deps.emit({ type: 'done', fingerprint: source.fingerprint });
        return t;
      })
      .catch((error: unknown) => {
        const message =
          error instanceof SpeechError
            ? error.message
            : error instanceof CancelledError || (error instanceof Error && error.message === 'Cancelled.')
              ? 'Stopped.'
              : "Couldn't write down the speech in this file.";
        this.deps.emit({ type: 'error', fingerprint: source.fingerprint, message });
        throw new SpeechError(message);
      })
      .finally(() => this.running.delete(key));
    this.running.set(key, job);
    return job;
  }

  cancel(fingerprint: string): void {
    for (const key of this.running.keys()) if (key.startsWith(`${fingerprint}|`)) this.queue.cancel(key);
  }

  cancelAll(): void {
    this.queue.cancelAll();
    this.cancelInstall();
  }

  private cachePath(fingerprint: string, model: SpeechModel, language: string): string {
    return join(this.deps.cache.folderFor(fingerprint), `transcript-${model}-${language}.json`);
  }

  private async run(
    source: SpeechSource,
    model: SpeechModel,
    language: string,
    signal: AbortSignal,
  ): Promise<Transcript> {
    if (!/^[\w-]{4,64}$/.test(source.fingerprint)) throw new SpeechError('Unknown file.');
    if (!this.deps.isAllowed(source.path)) throw new SpeechError('DeskCut can only read files you imported.');
    const program = this.deps.engine.program();
    const modelPath = this.deps.engine.modelPath(model);
    if (!program || !modelPath) throw new SpeechError('Speech-to-text needs a one-time download first.');

    const folder = mkdtempSync(join(this.deps.tempDir ?? tmpdir(), 'deskcut-speech-'));
    try {
      // 1. The sound, as the engine wants it: 16 kHz mono.
      const wav = join(folder, 'speech.wav');
      this.deps.emit({ type: 'progress', fingerprint: source.fingerprint, percent: 0 });
      await runProcess(
        this.deps.ffmpeg.ffmpeg,
        [
          '-hide_banner',
          '-nostdin',
          '-v',
          'error',
          '-i',
          source.path,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-c:a',
          'pcm_s16le',
          '-y',
          wav,
        ],
        { signal },
      );
      // 2. Words with times, one per segment.
      const out = join(folder, 'words');
      const threads = String(Math.max(1, Math.min(8, availableParallelism())));
      await runProcess(
        program,
        [
          '-m',
          modelPath,
          '-f',
          wav,
          '-l',
          language,
          '-t',
          threads,
          '-oj',
          '-ml',
          '1',
          '-sow',
          '-sns',
          '-pp',
          '-of',
          out,
        ],
        {
          signal,
          onStderr: (text) => {
            // Several lines can arrive together: the last one counts.
            const match = [...text.matchAll(/progress\s*=\s*(\d+)%/g)].at(-1);
            if (match)
              this.deps.emit({
                type: 'progress',
                fingerprint: source.fingerprint,
                percent: Math.min(99, Number(match[1])),
              });
          },
        },
      );
      const parsed = parseWhisperJson(JSON.parse(readFileSync(`${out}.json`, 'utf8')));
      const transcript: Transcript = {
        schemaVersion: 1,
        language: language === 'auto' ? parsed.language : language,
        model,
        words: parsed.words,
      };
      const target = this.cachePath(source.fingerprint, model, language);
      writeFileSync(`${target}.part`, JSON.stringify(transcript));
      renameSync(`${target}.part`, target);
      return transcript;
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }
}

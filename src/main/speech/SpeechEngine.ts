import { createHash } from 'node:crypto';
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { unzipSync } from 'fflate';
import type { EngineStatus, InstallProgress } from '@shared/ipc';
import type { SpeechModel } from '@shared/speech/transcript';

/**
 * The speech engine is whisper.cpp (MIT licence), run as its own program like FFmpeg.
 * It isn't shipped with DeskCut: the first time captions are made, the program (~14 MB) and a
 * model (142 or 466 MB) are downloaded once into the app's data folder, and checked against
 * the fingerprints below before they're used.
 */

/** The whisper.cpp build we use. Bump all three together. */
export const WHISPER_BUILD = {
  tag: 'b5907',
  win32x64: {
    url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip',
    sha256: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b',
    /** Only what whisper-cli needs; the archive also holds demos and tests. */
    keep: /^Release\/(whisper-cli\.exe|whisper\.dll|ggml(-base|-cpu-[a-z0-9]+)?\.dll|SDL2\.dll)$/,
    program: 'whisper-cli.exe',
  },
} as const;

export interface ModelFile {
  id: SpeechModel;
  url: string;
  sha1: string;
  bytes: number;
}

/** Fingerprints from whisper.cpp's models/README.md. */
export const MODEL_FILES: Record<SpeechModel, ModelFile> = {
  base: {
    id: 'base',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    sha1: '465707469ff3a37a2b9b8d8f89f2f99de7299dac',
    bytes: 147_951_465,
  },
  small: {
    id: 'small',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
    sha1: '55356645c2b361a969dfd0ef2c5a50d530afd8d5',
    bytes: 487_601_967,
  },
};

export type { EngineStatus, InstallProgress };
type EngineState = EngineStatus['engine'];

export type Fetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

export interface SpeechEngineOptions {
  /** <userData>/speech */
  root: string;
  fetch: Fetcher;
  platform?: NodeJS.Platform;
  arch?: string;
  /** Use this whisper-cli instead (DESKCUT_WHISPER, or tests). */
  program?: string | null;
  /** Replaces the download list (tests). */
  build?: { url: string; sha256: string; keep: RegExp; program: string } | null;
  models?: Record<SpeechModel, ModelFile>;
}

export class InstallError extends Error {
  override name = 'InstallError';
}

export class SpeechEngine {
  private readonly root: string;
  private readonly models: Record<SpeechModel, ModelFile>;
  private readonly build: SpeechEngineOptions['build'];

  constructor(private readonly options: SpeechEngineOptions) {
    this.root = resolve(options.root);
    this.models = options.models ?? MODEL_FILES;
    const onWindows =
      (options.platform ?? process.platform) === 'win32' && (options.arch ?? process.arch) === 'x64';
    this.build = options.build !== undefined ? options.build : onWindows ? WHISPER_BUILD.win32x64 : null;
  }

  /** Path of whisper-cli, or null when it isn't downloaded. */
  program(): string | null {
    if (this.options.program) return existsSync(this.options.program) ? this.options.program : null;
    if (!this.build) return null;
    const path = join(this.binFolder(), this.build.program);
    return existsSync(path) ? path : null;
  }

  modelPath(model: SpeechModel): string | null {
    const path = join(this.root, 'models', `ggml-${model}.bin`);
    return existsSync(path) ? path : null;
  }

  status(): EngineStatus {
    const engine: EngineState = this.program()
      ? 'ready'
      : this.build || this.options.program
        ? 'missing'
        : 'unsupported';
    return { engine, models: { base: !!this.modelPath('base'), small: !!this.modelPath('small') } };
  }

  /** Downloads what's missing for this model. Safe to call again after a failure. */
  async install(
    model: SpeechModel,
    onProgress: (p: InstallProgress) => void,
    signal?: AbortSignal,
  ): Promise<EngineStatus> {
    if (!this.program()) {
      if (!this.build) throw new InstallError('Speech-to-text is not available for this computer yet.');
      const zipPath = join(this.root, 'engine.zip');
      const hash = await this.download(this.build.url, zipPath, 'sha256', 'engine', 0, onProgress, signal);
      onProgress({ stage: 'checking', received: 0, total: 0 });
      try {
        if (hash !== this.build.sha256)
          throw new InstallError('The speech engine download was damaged. Try again.');
        this.unpack(new Uint8Array(readFileSync(zipPath)), this.build.keep);
      } finally {
        rmSync(zipPath, { force: true });
      }
    }
    if (!this.modelPath(model)) {
      const file = this.models[model];
      const target = join(this.root, 'models', `ggml-${model}.bin`);
      const download = `${target}.download`;
      const hash = await this.download(file.url, download, 'sha1', 'model', file.bytes, onProgress, signal);
      onProgress({ stage: 'checking', received: 0, total: 0 });
      if (hash !== file.sha1) {
        rmSync(download, { force: true });
        throw new InstallError('The speech model download was damaged. Try again.');
      }
      renameSync(download, target);
    }
    return this.status();
  }

  private binFolder(): string {
    return join(this.root, `whisper-${WHISPER_BUILD.tag}`);
  }

  /** Extracts the files we need into a fresh folder, then swaps it in. */
  private unpack(zip: Uint8Array, keep: RegExp): void {
    const files = unzipSync(zip, { filter: (f) => keep.test(f.name) });
    const names = Object.keys(files);
    if (!names.some((n) => n.endsWith(this.build!.program)))
      throw new InstallError('The speech engine download is missing its program.');
    const target = this.binFolder();
    const temp = `${target}.part`;
    rmSync(temp, { recursive: true, force: true });
    mkdirSync(temp, { recursive: true });
    for (const name of names) {
      const base = name.split('/').pop()!;
      // Names come from our pinned archive; still, never write outside the folder.
      if (!/^[\w.-]+$/.test(base)) continue;
      writeFileSync(join(temp, base), files[name]!);
    }
    rmSync(target, { recursive: true, force: true });
    renameSync(temp, target);
  }

  /**
   * Streams a download to `target` (written as `target.part`, renamed when complete) and
   * returns its fingerprint. Nothing big is held in memory.
   */
  private async download(
    url: string,
    target: string,
    hash: 'sha1' | 'sha256',
    stage: InstallProgress['stage'],
    expected: number,
    onProgress: (p: InstallProgress) => void,
    signal?: AbortSignal,
  ): Promise<string> {
    let response: Response;
    try {
      response = await this.options.fetch(url, signal ? { signal } : {});
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new InstallError(
        "Couldn't download the speech engine. Check the internet connection and try again.",
      );
    }
    if (!response.ok || !response.body)
      throw new InstallError(`The download failed (${response.status}). Try again later.`);
    const total = Number(response.headers.get('content-length')) || expected;
    const digest = createHash(hash);
    const part = `${target}.part`;
    mkdirSync(dirname(target), { recursive: true });
    const out = createWriteStream(part);
    let received = 0;
    let last = 0;
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        digest.update(value);
        received += value.byteLength;
        if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
        if (received - last > 512 * 1024) {
          last = received;
          onProgress({ stage, received, total: Math.max(total, received) });
        }
      }
      await new Promise<void>((ok, fail) => out.end((error?: Error | null) => (error ? fail(error) : ok())));
    } catch (error) {
      out.destroy();
      rmSync(part, { force: true });
      if (signal?.aborted) throw error;
      throw new InstallError('The download stopped part way. Try again.');
    }
    onProgress({ stage, received, total: Math.max(total, received) });
    renameSync(part, target);
    return digest.digest('hex');
  }
}

/** Reads a small JSON file, or null. */
export function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

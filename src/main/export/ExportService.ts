import { existsSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import type { ExportCapabilities, ExportEvent, ExportRequest } from '@shared/ipc';
import { loadProject } from '@shared/project/projectFile';
import type { AspectRatio, Clip, MediaItem, Project } from '@shared/types/project';
import { duckEnvelope, type GainKey, type Peaks } from '@shared/sound/sound';
import type { FfmpegPaths } from '../ffmpeg/FfmpegLocator';
import {
  CancelledError,
  FfmpegProgressParser,
  ProcessError,
  ProgramMissingError,
  runProcess,
} from '../ffmpeg/runProcess';
import { safeFolderName } from '../projects/projectFiles';
import { TextCache } from '../text/TextCache';
import { buildExportPlan, ExportError, type VideoEncoder } from './exportPlan';

export interface ExportServiceDeps {
  ffmpeg: FfmpegPaths;
  /** Drawn picture of a text clip for this project and shape, or null if not drawn yet. */
  textImage?: (clip: Clip, project: Project, aspect: AspectRatio) => string | null;
  /** Sound levels made at import (for "lower it when someone talks"). */
  peaksFor?: (item: MediaItem) => Peaks | null;
  emit(event: ExportEvent): void;
  now?: () => number;
}

const PROGRESS_INTERVAL_MS = 300;

/** Missing levels count as silence, so the music just isn't lowered there. */
function noPeaks(): null {
  return null;
}
/** ETA only once the speed has settled a little. */
const ETA_AFTER = 0.03;

/**
 * Writes a version of the project to an MP4 with FFmpeg, one export at a time.
 * Uses the hardware encoder when asked and available, and falls back to the software
 * encoder if the hardware one fails to start. The file is written under a temporary name
 * and renamed at the end, so a half-written export never looks finished.
 */
export class ExportService {
  /** The ducking curve of the version being exported (empty when nothing ducks). */
  private duckFor(project: Project, versionId: string): GainKey[] {
    const version = project.versions.find((v) => v.id === versionId);
    if (!version) return [];
    const read = this.deps.peaksFor ?? noPeaks;
    const cache = new Map<string, Peaks | null>();
    const peaksOf = (item: MediaItem): Peaks | null => {
      if (!cache.has(item.id)) cache.set(item.id, read(item));
      return cache.get(item.id) ?? null;
    };
    return duckEnvelope(version, project.media, peaksOf);
  }

  private running: AbortController | null = null;
  private hardware: Promise<string | null> | null = null;

  constructor(private readonly deps: ExportServiceDeps) {}

  /** Checks once whether FFmpeg can use Intel Quick Sync on this computer. */
  async capabilities(): Promise<ExportCapabilities> {
    this.hardware ??= runProcess(this.deps.ffmpeg.ffmpeg, [
      '-hide_banner',
      '-nostdin',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=256x144:d=0.2',
      '-c:v',
      'h264_qsv',
      '-f',
      'null',
      '-',
    ])
      .then(() => 'Intel Quick Sync')
      .catch(() => null);
    return { hardware: await this.hardware };
  }

  get isRunning(): boolean {
    return this.running !== null;
  }

  async start(request: ExportRequest): Promise<{ output: string }> {
    if (this.running) throw new ExportError('An export is already running.');
    const project = loadProject(request.project);
    if (extname(request.output).toLowerCase() !== '.mp4')
      throw new ExportError('Exports are saved as .mp4 files.');
    if (!existsSync(dirname(request.output)))
      throw new ExportError('The folder to save into no longer exists.');

    const controller = new AbortController();
    this.running = controller;
    const now = this.deps.now ?? Date.now;
    const started = now();
    const temp = request.output.replace(/\.mp4$/i, '.exporting.mp4');
    const useHardware = request.hardware && (await this.capabilities()).hardware !== null;

    try {
      try {
        await this.run(
          project,
          request,
          useHardware ? 'hardware' : 'software',
          temp,
          controller.signal,
          started,
        );
      } catch (error) {
        // The hardware encoder can refuse some sizes or drivers; the software one always works.
        if (!useHardware || error instanceof CancelledError || controller.signal.aborted) throw error;
        await this.run(project, request, 'software', temp, controller.signal, started);
      }
      await rename(temp, request.output);
      this.deps.emit({ type: 'done', output: request.output, elapsedSec: (now() - started) / 1000 });
      return { output: request.output };
    } catch (error) {
      await rm(temp, { force: true });
      if (error instanceof CancelledError || controller.signal.aborted) {
        this.deps.emit({ type: 'cancelled' });
        throw new ExportError('Export cancelled.');
      }
      const message = explain(error);
      this.deps.emit({ type: 'failed', error: message });
      throw new ExportError(message);
    } finally {
      this.running = null;
    }
  }

  cancel(): void {
    this.running?.abort();
  }

  private async run(
    project: ReturnType<typeof loadProject>,
    request: ExportRequest,
    encoder: VideoEncoder,
    temp: string,
    signal: AbortSignal,
    started: number,
  ): Promise<void> {
    const plan = buildExportPlan(project, {
      versionId: request.versionId,
      aspect: request.aspect,
      quality: request.quality,
      encoder,
      output: temp,
      exists: existsSync,
      textImage: (clip) => this.deps.textImage?.(clip, project, request.aspect) ?? null,
      textBox: (clip) => {
        const png = this.deps.textImage?.(clip, project, request.aspect);
        return png ? TextCache.boxNextTo(png) : null;
      },
      duck: this.duckFor(project, request.versionId),
    });
    const now = this.deps.now ?? Date.now;
    let lastSent = 0;
    const parser = new FfmpegProgressParser(plan.durationSec, (progress) => {
      const t = now();
      if (t - lastSent < PROGRESS_INTERVAL_MS && progress < 1) return;
      lastSent = t;
      const elapsed = (t - started) / 1000;
      const etaSec = progress > ETA_AFTER ? (elapsed / progress) * (1 - progress) : null;
      this.deps.emit({ type: 'progress', progress, etaSec });
    });
    this.deps.emit({ type: 'progress', progress: 0, etaSec: null });
    await runProcess(this.deps.ffmpeg.ffmpeg, plan.args, { signal, onStdout: (c) => parser.push(c) });
  }
}

/** A free "<name>.mp4" (or "<name> (2).mp4"…) in a folder. */
export function defaultOutput(folder: string, name: string): string {
  const base = safeFolderName(name);
  for (let n = 1; ; n += 1) {
    const path = join(folder, n === 1 ? `${base}.mp4` : `${base} (${n}).mp4`);
    if (!existsSync(path)) return path;
  }
}

function explain(error: unknown): string {
  if (error instanceof ExportError) return error.message;
  if (error instanceof ProgramMissingError)
    return 'FFmpeg is missing. In the project folder, run "npm run setup", then restart DeskCut.';
  if (error instanceof ProcessError) {
    const lines = error.stderr.trim().split('\n').filter(Boolean);
    const useful = lines.reverse().find((l) => !/^\s*(frame|size|video:|\[out|Conversion failed)/.test(l));
    return `FFmpeg stopped: ${useful ?? error.message}`;
  }
  return error instanceof Error ? error.message : String(error);
}

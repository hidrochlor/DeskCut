import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { clipEnd } from '@shared/timeline/timeline';
import type { Clip, Project, Version } from '@shared/types/project';
import { buildExportPlan, outputSize } from '../export/exportPlan';
import { runProcess } from '../ffmpeg/runProcess';
import { TextCache } from '../text/TextCache';

export const MAX_FRAMES = 12;
/** Longest side of a frame sent to the AI: enough to see what's happening, small enough to be cheap. */
const FRAME_LONG_SIDE = 768;

/** The times asked for, clamped to the version, at most 12, in order. */
export function frameTimes(
  length: number,
  args: { times?: number[]; from?: number; to?: number; every?: number },
): number[] {
  let times: number[];
  if (args.times && args.times.length > 0) times = args.times;
  else {
    const from = Math.max(0, args.from ?? 0);
    const to = Math.min(length, args.to ?? length);
    const every = Math.max(0.5, args.every ?? Math.max(0.5, (to - from) / MAX_FRAMES));
    times = [];
    for (let t = from; t < to && times.length < MAX_FRAMES; t += every) times.push(t);
  }
  const last = Math.max(0, length - 0.05);
  return [...new Set(times.map((t) => Math.min(Math.max(0, t), last)))]
    .sort((a, b) => a - b)
    .slice(0, MAX_FRAMES);
}

/**
 * The version cut down to one instant: every clip under `t`, starting at 0 and lasting two frames.
 * Rendering that with the export plan gives exactly what the export shows at `t`.
 */
export function sliceAt(version: Version, t: number, fps: number): Version {
  const span = 2 / fps;
  return {
    ...version,
    rows: version.rows.map((row) => ({
      ...row,
      clips: row.clips
        .filter((c) => t >= c.startSec && t < clipEnd(c))
        .map((c) => {
          const inSec = c.inSec + (t - c.startSec);
          return { ...c, startSec: 0, inSec, outSec: inSec + span };
        }),
    })),
  };
}

export async function renderFrame(
  ffmpeg: string,
  project: Project,
  version: Version,
  t: number,
  tempDir: string,
  signal?: AbortSignal,
  textImage?: (clip: Clip) => string | null,
): Promise<Buffer | null> {
  const fps = Math.max(1, Math.round(project.settings.fps));
  const cut = sliceAt(version, t, fps);
  // Text that isn't drawn yet is left out of the frame rather than failing it.
  const slice = {
    ...cut,
    rows: cut.rows.map((r) => ({
      ...r,
      clips: r.clips.filter((c) => c.text === undefined || textImage?.(c)),
    })),
  };
  if (slice.rows.every((r) => r.clips.length === 0)) return null;
  const full = outputSize(project.settings, version.aspect, 'original');
  const scale = Math.min(1, FRAME_LONG_SIDE / Math.max(full.width, full.height));
  const even = (v: number): number => Math.max(2, Math.round((v * scale) / 2) * 2);
  const output = join(tempDir, `frame-${Date.now()}-${Math.round(t * 1000)}.jpg`);
  const plan = buildExportPlan(
    { ...project, versions: [slice], activeVersionId: slice.id },
    {
      versionId: slice.id,
      aspect: version.aspect,
      quality: 'original',
      encoder: 'software',
      output,
      still: true,
      preferProxy: true,
      size: { width: even(full.width), height: even(full.height) },
      textImage: (clip) => textImage?.(clip) ?? null,
      textBox: (clip) => {
        const png = textImage?.(clip);
        return png ? TextCache.boxNextTo(png) : null;
      },
    },
  );
  try {
    await runProcess(ffmpeg, plan.args, { signal });
    return await readFile(output);
  } finally {
    await rm(output, { force: true });
  }
}

import type { ExportQuality } from '@shared/ipc';
import { resolutionFor } from '@shared/project/resolution';
import { pictureBox } from '@shared/timeline/geometry';
import { clipDuration, clipEnd, sortClips, transformOf, versionDuration } from '@shared/timeline/timeline';
import type { AspectRatio, Clip, MediaItem, Project, ProjectSettings } from '@shared/types/project';

/** A sentence for the user explaining why the export can't start. */
export class ExportError extends Error {
  override name = 'ExportError';
}

export type VideoEncoder = 'hardware' | 'software';

export interface ExportPlanOptions {
  versionId: string;
  aspect: AspectRatio;
  quality: ExportQuality;
  encoder: VideoEncoder;
  output: string;
  /** Checks that a source file is still there (injected so the plan stays testable). */
  exists?: (path: string) => boolean;
  /** One JPEG of the first frame instead of a video (for get_frames). */
  still?: boolean;
  /** Read the light editing copies when there are any (faster, fine for stills). */
  preferProxy?: boolean;
  /** Overrides the size from quality. */
  size?: { width: number; height: number };
  /** The drawn picture (PNG, frame-sized) of a text clip, or null if it isn't drawn yet. */
  textImage?: (clip: Clip) => string | null;
}

export interface ExportPlan {
  args: string[];
  durationSec: number;
  width: number;
  height: number;
  fps: number;
}

/** Frame size for the export: the project's resolution in this shape, scaled to the chosen quality. */
export function outputSize(
  settings: ProjectSettings,
  aspect: AspectRatio,
  quality: ExportQuality,
): { width: number; height: number } {
  const base = resolutionFor(settings, aspect);
  const short = Math.min(base.width, base.height);
  const target = quality === '720p' ? 720 : quality === '1080p' ? 1080 : short;
  const scale = target / short;
  return { width: even(base.width * scale), height: even(base.height * scale) };
}

/**
 * Turns one version of the project into a single FFmpeg command.
 *
 * Every clip is its own input, cut to the used part (-ss / -t) so FFmpeg reads only what's needed.
 * Pictures are scaled and placed exactly as the preview places them (same pictureBox maths), then
 * stacked bottom row first onto a black background. Sounds (sound rows plus the sound of video
 * clips) are delayed to their start, set to their volume and mixed. Hidden rows are left out.
 */
export function buildExportPlan(project: Project, options: ExportPlanOptions): ExportPlan {
  const version = project.versions.find((v) => v.id === options.versionId);
  if (!version) throw new ExportError('That version no longer exists.');
  const durationSec = versionDuration(version);
  if (durationSec <= 0) throw new ExportError('Nothing to export yet: the timeline is empty.');

  const media = new Map(project.media.map((m) => [m.id, m]));
  const exists = options.exists ?? (() => true);
  const missing = new Set<string>();
  for (const row of version.rows)
    for (const clip of row.clips) {
      const item = clip.mediaId ? media.get(clip.mediaId) : undefined;
      if (clip.mediaId && (!item || !exists(item.path))) missing.add(item?.name ?? clip.mediaId);
    }
  if (missing.size > 0) {
    throw new ExportError(`Some files are missing: ${[...missing].join(', ')}. Find them in Media first.`);
  }

  const fps = Math.max(1, Math.round(project.settings.fps));
  const { width: W, height: H } =
    options.size ?? outputSize(project.settings, options.aspect, options.quality);
  const source = (item: MediaItem): string =>
    options.preferProxy && item.proxyPath ? item.proxyPath : item.path;
  const inputs: string[] = [];
  const filters: string[] = [];
  const sounds: Array<{ input: number; start: number; volume: number }> = [];
  let count = 0;
  const addInput = (args: string[]): number => {
    inputs.push('-threads', '2', ...args);
    return count++;
  };

  filters.push(`color=c=black:s=${W}x${H}:r=${fps}:d=${num(durationSec)},format=yuv420p[base]`);
  let current = 'base';

  // Picture rows bottom first (rows higher in the list end up on top), then sound rows.
  const rows = [
    ...[...version.rows].reverse().filter((r) => r.kind !== 'sound'),
    ...version.rows.filter((r) => r.kind === 'sound'),
  ];
  for (const row of rows) {
    if (row.hidden && row.kind !== 'sound') continue;
    for (const clip of sortClips(row.clips)) {
      const item = clip.mediaId ? media.get(clip.mediaId) : undefined;
      if (!item) {
        if (clip.text === undefined || row.kind !== 'text') continue;
        const png = options.textImage?.(clip) ?? null;
        if (!png) throw new ExportError('Text is still being drawn. Try again in a moment.');
        const input = addInput([
          '-loop',
          '1',
          '-framerate',
          String(fps),
          '-t',
          num(clipDuration(clip)),
          '-i',
          png,
        ]);
        filters.push(
          `[${input}:v]fps=${fps},scale=${W}:${H},format=rgba,setpts=PTS-STARTPTS+${num(clip.startSec)}/TB[v${input}]`,
        );
        filters.push(
          `[${current}][v${input}]overlay=x=0:y=0:eof_action=pass:enable='between(t,${num(clip.startSec)},${num(clipEnd(clip))})'[o${input}]`,
        );
        current = `o${input}`;
        continue;
      }
      const start = clip.startSec;
      const length = clipDuration(clip);
      const volume = row.hidden ? 0 : (clip.volume ?? 1);

      if (row.kind === 'sound') {
        if (volume <= 0) continue;
        if (options.still) continue;
        const input = addInput(['-ss', num(clip.inSec), '-t', num(length), '-i', item.path]);
        sounds.push({ input, start, volume });
        continue;
      }

      const input =
        item.kind === 'image'
          ? addInput(['-loop', '1', '-framerate', String(fps), '-t', num(length), '-i', item.path])
          : addInput(['-ss', num(clip.inSec), '-t', num(length), '-i', source(item)]);
      const box = pictureBox(item, options.aspect, transformOf(clip));
      const w = Math.max(2, even(box.width * W));
      const h = Math.max(2, even(box.height * H));
      const x = Math.round(box.left * W);
      const y = Math.round(box.top * H);
      filters.push(
        `[${input}:v]fps=${fps},scale=${w}:${h},setsar=1,format=yuv420p,setpts=PTS-STARTPTS+${num(start)}/TB[v${input}]`,
      );
      filters.push(
        `[${current}][v${input}]overlay=x=${x}:y=${y}:eof_action=pass:enable='between(t,${num(start)},${num(clipEnd(clip))})'[o${input}]`,
      );
      current = `o${input}`;
      if (!options.still && item.kind === 'video' && hasSound(item) && volume > 0)
        sounds.push({ input, start, volume });
    }
  }
  filters.push(`[${current}]trim=0:${num(durationSec)},format=yuv420p[vout]`);

  sounds.forEach((s, i) => {
    const ms = Math.round(s.start * 1000);
    filters.push(
      `[${s.input}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS,volume=${num(s.volume)},adelay=${ms}:all=1[a${i}]`,
    );
  });
  // A still has no sound; a video always has a sound track (silence if nothing is audible).
  if (!options.still) {
    const end = `apad,atrim=0:${num(durationSec)}[aout]`;
    if (sounds.length === 0) filters.push(`anullsrc=r=48000:cl=stereo,atrim=0:${num(durationSec)}[aout]`);
    else if (sounds.length === 1) filters.push(`[a0]${end}`);
    else {
      const labels = sounds.map((_, i) => `[a${i}]`).join('');
      filters.push(
        `${labels}amix=inputs=${sounds.length}:normalize=0:duration=longest:dropout_transition=0,${end}`,
      );
    }
  }

  if (options.still) {
    const args = [
      '-hide_banner',
      '-nostdin',
      '-y',
      ...inputs,
      '-filter_complex',
      filters.join(';'),
      '-map',
      '[vout]',
      '-frames:v',
      '1',
      '-q:v',
      '4',
      options.output,
    ];
    return { args, durationSec, width: W, height: H, fps };
  }

  const video =
    options.encoder === 'hardware'
      ? ['-c:v', 'h264_qsv', '-preset', 'medium', '-global_quality', '23', '-pix_fmt', 'nv12']
      : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p'];

  const args = [
    '-hide_banner',
    '-nostdin',
    '-y',
    ...inputs,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    ...video,
    '-r',
    String(fps),
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-ar',
    '48000',
    '-t',
    num(durationSec),
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    options.output,
  ];
  return { args, durationSec, width: W, height: H, fps };
}

function hasSound(item: MediaItem): boolean {
  return item.info?.hasAudio === true;
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

/** Seconds with millisecond precision, no exponent notation. */
function num(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

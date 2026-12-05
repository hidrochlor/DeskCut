import type { MediaInfo } from '@shared/types/media';

/**
 * FFmpeg argument lists for each preparation step. Pure functions: easy to test and to tune.
 * Settings are chosen for a modest laptop: quick to encode, smooth to scrub.
 */

/** Short side of the editing copy, in pixels. */
export const PROXY_SHORT_SIDE = 540;
const PROXY_MAX_FPS = 60;

/** Editing-copy size: short side 540 px (or smaller if the source is smaller), even numbers, shape kept. */
export function proxySize(info: Pick<MediaInfo, 'width' | 'height'>): { width: number; height: number } {
  const w = info.width ?? 1920;
  const h = info.height ?? 1080;
  const short = Math.min(w, h);
  const scale = Math.min(1, PROXY_SHORT_SIDE / short);
  return { width: even(w * scale), height: even(h * scale) };
}

/** Constant frame rate for the editing copy: the source's average, rounded, capped at 60. */
export function proxyFps(info: Pick<MediaInfo, 'fps'>): number {
  const fps = info.fps && info.fps > 0 ? info.fps : 30;
  return Math.min(PROXY_MAX_FPS, Math.max(1, Math.round(fps)));
}

/**
 * Whether to try the video chip (Intel Quick Sync) first. Rotated files stay on the processor:
 * FFmpeg can't turn pictures that live on the chip. The caller falls back if the chip refuses.
 */
export function canTryQuickSync(info: Pick<MediaInfo, 'rotation' | 'videoCodec'>): boolean {
  return info.rotation === 0 && (info.videoCodec === 'h264' || info.videoCodec === 'hevc');
}

export function proxyArgs(
  input: string,
  output: string,
  info: MediaInfo,
  encoder: 'quicksync' | 'software' = 'software',
): string[] {
  const hardware = encoder === 'quicksync';
  const { width, height } = proxySize(info);
  const fps = proxyFps(info);
  return [
    '-hide_banner',
    '-nostdin',
    '-y',
    // Keep decoded pictures on the video chip, so they are resized and encoded there too.
    ...(hardware ? ['-hwaccel', 'qsv', '-hwaccel_output_format', 'qsv'] : []),
    '-i',
    input,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    // fps=… evens out uneven frame timing, so sound and picture stay in sync while editing.
    '-vf',
    hardware
      ? `fps=${fps},vpp_qsv=w=${width}:h=${height}:format=nv12`
      : `scale=${width}:${height}:flags=bicubic,fps=${fps}`,
    ...(hardware
      ? // Quality 30 gives about the same file size as the software setting below.
        ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '30']
      : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p']),
    // A keyframe every half second keeps scrubbing responsive.
    '-g',
    String(Math.max(1, Math.round(fps / 2))),
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    output,
  ];
}

export function thumbnailArgs(
  input: string,
  output: string,
  info: MediaInfo,
  kind: 'video' | 'image',
): string[] {
  const seek = kind === 'video' ? Math.min(1, info.durationSec / 3) : 0;
  return [
    '-hide_banner',
    '-nostdin',
    '-y',
    ...(seek > 0 ? ['-ss', seek.toFixed(2)] : []),
    '-i',
    input,
    '-frames:v',
    '1',
    '-vf',
    'scale=320:-2',
    '-q:v',
    '4',
    output,
  ];
}

/** Longest side of a photo copy: more than a 4K export needs, and under the 8192 px the preview can draw. */
export const PHOTO_COPY_MAX_SIDE = 4096;

/**
 * JPG copy of a photo the preview can't show (HEIC/HEIF from phones). FFmpeg 7.1+ joins the
 * tiles phones store and turns the picture upright. High quality, at most 4096 px on its long
 * side (bigger photos don't draw when they move in the preview): export uses this copy too.
 */
export function photoCopyArgs(input: string, output: string): string[] {
  const max = PHOTO_COPY_MAX_SIDE;
  return [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-i',
    input,
    '-frames:v',
    '1',
    '-vf',
    `scale=w='min(iw,${max})':h='min(ih,${max})':force_original_aspect_ratio=decrease`,
    '-q:v',
    '2',
    output,
  ];
}

/** Raw sound for the waveform: one channel, 8000 samples a second, 16-bit, written to stdout. */
export const WAVEFORM_SAMPLE_RATE = 8000;

export function waveformArgs(input: string): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-i',
    input,
    '-map',
    '0:a:0',
    '-ac',
    '1',
    '-ar',
    String(WAVEFORM_SAMPLE_RATE),
    '-f',
    's16le',
    '-acodec',
    'pcm_s16le',
    'pipe:1',
  ];
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

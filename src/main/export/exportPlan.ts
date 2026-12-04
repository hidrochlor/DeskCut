import type { ExportQuality } from '@shared/ipc';
import { hasKeys } from '@shared/motion/keyframes';
import { maskGeq, type ClipMask } from '@shared/motion/mask';
import { windowsOf } from '@shared/motion/motionWindows';
import { resolutionFor } from '@shared/project/resolution';
import { placement, type Box } from '@shared/timeline/geometry';
import { colorRecipe, ffmpegColor, roundedAlpha } from '@shared/look/look';
import { clipEnvelope, type GainKey } from '@shared/sound/sound';
import type { FocusKey } from '@shared/types/project';
import { clipDuration, clipEnd, sortClips, transformOf, versionDuration } from '@shared/timeline/timeline';
import type { AspectRatio, Clip, MediaItem, Project, ProjectSettings } from '@shared/types/project';
import { motionFilters } from './motionFilters';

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
  /** Where the text sits in that picture (fractions of the frame), so it turns about itself. */
  textBox?: (clip: Clip) => Box | null;
  /** P8 "lower it when someone talks": the version's ducking curve (see shared/sound). */
  duck?: readonly GainKey[];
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
  const sounds: Array<{ input: number; start: number; volume: number; clip: Clip }> = [];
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
        const textOut = clip.mask ? `v${input}p` : `v${input}`;
        filters.push(
          `[${input}:v]fps=${fps},scale=${W}:${H},format=rgba,setpts=PTS-STARTPTS+${num(clip.startSec)}/TB[${textOut}]`,
        );
        if (clip.mask)
          filters.push(
            ...maskFilters(clip.mask, textOut, `v${input}`, {
              w: W,
              h: H,
              hasAlpha: true,
              start: clip.startSec,
              length: clipDuration(clip),
            }),
          );
        // Text dragged on the frame: its offset from where the style puts it (0.5, 0.5 = not moved).
        const offset = clip.transform ?? { x: 0.5, y: 0.5 };
        const tx = Math.round((offset.x - 0.5) * W);
        const ty = Math.round((offset.y - 0.5) * H);
        if (hasKeys(clip.keys)) {
          // Keyframed text: the full-frame text picture is moved, sized and faded like a picture.
          const moved = motionFilters({
            label: `v${input}`,
            id: `m${input}`,
            current,
            fps,
            frame: { width: W, height: H },
            rest: { w: W, h: H, x: tx, y: ty },
            startSec: clip.startSec,
            endSec: clipEnd(clip),
            windows: [],
            keys: clip.keys,
            pivot: textPivot(options.textBox?.(clip) ?? null, W, H),
          });
          filters.push(...moved.filters);
          current = moved.current;
          continue;
        }
        filters.push(
          `[${current}][v${input}]overlay=x=${num(tx)}:y=${num(ty)}:eof_action=pass:enable='between(t,${num(clip.startSec)},${num(clipEnd(clip))})'[o${input}]`,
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
        sounds.push({ input, start, volume, clip });
        continue;
      }

      const input =
        item.kind === 'image'
          ? // Photos: the full-size JPG copy when there is one (HEIC/HEIF), so export matches the preview.
            addInput([
              '-loop',
              '1',
              '-framerate',
              String(fps),
              '-t',
              num(length),
              '-i',
              item.proxyPath ?? item.path,
            ])
          : addInput(['-ss', num(clip.inSec), '-t', num(length), '-i', source(item)]);
      const transform = transformOf(clip);
      const placed = placement(item, options.aspect, transform, clip.inSec);
      const strip = placed.cut === 'strip' ? placed.clip : null;
      // Cropped edges: cut them off first, then place what's left.
      const edges = placed.cut === 'edges' && transform.crop ? transform.crop : null;
      const box = edges ? placed.clip! : placed.box;
      // Strips round up so they never leave a 1-pixel gap at their edge.
      const size = strip ? evenUp : even;
      const w = Math.max(2, size(box.width * W));
      const h = Math.max(2, size(box.height * H));
      let x = Math.round(box.left * W);
      let y = Math.round(box.top * H);
      let crop = '';
      const pre = edges
        ? `crop=iw*${num(1 - edges.left - edges.right)}:ih*${num(1 - edges.top - edges.bottom)}:iw*${num(edges.left)}:ih*${num(edges.top)},`
        : '';
      if (strip) {
        // A strip of a vertical frame: cover it, then cut out the window (which may move).
        const top = Math.round(strip.top * H);
        const bw = Math.min(w, evenUp(strip.width * W));
        const bh = Math.min(h, evenUp(Math.round((strip.top + strip.height) * H) - top));
        const cy = clampPx(Math.round((strip.top - box.top) * H), h - bh);
        const cropX = (sec: number): number =>
          clampPx(Math.round(-placement(item, options.aspect, transform, sec).box.left * W), w - bw);
        crop = `,crop=${bw}:${bh}:'${focusExpression(transform.focus ?? [], clip.inSec, cropX)}':${cy}`;
        x = Math.round(strip.left * W);
        y = top;
      }
      // A mask is drawn on the picture before it is placed (it moves along with it).
      const mask = strip ? undefined : clip.mask;
      const look = lookFilters(clip, Math.min(w, h));
      const pictureOut = mask ? `v${input}p` : `v${input}`;
      filters.push(
        `[${input}:v]fps=${fps},${pre}scale=${w}:${h},setsar=1${crop}${look},setpts=PTS-STARTPTS+${num(start)}/TB[${pictureOut}]`,
      );
      if (mask)
        filters.push(
          ...maskFilters(mask, pictureOut, `v${input}`, {
            w,
            h,
            hasAlpha: look.includes('yuva420p'),
            start,
            length,
          }),
        );
      const windows = row.kind === 'video' && !strip ? windowsOf(version, row, clip) : [];
      const keys = strip ? undefined : clip.keys;
      if (windows.length > 0 || hasKeys(keys)) {
        // A transition or keyframes move this picture: the moving stretches are drawn by expressions.
        const moved = motionFilters({
          label: `v${input}`,
          id: `m${input}`,
          current,
          fps,
          frame: { width: W, height: H },
          rest: { w, h, x, y },
          startSec: start,
          endSec: clipEnd(clip),
          windows,
          ...(keys ? { keys } : {}),
        });
        filters.push(...moved.filters);
        current = moved.current;
      } else {
        filters.push(
          `[${current}][v${input}]overlay=x=${x}:y=${y}:eof_action=pass:enable='between(t,${num(start)},${num(clipEnd(clip))})'[o${input}]`,
        );
        current = `o${input}`;
      }
      if (!options.still && item.kind === 'video' && hasSound(item) && volume > 0)
        sounds.push({ input, start, volume, clip });
    }
  }
  filters.push(`[${current}]trim=0:${num(durationSec)},format=yuv420p[vout]`);

  sounds.forEach((s, i) => {
    const ms = Math.round(s.start * 1000);
    filters.push(
      `[${s.input}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS${soundFilters(s.clip, s.volume, options.duck ?? [])},adelay=${ms}:all=1[a${i}]`,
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

function evenUp(value: number): number {
  return Math.max(2, 2 * Math.ceil(Math.round(value * 1000) / 2000));
}

/** Colour fix, then see-through and rounded corners (which need an alpha channel). */
/** Short side of the small image a mask is worked out on, before it is scaled up to the picture. */
const MASK_SHORT_SIDE = 270;

/**
 * Cuts a picture with its mask (shared/motion/mask.ts): the mask's alpha is computed with the
 * same formula as the preview, on a small grey image (cheap on a laptop), scaled up to the
 * picture and multiplied into the alpha it already has (rounded corners, see-through).
 */
function maskFilters(
  mask: ClipMask,
  from: string,
  to: string,
  picture: { w: number; h: number; hasAlpha: boolean; start: number; length: number },
): string[] {
  const { w, h } = picture;
  const k = Math.min(1, MASK_SHORT_SIDE / Math.min(w, h));
  const mw = Math.max(2, Math.round((w * k) / 2) * 2);
  const mh = Math.max(2, Math.round((h * k) / 2) * 2);
  const expr = maskGeq(mask, picture.start, picture.length, w / h);
  const id = to;
  const out: string[] = [
    `[${from}]split[${id}ma][${id}mb]`,
    `[${id}mb]scale=${mw}:${mh},format=gray,geq=lum='${expr}',scale=${w}:${h}:flags=bilinear[${id}mm]`,
  ];
  if (picture.hasAlpha) {
    out.push(
      `[${id}ma]split[${id}mc][${id}md]`,
      `[${id}md]alphaextract[${id}mx]`,
      `[${id}mx][${id}mm]blend=all_mode=multiply[${id}mq]`,
      `[${id}mc][${id}mq]alphamerge,format=yuva420p[${to}]`,
    );
  } else {
    out.push(`[${id}ma][${id}mm]alphamerge,format=yuva420p[${to}]`);
  }
  return out;
}

function lookFilters(clip: Clip, shortSidePx: number): string {
  const look = clip.look;
  const recipe = colorRecipe(look);
  const parts: string[] = [];
  if (recipe) parts.push('format=rgb24', ffmpegColor(recipe));
  const radius = look?.radius ?? 0;
  const opacity = look?.opacity ?? 1;
  if (radius > 0 || opacity < 1) {
    parts.push('format=rgba');
    if (radius > 0)
      parts.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${roundedAlpha(radius * shortSidePx)}'`);
    if (opacity < 1) parts.push(`colorchannelmixer=aa=${num(opacity)}`);
    parts.push('format=yuva420p');
  } else parts.push('format=yuv420p');
  return `,${parts.join(',')}`;
}

/**
 * A clip's sound: noise clean-up, its volume, the ducking curve (for ducked clips), fades.
 * Times in expressions are seconds from the clip's start (before it's delayed into place).
 */
function soundFilters(clip: Clip, volume: number, duck: readonly GainKey[]): string {
  const parts: string[] = [];
  if (clip.denoise) parts.push('afftdn=nr=12:nf=-30');
  parts.push(`volume=${num(volume)}`);
  if (clip.duck && duck.length > 0) {
    const keys = clipEnvelope(duck, clip);
    if (keys.some((k) => k.gain !== 1))
      parts.push(`volume='${linearExpression(keys.map((k) => ({ t: k.t, v: k.gain })))}':eval=frame`);
  }
  const length = clipDuration(clip);
  const fi = Math.min(clip.fadeInSec ?? 0, length / 2);
  const fo = Math.min(clip.fadeOutSec ?? 0, length / 2);
  if (fi > 0) parts.push(`afade=t=in:st=0:d=${num(fi)}`);
  if (fo > 0) parts.push(`afade=t=out:st=${num(length - fo)}:d=${num(fo)}`);
  return `,${parts.join(',')}`;
}

/** Straight lines between points, as an FFmpeg expression of t; holds the ends. */
export function linearExpression(points: ReadonlyArray<{ t: number; v: number }>): string {
  if (points.length === 0) return '1';
  let expr = String(points.at(-1)!.v);
  for (let i = points.length - 1; i >= 1; i--) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const span = b.t - a.t;
    const line = span > 0 ? `${a.v}+(${num(b.v - a.v)})*(t-${num(a.t)})/${num(span)}` : String(b.v);
    expr = `if(lt(t,${num(b.t)}),${line},${expr})`;
  }
  return `if(lt(t,${num(points[0]!.t)}),${points[0]!.v},${expr})`;
}

function clampPx(v: number, max: number): number {
  return Math.max(0, Math.min(Math.max(0, max), v));
}

/**
 * The crop's left edge over time, for FFmpeg: straight lines between the focus keys
 * (t = seconds since the clip's first frame). A fixed number without keys.
 */
export function focusExpression(
  keys: readonly FocusKey[],
  inSec: number,
  cropX: (sourceSec: number) => number,
): string {
  if (keys.length === 0) return String(cropX(inSec));
  return linearExpression(keys.map((k) => ({ t: Math.max(0, k.s - inSec), v: cropX(k.s) })));
}

/** Text turns about its own centre: pixels from the frame's centre (no box: the frame's centre). */
function textPivot(box: Box | null, W: number, H: number): { x: number; y: number } | undefined {
  if (!box) return undefined;
  return { x: (box.left + box.width / 2 - 0.5) * W, y: (box.top + box.height / 2 - 0.5) * H };
}

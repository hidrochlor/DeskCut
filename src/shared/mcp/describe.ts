import { BUILTIN_MOTIONS } from '../motion/builtins';
import { blackSpans, mainRow } from '../timeline/placement';
import { EASES } from '../motion/MotionSpec';
import { activeVersion } from '../project/createProject';
import { formatTime, resolutionFor } from '../project/resolution';
import { clipDuration, clipEnd, sortClips, transformOf, versionDuration } from '../timeline/timeline';
import { DEFAULT_AI_PERMISSIONS, type MediaItem, type Project, type Version } from '../types/project';

/**
 * Plain, compact descriptions of the project for an AI app. Times are seconds rounded to
 * 0.01 with an "m:ss" label next to them, so they're easy to read and to quote back.
 */

export function round(value: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

export function stamp(seconds: number): string {
  const whole = Math.floor(seconds);
  const tenths = Math.floor((seconds - whole) * 10);
  return `${formatTime(whole)}.${tenths}`;
}

/** Finds a version by id or name (case-insensitive); the open one when not given. */
export function findVersion(project: Project, ref?: string): Version {
  if (!ref) return activeVersion(project);
  const lower = ref.trim().toLowerCase();
  const found = project.versions.find((v) => v.id === ref || v.name.toLowerCase() === lower);
  if (!found) {
    throw new RangeError(
      `No version "${ref}". Versions: ${project.versions.map((v) => `"${v.name}"`).join(', ')}.`,
    );
  }
  return found;
}

function fileInfo(m: MediaItem): Record<string, unknown> {
  const info = m.info;
  return {
    id: m.id,
    name: m.name ?? m.path.split(/[\\/]/).pop(),
    kind: m.kind,
    ...(m.durationSec ? { length: round(m.durationSec), lengthLabel: formatTime(m.durationSec) } : {}),
    ...(info?.width && info.height ? { size: `${info.width}x${info.height}` } : {}),
    ...(info?.fps ? { fps: round(info.fps, 1) } : {}),
    ...(m.kind === 'video' ? { hasSound: info?.hasAudio === true } : {}),
  };
}

export function describeProject(project: Project, missing: readonly string[] = []): Record<string, unknown> {
  const used = new Set<string>();
  for (const v of project.versions)
    for (const r of v.rows) for (const c of r.clips) if (c.mediaId) used.add(c.mediaId);
  return {
    name: project.name,
    type: project.type,
    openVersion: activeVersion(project).name,
    exportSettings: `${project.settings.width}x${project.settings.height} at ${project.settings.fps} fps`,
    versions: project.versions.map((v) => {
      const { width, height } = resolutionFor(project.settings, v.aspect);
      const length = versionDuration(v);
      return {
        id: v.id,
        name: v.name,
        shape: v.aspect,
        frame: `${width}x${height}`,
        length: round(length),
        lengthLabel: formatTime(length),
        rows: v.rows.length,
        clips: v.rows.reduce((n, r) => n + r.clips.length, 0),
        ...(v.source
          ? {
              madeFrom:
                project.versions.find((x) => x.id === v.source!.versionId)?.name ?? 'a deleted version',
            }
          : {}),
        ...(v.vertical ? { layout: v.vertical.layout, followTheAction: v.vertical.follow } : {}),
      };
    }),
    files: project.media.map((m) => ({
      ...fileInfo(m),
      onTimeline: used.has(m.id),
      ...(missing.includes(m.id) ? { missing: true } : {}),
    })),
    aiMay: { ...DEFAULT_AI_PERMISSIONS, ...project.ai },
    proposals: (project.proposals ?? []).slice(-5).map((p) => ({
      id: p.id,
      summary: p.summary,
      status: p.status === 'pending' ? 'waiting for the user' : p.status,
      changes: p.changes.length,
    })),
  };
}

export function describeTimeline(project: Project, version: Version): Record<string, unknown> {
  const media = new Map(project.media.map((m) => [m.id, m]));
  const main = mainRow(version);
  const black = blackSpans(version);
  return {
    version: version.name,
    shape: version.aspect,
    length: round(versionDuration(version)),
    ...(black.length ? { blackGaps: black.map((g) => ({ from: round(g.from), to: round(g.to) })) } : {}),
    lengthLabel: formatTime(versionDuration(version)),
    note: 'Rows top to bottom. Picture rows higher up show on top. x/y = centre of the picture in the frame (0..1), scale 1 = fits the frame.',
    ...(version.transitions.length
      ? {
          transitions: version.transitions.map((t) => ({
            row: version.rows.find((r) => r.id === t.rowId)?.name ?? t.rowId,
            at: round(t.atSec),
            type: t.motion ? `${t.motion.name} (made by an AI app)` : t.type,
            duration: round(t.durationSec),
          })),
        }
      : {}),
    rows: version.rows.map((row) => ({
      id: row.id,
      name: row.name,
      kind: row.kind,
      ...(row === main ? { main: true } : {}),
      ...(row.hidden ? { hidden: true } : {}),
      ...(row.locked ? { locked: true } : {}),
      clips: sortClips(row.clips).map((clip) => {
        const item = clip.mediaId ? media.get(clip.mediaId) : undefined;
        const t = transformOf(clip);
        return {
          id: clip.id,
          file: clip.text ? undefined : (item?.name ?? 'missing file'),
          ...(clip.text ? { text: clip.text } : {}),
          start: round(clip.startSec),
          end: round(clipEnd(clip)),
          label: `${stamp(clip.startSec)}–${stamp(clipEnd(clip))}`,
          length: round(clipDuration(clip)),
          fileIn: round(clip.inSec),
          fileOut: round(clip.outSec),
          ...(row.kind === 'video' && !t.band && (t.x !== 0.5 || t.y !== 0.5 || t.scale !== 1)
            ? { x: round(t.x, 3), y: round(t.y, 3), scale: round(t.scale, 3) }
            : {}),
          ...(clip.volume !== undefined && clip.volume !== 1 ? { volume: round(clip.volume) } : {}),
          ...(clip.fadeInSec ? { fadeIn: round(clip.fadeInSec) } : {}),
          ...(clip.fadeOutSec ? { fadeOut: round(clip.fadeOutSec) } : {}),
          ...(clip.duck ? { duck: true } : {}),
          ...(clip.denoise ? { denoise: true } : {}),
          ...(clip.look && Object.keys(clip.look).length ? { look: clip.look } : {}),
          ...(t.crop ? { cropEdges: t.crop } : {}),
          ...(clip.mask ? { mask: clip.mask } : {}),
          ...(clip.keys?.length
            ? {
                keyframes: clip.keys.map((k) => ({
                  at: round(clip.startSec + k.t),
                  ...k.pose,
                  ...(k.ease ? { ease: k.ease } : {}),
                })),
              }
            : {}),
          ...(t.band
            ? {
                strip: `${Math.round(t.band.top * 100)}–${Math.round((t.band.top + t.band.height) * 100)}% of the frame height`,
                crop: t.focus?.length ? `moves (${t.focus.length} points)` : `looks at x ${round(t.x, 3)}`,
              }
            : {}),
        };
      }),
    })),
  };
}

/** The menu of what the editor supports today, so an AI keeps its suggestions possible. */
export function describeCapabilities(): Record<string, unknown> {
  return {
    shapes: { '16:9': 'landscape (YouTube)', '9:16': 'vertical (Shorts, Reels, TikTok)', '1:1': 'square' },
    rows: {
      video: 'videos and images; rows higher up show on top',
      sound: 'music, voice and other sound files; all play together',
      text: 'titles, captions and callouts drawn in the brand kit style; text rows sit on top of every picture',
    },
    clip: {
      cut: 'clips can be split, trimmed at either end, moved and deleted',
      position: 'x, y = centre of the picture, 0..1 of the frame',
      scale: '0.05..4, 1 = fits the frame without cropping',
      volume: '0..2 (2 = twice as loud)',
    },
    layouts: {
      fullScreen: { x: 0.5, y: 0.5, scale: 1 },
      corner: { x: 0.82, y: 0.8, scale: 0.3 },
      sideBySide: 'this clip right half (x 0.75, scale 0.5), the one under it left half (x 0.25, scale 0.5)',
    },
    text: {
      kinds: {
        title: 'big heading in the kit title style and position',
        caption: 'subtitle-style line in the kit caption look; *stars* highlight words',
        callout: 'small label in the top-left corner on the highlight colour',
      },
      edit: 'add_text {text, start, length?, kind?, row?}; set_text {clip, text?, kind?}',
      captions:
        'add_captions {row?} captions all speech in a row from the transcript (see get_transcript); single lines with add_text kind "caption"',
      style:
        'fonts and colours come from the brand kit (get_brand_kit); draft a new kit with propose_brand_kit',
    },
    versions: {
      short: 'propose_short makes a new version from moments (9:16 by default); the original stays',
      vertical: {
        layouts: {
          'camera-top': 'camera in the top 36%, main picture below',
          'no-camera': 'main picture fills the frame',
          split: 'camera top half, main bottom half',
        },
        crop: 'each picture fills its strip; set_focus aims it (x 0..1 of the picture), keys make it follow the action',
        appZones:
          'phone apps cover the right 15% (lower two thirds) and the bottom 15%: keep text and faces out of them',
      },
    },
    sound: {
      edit: 'set_sound {clip, volume? 0..2, fadeIn? s, fadeOut? s, duck?, denoise?} in propose_edits',
      duck: 'turn on for music: it drops to 30% while a mic/camera row has speech, then comes back',
      denoise: 'cleans steady hiss and hum; for mic and camera sound',
    },
    keyframes: {
      edit: "set_keyframes {clip, frames [{at, x?, y?, scale?, opacity?, rotation?, blur?, ease?}]} in propose_edits (picture and text clips; replaces the clip's keyframes, [] removes them)",
      channels:
        'x, y: offset from where the clip normally sits, as fractions of the frame (-2..2). scale: 0..4, 1 = normal size. opacity: 0..1. rotation: degrees clockwise (-360..360), around the picture’s centre (text: around the text). blur: 0..0.1 of the frame height (0.01 = soft, 0.04 = very blurred).',
      timing:
        'at = timeline seconds inside the clip. Before the first frame the clip holds that pose; after the last, it holds the last. Each channel animates between the frames that set it.',
      ease: 'how the clip arrives at a frame: linear, in, out, inOut (default), outBack (overshoot), inBack',
      combines:
        'transitions play on top of keyframes (moves add up, sizes and opacity multiply). Pictures in a vertical-layout strip use set_focus instead.',
      examples: [
        'Ken Burns over a 6 s photo from 0:10: frames [{at:10, scale:1}, {at:16, scale:1.2, x:-0.05, ease:"linear"}]',
        'Title rises into place: frames [{at:3, y:0.15, opacity:0}, {at:3.6, y:0, opacity:1, ease:"out"}]',
      ],
    },
    masks: {
      edit: 'set_mask {clip, mask | null} in propose_edits (picture and text clips; not Short strips)',
      edge: 'keeps the side "angle" points to. angle in CSS degrees: 0 up, 90 right, 180 down, 270 left. "at" 0..1 = where the line sits along that direction, corner to corner (0.5 = middle).',
      rect: 'keeps a box: left, top, width, height as fractions of the picture',
      feather: '0..0.5, softens the edge (0.02 default)',
      invert: 'true keeps the other part',
      frames:
        'animate at / box / feather: [{time (timeline s), at?, left?, …, ease?}]. Before the first frame it holds; after the last it holds.',
      examples: [
        'Wipe in from the left over 1 s, clip starts at 4: {kind:"edge", angle:270, frames:[{time:4, at:1}, {time:5, at:0, ease:"out"}]}',
        'Keep what is below a horizon 55% down, soft: {kind:"edge", angle:180, at:0.55, feather:0.06}',
        'Title behind the horizon: copy the shot to a row above the text row (same start), mask the copy {kind:"edge", angle:180, at:0.55, feather:0.06}, then keyframe the title rising from y:0.2 to y:0 with opacity 0 → 1.',
      ],
    },
    look: {
      edit: 'set_look {clip, look?, crop?} in propose_edits (picture rows only)',
      look: 'radius 0..0.5 rounded corners, opacity 0..1, brightness 0.5..1.5, contrast 0.5..1.5, saturation 0..2, warmth -1..1',
      crop: '{left, right, top, bottom} each 0..0.45 of the picture; not on Short strips (use set_focus there)',
      notYet: 'shadows and borders are not available yet',
    },
    transitions: {
      add: 'add_transition {row, at, type | motion, duration?} in propose_edits; "at" is a cut between two clips on a picture row, or the first clip start / last clip end',
      builtIn: BUILTIN_MOTIONS.map((m) => m.id),
      how: 'The transition plays "out" on the clip before the cut and "in" on the clip after, sharing the length (default 0.6 s, 0.1 to 6 s). Sound is not changed. It dips through whatever is below (black when nothing is); it is not a crossfade.',
      buildYourOwn:
        'If no built-in matches, make a motion and check it with check_motion, then send it as "motion" in add_transition. Preview and export play exactly the same numbers.',
      motionFormat: {
        shape:
          '{ name, in?: Phase, out?: Phase }  where Phase = { dur (0.05 to 3 s), ease, from: Pose, to: Pose }',
        poses: {
          x: 'sideways move as a fraction of the frame width, -2..2 (1 = one whole frame to the right)',
          y: 'vertical move as a fraction of the frame height, -2..2 (1 = one whole frame down)',
          scale: '0..4, 1 = normal size, grows or shrinks around the middle',
          opacity: '0..1',
          rotation: 'degrees clockwise, -360..360, around the middle',
          blur: '0..0.1 of the frame height (0 = sharp)',
          notYet: 'wipe is not available yet',
        },
        ease: EASES,
        note: 'Pose channels left out stay at rest. "in" ends at rest and "out" starts at rest, so usually set only "from" for in and only "to" for out.',
        example: {
          name: 'Morph in right, fly out top-left',
          out: { dur: 0.4, ease: 'in', from: {}, to: { x: -0.6, y: -0.6, scale: 0.3, opacity: 0 } },
          in: { dur: 0.5, ease: 'outBack', from: { x: 0.6, scale: 0.4, opacity: 0 }, to: {} },
        },
      },
    },
    effects: 'not available yet',
    export: { formats: ['mp4'], quality: ['720p', '1080p', 'original'] },
    aiCanEdit: true,
    aiEditingNote:
      'Send edits with propose_edits. The user reviews and applies them (or they apply at once when the user allowed it). Follow the editing rules from get_brand_kit.',
  };
}

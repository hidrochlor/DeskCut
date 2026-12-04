// @vitest-environment node
/**
 * Real export with the bundled FFmpeg: a video, a picture in the corner and music,
 * written to an MP4 that must have the right length, size and both streams.
 */
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AddClip,
  SetClipCrop,
  SetClipKeys,
  SetClipMask,
  SetClipLook,
  SetClipSound,
  SetClipTransform,
} from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { AddRow } from '@shared/commands/rowCommands';
import type { ExportEvent } from '@shared/ipc';
import { activeVersion, createProject } from '@shared/project/createProject';
import { withClassicRows } from './helpers/project';
import { CORNER_TRANSFORM } from '@shared/timeline/geometry';
import type { MediaItem, Project } from '@shared/types/project';
import { defaultOutput, ExportService } from '../src/main/export/ExportService';
import { FfmpegLocator } from '../src/main/ffmpeg/FfmpegLocator';
import { runProcess } from '../src/main/ffmpeg/runProcess';
import { probeFile } from '../src/main/media/probe';

const paths = new FfmpegLocator().locate();
const ffmpegWorks = await runProcess(paths.ffmpeg, ['-version']).then(
  () => true,
  () => false,
);

async function make(args: string[]): Promise<void> {
  await runProcess(paths.ffmpeg, ['-hide_banner', '-y', ...args]);
}

describe.skipIf(!ffmpegWorks)('export with real FFmpeg', () => {
  it('writes an MP4 matching the timeline', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskcut-export-'));
    const video = join(dir, 'game clip.mp4');
    const image = join(dir, 'logo.png');
    const song = join(dir, 'song.m4a');
    await make([
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=30:duration=3',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=3',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      video,
    ]);
    await make(['-f', 'lavfi', '-i', 'color=c=red:s=200x200', '-frames:v', '1', image]);
    await make(['-f', 'lavfi', '-i', 'sine=frequency=660:duration=2', '-c:a', 'aac', song]);

    const media: MediaItem[] = [];
    for (const [id, path, kind] of [
      ['v', video, 'video'],
      ['i', image, 'image'],
      ['s', song, 'audio'],
    ] as const) {
      const info = await probeFile(paths.ffprobe, path);
      media.push({ id, path, kind, info, ...(kind !== 'image' ? { durationSec: info.durationSec } : {}) });
    }
    let project: Project = {
      ...withClassicRows(createProject('Export test')),
      media,
      settings: { width: 640, height: 360, fps: 30 },
    };
    const v = activeVersion(project);
    const top = new AddRow('video', 'Logo');
    const logo = new AddClip(top.row.id, 'i', 0.5);
    const main = new AddClip(v.rows.find((r) => r.name === 'Video 1')!.id, 'v', 0);
    const commands: Command[] = [
      main,
      top,
      logo,
      new SetClipTransform(logo.clipId, CORNER_TRANSFORM),
      new AddClip(v.rows.find((r) => r.name === 'Sound 1')!.id, 's', 1),
      // P9 keyframes: a slow zoom on the main picture, and the logo pops in and fades.
      new SetClipKeys(main.clipId, [
        { t: 0, pose: { scale: 1, blur: 0.02 } },
        { t: 3, pose: { scale: 1.2, x: -0.05, blur: 0, rotation: 6 }, ease: 'linear' },
      ]),
      // P9 mask on a plain picture: wipes in from the left over the first second.
      new SetClipMask(main.clipId, {
        kind: 'edge',
        angle: 270,
        keys: [
          { t: 0, at: 1 },
          { t: 1, at: 0, ease: 'out' },
        ],
      }),
      new SetClipKeys(logo.clipId, [
        { t: 0, pose: { x: 0.1, opacity: 0, rotation: 15, blur: 0.005 } },
        { t: 1, pose: { x: 0, opacity: 1, scale: 1.2 }, ease: 'outBack' },
      ]),
    ];
    let history = emptyHistory();
    for (const c of commands) ({ project, history } = execute(project, history, c));
    // The logo is 5 s by default; the export runs until the last clip ends.

    const events: ExportEvent[] = [];
    const service = new ExportService({ ffmpeg: paths, emit: (e) => events.push(e) });
    const output = defaultOutput(dir, 'Export test');
    await service.start({
      project,
      versionId: project.activeVersionId,
      aspect: '16:9',
      quality: 'original',
      hardware: false,
      output,
    });

    expect(existsSync(output)).toBe(true);
    expect(readdirSync(dir).some((f) => f.includes('.exporting.'))).toBe(false);
    const info = await probeFile(paths.ffprobe, output);
    expect(info.width).toBe(640);
    expect(info.height).toBe(360);
    expect(info.hasAudio).toBe(true);
    expect(info.durationSec).toBeGreaterThan(5.3);
    expect(info.durationSec).toBeLessThan(5.8);
    expect(events.at(-1)).toMatchObject({ type: 'done', output });
    expect(events.some((e) => e.type === 'progress' && e.progress > 0.5)).toBe(true);
    expect(defaultOutput(dir, 'Export test')).toBe(join(dir, 'Export test (2).mp4'));
  }, 60_000);

  it('exports rounded, cropped, colour-fixed pictures and faded, lowered, cleaned sound', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskcut-export-p8-'));
    const video = join(dir, 'talk.mp4');
    const song = join(dir, 'song.m4a');
    await make([
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=30:duration=3',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=3',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      video,
    ]);
    await make(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', '-c:a', 'aac', song]);
    const media: MediaItem[] = [];
    for (const [id, path, kind] of [
      ['v', video, 'video'],
      ['s', song, 'audio'],
    ] as const) {
      const info = await probeFile(paths.ffprobe, path);
      media.push({ id, path, kind, info, durationSec: info.durationSec });
    }
    let project: Project = {
      ...withClassicRows(createProject('Polish')),
      media,
      settings: { width: 640, height: 360, fps: 30 },
    };
    const v = activeVersion(project);
    const pic = new AddClip(v.rows.find((r) => r.name === 'Video 1')!.id, 'v', 0);
    const music = new AddClip(v.rows.find((r) => r.name === 'Sound 1')!.id, 's', 0);
    let history = emptyHistory();
    for (const c of [
      pic,
      music,
      new SetClipLook(pic.clipId, { radius: 0.1, opacity: 0.9, brightness: 1.1, contrast: 1.2, warmth: 0.3 }),
      new SetClipCrop(pic.clipId, { left: 0.1, top: 0.05 }),
      // P9 mask on a picture that already has alpha (rounded, see-through): it multiplies.
      new SetClipMask(pic.clipId, {
        kind: 'rect',
        left: 0.1,
        top: 0.1,
        width: 0.8,
        height: 0.7,
        feather: 0.05,
      }),
      new SetClipSound(pic.clipId, { denoise: true }),
      new SetClipSound(music.clipId, { fadeInSec: 0.5, fadeOutSec: 1, duck: true }),
    ])
      ({ project, history } = execute(project, history, c));

    // The video "talks" the whole time, so the music is lowered.
    const loud = { peaksPerSecond: 10, data: new Uint8Array(30).fill(200) };
    const events: ExportEvent[] = [];
    const service = new ExportService({
      ffmpeg: paths,
      emit: (e) => events.push(e),
      peaksFor: (item) => (item.id === 'v' ? loud : null),
    });
    const output = defaultOutput(dir, 'Polish');
    await service.start({
      project,
      versionId: project.activeVersionId,
      aspect: '16:9',
      quality: 'original',
      hardware: false,
      output,
    });
    expect(events.at(-1)).toMatchObject({ type: 'done', output });
    const info = await probeFile(paths.ffprobe, output);
    expect(info.width).toBe(640);
    expect(info.hasAudio).toBe(true);
    expect(info.durationSec).toBeGreaterThan(2.8);
    expect(info.durationSec).toBeLessThan(3.3);
  }, 60_000);

  it('cancelling stops FFmpeg and leaves no file behind', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskcut-export-'));
    const video = join(dir, 'long.mp4');
    await make([
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30:duration=20',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      video,
    ]);
    const info = await probeFile(paths.ffprobe, video);
    let project: Project = {
      ...withClassicRows(createProject('Cancel')),
      media: [{ id: 'v', path: video, kind: 'video', info, durationSec: info.durationSec }],
    };
    ({ project } = execute(project, emptyHistory(), new AddClip(activeVersion(project).rows[1]!.id, 'v', 0)));
    const events: ExportEvent[] = [];
    const service = new ExportService({ ffmpeg: paths, emit: (e) => events.push(e) });
    const output = join(dir, 'out.mp4');
    const pending = service.start({
      project,
      versionId: project.activeVersionId,
      aspect: '16:9',
      quality: '1080p',
      hardware: false,
      output,
    });
    setTimeout(() => service.cancel(), 400);
    await expect(pending).rejects.toThrow(/cancelled/);
    expect(events.at(-1)).toEqual({ type: 'cancelled' });
    expect(readdirSync(dir)).toEqual(['long.mp4']);
  }, 60_000);
});

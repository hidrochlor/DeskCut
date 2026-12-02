// @vitest-environment node
/**
 * Real export with the bundled FFmpeg: two solid-colour clips with a transition at the cut.
 * We read single pixels back from the MP4 to check the picture really moves/fades, and that the
 * preview maths (poseAt) predicts what the export drew.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AddClip } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { AddTransition } from '@shared/commands/transitionCommands';
import { poseAt, windowsOf } from '@shared/motion/motionWindows';
import { activeVersion, createProject } from '@shared/project/createProject';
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

const W = 320;
const H = 180;

async function solid(dir: string, name: string, color: string): Promise<MediaItem> {
  const path = join(dir, `${name}.mp4`);
  await runProcess(paths.ffmpeg, [
    '-hide_banner',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=${W}x${H}:r=30:d=2`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    path,
  ]);
  const info = await probeFile(paths.ffprobe, path);
  return { id: name, path, kind: 'video', info, durationSec: info.durationSec };
}

/** Red, green, blue (0..255) of one pixel of the output at time t. */
function pixel(file: string, t: number, x: number, y: number): [number, number, number] {
  const out = execFileSync(
    paths.ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(t),
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      `crop=1:1:${x}:${y},format=rgb24`,
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { maxBuffer: 1 << 20 },
  );
  return [out[0]!, out[1]!, out[2]!];
}

async function exportWith(dir: string, type: string, durationSec: number) {
  const media = [await solid(dir, 'red', 'red'), await solid(dir, 'blue', 'blue')];
  let project: Project = {
    ...createProject('T'),
    media,
    settings: { width: W, height: H, fps: 30 },
  };
  const row = activeVersion(project).rows.find((r) => r.name === 'Video 1')!.id;
  const commands: Command[] = [
    new AddClip(row, 'red', 0),
    new AddClip(row, 'blue', 2),
    new AddTransition(row, 2, type, durationSec),
  ];
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  const output = defaultOutput(dir, `T ${type}`);
  const service = new ExportService({ ffmpeg: paths, emit: () => undefined });
  await service.start({
    project,
    versionId: project.activeVersionId,
    aspect: '16:9',
    quality: 'original',
    hardware: false,
    output,
  });
  return { project, output, row };
}

describe.skipIf(!ffmpegWorks)('transitions in a real export', () => {
  it('fade: red dips to black at the cut and blue comes back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskcut-trn-'));
    const exported = await exportWith(dir, 'fade', 1);
    const { output } = exported;
    const mid = (t: number) => pixel(output, t, W / 2, H / 2);
    expect(mid(1.0)[0]).toBeGreaterThan(200); // plain red
    // Part way through the fade-out, the export matches what the preview maths says.
    const { project, row } = { project: exported.project, row: exported.row };
    const version = activeVersion(project);
    const r = version.rows.find((x) => x.id === row)!;
    const red = r.clips.find((c) => c.mediaId === 'red')!;
    const expected = poseAt(windowsOf(version, r, red), 1.9).opacity;
    expect(expected).toBeGreaterThan(0.3);
    expect(expected).toBeLessThan(0.7);
    expect(Math.abs(mid(1.9)[0] / mid(1.0)[0] - expected)).toBeLessThan(0.1);
    expect(mid(2.0)[2]).toBeLessThan(60); // at the cut it is almost black
    expect(mid(3.0)[2]).toBeGreaterThan(200); // plain blue
  }, 90_000);

  it('slide left: the new clip arrives from the right edge', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskcut-trn-'));
    const { output, project, row } = await exportWith(dir, 'slide-left', 1);
    // Just after the cut the blue picture is mostly off to the right: left side is black.
    const version = activeVersion(project);
    const r = version.rows.find((x) => x.id === row)!;
    const blue = r.clips.find((c) => c.mediaId === 'blue')!;
    const t = 2.1;
    const pose = poseAt(windowsOf(version, r, blue), t);
    expect(pose.x).toBeGreaterThan(0.2);
    const left = pixel(output, t, 5, H / 2);
    expect(left[2]).toBeLessThan(60);
    // Once settled it fills the frame.
    expect(pixel(output, 3, 5, H / 2)[2]).toBeGreaterThan(200);
  }, 90_000);
});

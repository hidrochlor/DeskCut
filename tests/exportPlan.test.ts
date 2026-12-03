// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AddClip, AddText, SetClipTransform, SetClipVolume } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { AddRow, SetRowFlag } from '@shared/commands/rowCommands';
import { activeVersion } from '@shared/project/createProject';
import { CORNER_TRANSFORM } from '@shared/timeline/geometry';
import type { Project } from '@shared/types/project';
import { buildExportPlan, ExportError, outputSize } from '../src/main/export/exportPlan';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

const plan = (p: Project, extra: Partial<Parameters<typeof buildExportPlan>[1]> = {}) =>
  buildExportPlan(p, {
    versionId: p.activeVersionId,
    aspect: '16:9',
    quality: '1080p',
    encoder: 'software',
    output: 'out.mp4',
    ...extra,
  });
const graph = (args: string[]): string => args[args.indexOf('-filter_complex') + 1]!;

describe('export size', () => {
  it('follows the shape and the chosen quality, always even', () => {
    const s = { width: 1920, height: 1080, fps: 30 };
    expect(outputSize(s, '16:9', '1080p')).toEqual({ width: 1920, height: 1080 });
    expect(outputSize(s, '16:9', '720p')).toEqual({ width: 1280, height: 720 });
    expect(outputSize(s, '9:16', '1080p')).toEqual({ width: 1080, height: 1920 });
    expect(outputSize(s, '1:1', '720p')).toEqual({ width: 720, height: 720 });
    expect(outputSize({ width: 3840, height: 2160, fps: 30 }, '16:9', 'original')).toEqual({
      width: 3840,
      height: 2160,
    });
  });
});

describe('export plan', () => {
  it('refuses an empty timeline and missing files', () => {
    const p0 = projectWithMedia();
    expect(() => plan(p0)).toThrow(ExportError);
    const p = run(p0, new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 0));
    expect(() => plan(p, { exists: () => false })).toThrow(/missing: game.mp4/);
  });

  it('cuts each clip from its file, stacks pictures bottom row first and mixes sound', () => {
    const p0 = projectWithMedia();
    const v = activeVersion(p0);
    const cam = new AddRow('video', 'Camera');
    const camClip = new AddClip(cam.row.id, 'm-cam', 2);
    const song = new AddClip(rowId(v, 'Sound 1'), 'm-song', 1);
    const p = run(
      p0,
      new AddClip(rowId(v, 'Video 1'), 'm-video', 0),
      cam,
      camClip,
      new SetClipTransform(camClip.clipId, CORNER_TRANSFORM),
      song,
      new SetClipVolume(song.clipId, 1.5),
    );
    const { args, durationSec, width, height } = plan(p);
    expect([durationSec, width, height]).toEqual([31, 1920, 1080]);

    // Inputs in order: game (bottom row), camera, song.
    const files = args.filter((_, i) => args[i - 1] === '-i');
    expect(files).toEqual(['/clips/game.mp4', '/clips/cam.mp4', '/music/song.mp3']);
    const g = graph(args);
    expect(g).toContain('color=c=black:s=1920x1080:r=30:d=31');
    expect(g).toContain('[base][v0]overlay=x=0:y=0');
    // Corner camera: 30% of a vertical clip fitted into 16:9, centred at 82% / 80%.
    expect(g).toMatch(/\[1:v\]fps=30,scale=\d+:324,.*setpts=PTS-STARTPTS\+2\/TB\[v1\]/);
    expect(g).toContain('[o0][v1]overlay=x=');
    expect(g).toContain("enable='between(t,2,12)'");
    // Sound: the game clip's own sound plus the song, louder than 100% is allowed in export.
    expect(g).toContain('[0:a]aresample=48000');
    expect(g).toContain('volume=1.5,adelay=1000:all=1');
    expect(g).toContain('amix=inputs=2:normalize=0');
    expect(args).toContain('libx264');
    expect(args.at(-1)).toBe('out.mp4');
  });

  it('leaves hidden rows out and uses silence when nothing is audible', () => {
    const p0 = projectWithMedia();
    const v = activeVersion(p0);
    const p = run(
      p0,
      new AddClip(rowId(v, 'Video 1'), 'm-cam', 0),
      new AddClip(rowId(v, 'Sound 1'), 'm-song', 0),
      new SetRowFlag(rowId(v, 'Sound 1'), 'hidden', true),
    );
    const { args } = plan(p, { encoder: 'hardware' });
    expect(args.filter((a) => a === '-i')).toHaveLength(1);
    expect(graph(args)).toContain('anullsrc=r=48000');
    expect(args).toContain('h264_qsv');
  });

  it('images are looped for as long as their clip', () => {
    const p0 = projectWithMedia();
    const p = run(p0, new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-logo', 0));
    const { args } = plan(p);
    expect(args.join(' ')).toContain('-loop 1 -framerate 30 -t 5 -i /img/logo.png');
  });

  it('text dragged on the frame is placed with the same offset as in the preview', () => {
    const p0 = projectWithMedia();
    const add = new AddText(rowId(activeVersion(p0), 'Text'), 'Hello', 'title', 0);
    const p1 = run(p0, add);
    const still = graph(plan(p1, { textImage: () => '/t.png' }).args);
    expect(still).toContain('overlay=x=0:y=0');
    const p = run(p1, new SetClipTransform(add.clipId, { x: 0.6, y: 0.4, scale: 1 }));
    expect(graph(plan(p, { textImage: () => '/t.png' }).args)).toContain('overlay=x=192:y=-108');
  });

  it('phone photos (HEIC) export from their full-size JPG copy', () => {
    const p0 = projectWithMedia();
    const withCopy = {
      ...p0,
      media: p0.media.map((m) =>
        m.id === 'm-logo' ? { ...m, path: '/img/IMG_1.HEIC', proxyPath: '/cache/IMG_1/photo.jpg' } : m,
      ),
    };
    const p = run(withCopy, new AddClip(rowId(activeVersion(withCopy), 'Video 1'), 'm-logo', 0));
    const line = plan(p).args.join(' ');
    expect(line).toContain('-i /cache/IMG_1/photo.jpg');
    expect(line).not.toContain('IMG_1.HEIC');
  });
});

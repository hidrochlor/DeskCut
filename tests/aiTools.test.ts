import { DEFAULT_AI_PERMISSIONS } from '@shared/types/project';
// @vitest-environment node
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AddClip, SetClipTransform } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { AddRow } from '@shared/commands/rowCommands';
import type { AiSnapshot } from '@shared/ipc';
import { activeVersion, createProject } from '@shared/project/createProject';
import { CORNER_TRANSFORM } from '@shared/timeline/geometry';
import type { MediaItem, Project } from '@shared/types/project';
import { timelineLevels, toDb } from '../src/main/bridge/audioLevels';
import { AiTools } from '../src/main/bridge/AiTools';
import { frameTimes, sliceAt } from '../src/main/bridge/frames';
import { parseSceneOutput } from '../src/main/bridge/sceneChanges';
import { FfmpegLocator } from '../src/main/ffmpeg/FfmpegLocator';
import { runProcess } from '../src/main/ffmpeg/runProcess';
import { probeFile } from '../src/main/media/probe';
import { projectWithMedia, rowId, withClassicRows } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

function tools(snapshot: AiSnapshot, ffmpeg = 'ffmpeg') {
  const log: string[] = [];
  const t = new AiTools({
    ffmpeg,
    tempDir: tmpdir(),
    snapshot: () => snapshot,
    log: (x) => log.push(x),
    propose: () => undefined,
  });
  return { t, log };
}

const json = (r: { content: Array<{ type: string; text?: string }> }): Record<string, unknown> =>
  JSON.parse(r.content[0]!.text ?? '{}');

describe('reading the project', () => {
  const p0 = projectWithMedia();
  const v = activeVersion(p0);
  const project = run(
    p0,
    new AddClip(rowId(v, 'Video 1'), 'm-video', 0),
    new AddClip(rowId(v, 'Sound 1'), 'm-song', 2),
  );

  it('get_project describes versions and files', async () => {
    const { t, log } = tools({ project, folder: 'C:\\P', missing: ['m-logo'] });
    const out = json(await t.call('get_project'));
    expect(out).toMatchObject({ name: 'Test', openVersion: 'Full cut' });
    expect(out['versions']).toEqual([
      expect.objectContaining({ name: 'Full cut', shape: '16:9', length: 32, clips: 2 }),
    ]);
    expect(out['files']).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'game.mp4', onTimeline: true, size: '1920x1080' }),
        expect.objectContaining({ name: 'logo.png', missing: true, onTimeline: false }),
      ]),
    );
    expect(log).toEqual(['Read the project']);
  });

  it('get_timeline lists rows and clips with times a person can read', async () => {
    const { t } = tools({ project, folder: null, missing: [] });
    const out = json(await t.call('get_timeline', { version: 'full cut' }));
    const rows = out['rows'] as Array<{ name: string; clips: Array<Record<string, unknown>> }>;
    expect(rows.map((r) => r.name)).toEqual(['Text', 'Video 1', 'Sound 1']);
    expect(rows[2]!.clips[0]).toMatchObject({ file: 'song.mp3', start: 2, end: 32, label: '0:02.0–0:32.0' });
  });

  it('explains closed projects, unknown versions and switched-off permissions', async () => {
    expect(
      (await tools({ project: null, folder: null, missing: [] }).t.call('get_project')).content[0],
    ).toMatchObject({ text: expect.stringMatching(/No project is open/) });
    const bad = await tools({ project, folder: null, missing: [] }).t.call('get_timeline', {
      version: 'Short',
    });
    expect(bad).toMatchObject({
      isError: true,
      content: [{ text: 'No version "Short". Versions: "Full cut".' }],
    });
    const off = await tools({
      project: { ...project, ai: { readTimeline: false, soundLevels: true, frames: true, autoApply: false } },
      folder: null,
      missing: [],
    }).t.call('get_timeline');
    expect(off.content[0]).toMatchObject({ text: expect.stringMatching(/turned off reading the timeline/) });
  });
});

describe('sound levels', () => {
  it('combines audible clips, scales by volume and finds quiet stretches', () => {
    const p0 = projectWithMedia();
    const v = activeVersion(p0);
    // Song: loud for 2 s, silent for 3 s, loud again (50 peaks per second).
    const data = new Uint8Array(30 * 50);
    data.fill(200, 0, 100);
    data.fill(200, 250);
    const project = run(p0, new AddClip(rowId(v, 'Sound 1'), 'm-song', 0));
    const result = timelineLevels(
      project,
      activeVersion(project),
      (m) => (m.id === 'm-song' ? { peaksPerSecond: 50, data } : null),
      { to: 8, every: 1 },
    );
    expect(result.levels).toHaveLength(8);
    expect(result.levels[0]!.db).toBe(toDb(200 / 255));
    expect(result.levels[3]!.db).toBe(-60);
    expect(result.quiet).toEqual([{ from: 2, to: 5, label: '0:02.0–0:05.0', length: 3 }]);
    expect(result.notReady).toEqual([]);
  });

  it('says which files are not measured yet', () => {
    const p0 = projectWithMedia();
    const project = run(p0, new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 0));
    expect(timelineLevels(project, activeVersion(project), () => null).notReady).toEqual(['game.mp4']);
  });
});

describe('frames and scene changes', () => {
  it('picks at most 12 times inside the video', () => {
    expect(frameTimes(60, { times: [5, 5, 99, -1] })).toEqual([0, 5, 59.95]);
    expect(frameTimes(60, { from: 0, to: 60, every: 1 })).toHaveLength(12);
    expect(frameTimes(30, {})).toEqual([0, 2.5, 5, 7.5, 10, 12.5, 15, 17.5, 20, 22.5, 25, 27.5]);
  });

  it('cuts the version down to the clips under one moment', () => {
    const p0 = projectWithMedia();
    const v = activeVersion(p0);
    const project = run(
      p0,
      new AddClip(rowId(v, 'Video 1'), 'm-video', 0),
      new AddClip(rowId(v, 'Video 1'), 'm-cam', 10),
    );
    const slice = sliceAt(activeVersion(project), 12, 30);
    const clips = slice.rows.flatMap((r) => r.clips);
    expect(clips).toHaveLength(1);
    expect(clips[0]).toMatchObject({ mediaId: 'm-cam', startSec: 0, inSec: 2 });
  });

  it('reads FFmpeg scene scores', () => {
    const out =
      '[Parsed_metadata_2 @ 0x1] frame:0 pts:90 pts_time:3\n[Parsed_metadata_2 @ 0x1] lavfi.scene_score=0.812\n';
    expect(parseSceneOutput(out)).toEqual([{ t: 3, score: 0.812 }]);
  });
});

const paths = new FfmpegLocator().locate();
const ffmpegWorks = await runProcess(paths.ffmpeg, ['-version']).then(
  () => true,
  () => false,
);

describe.skipIf(!ffmpegWorks)('with real FFmpeg', () => {
  it('returns frames as JPEG images and finds a hard cut', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskcut-ai-'));
    const video = join(dir, 'cut.mp4');
    // Blue for 2 s, then a test pattern: one obvious scene change at 2 s.
    await runProcess(paths.ffmpeg, [
      '-hide_banner',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=320x180:r=30:d=2',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x180:rate=30:duration=2',
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1[v]',
      '-map',
      '[v]',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      video,
    ]);
    const logo = join(dir, 'logo.png');
    await runProcess(paths.ffmpeg, [
      '-hide_banner',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=64x64',
      '-frames:v',
      '1',
      logo,
    ]);
    const info = await probeFile(paths.ffprobe, video);
    const media: MediaItem[] = [
      { id: 'v', path: video, kind: 'video', name: 'cut.mp4', info, durationSec: info.durationSec },
      { id: 'l', path: logo, kind: 'image', name: 'logo.png', info: await probeFile(paths.ffprobe, logo) },
    ];
    let project: Project = {
      ...withClassicRows(createProject('AI')),
      media,
      settings: { width: 640, height: 360, fps: 30 },
    };
    const row = new AddRow('video', 'Logo');
    const logoClip = new AddClip(row.row.id, 'l', 0);
    project = run(
      project,
      new AddClip(activeVersion(project).rows[1]!.id, 'v', 0),
      row,
      logoClip,
      new SetClipTransform(logoClip.clipId, CORNER_TRANSFORM),
    );

    const { t, log } = tools({ project, folder: dir, missing: [] }, paths.ffmpeg);
    const frames = await t.call('get_frames', { times: [1, 3] });
    const images = frames.content.filter((c) => c.type === 'image');
    expect(images).toHaveLength(2);
    expect(images[0]).toMatchObject({ mimeType: 'image/jpeg' });
    expect(Buffer.from((images[0] as { data: string }).data, 'base64').subarray(0, 2)).toEqual(
      Buffer.from([0xff, 0xd8]),
    );

    const scenes = json(await t.call('get_scene_changes', {}));
    const changes = scenes['changes'] as Array<{ at: number }>;
    expect(changes.some((c) => Math.abs(c.at - 2) < 0.1)).toBe(true);
    expect(log).toEqual(['Looked at 2 frames', expect.stringMatching(/^Looked for scene changes/)]);
  }, 60_000);
});

describe('proposing edits', () => {
  const p0 = projectWithMedia();
  const v = activeVersion(p0);
  const project = {
    ...run(p0, new AddClip(rowId(v, 'Video 1'), 'm-video', 0), new AddClip(rowId(v, 'Sound 1'), 'm-song', 0)),
    board: { steps: [{ title: 'Tighten the cut', state: 'next' as const }] },
  };

  it('refuses edits until the board has a plan, then marks the step waiting for review', async () => {
    const boards: unknown[] = [];
    const make = (p: typeof project | Project): AiTools =>
      new AiTools({
        ffmpeg: 'ffmpeg',
        tempDir: tmpdir(),
        snapshot: () => ({ project: p, folder: null, missing: [] }),
        log: () => undefined,
        propose: () => undefined,
        setBoard: (b) => boards.push(b),
      });
    const edit = { summary: 'x', changes: [{ title: 'Cut', ops: [{ op: 'delete_range', from: 1, to: 2 }] }] };
    const unplanned = { ...project, board: undefined };
    const refused = await make(unplanned as Project).call('propose_edits', edit);
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain('Plan first');

    const ok = await make(project).call('propose_edits', edit);
    expect(ok.isError).toBeFalsy();
    expect(boards.at(-1)).toMatchObject({
      steps: [{ title: 'Tighten the cut', state: 'review' }],
      updatedBy: 'ai',
    });

    const off = await make({
      ...unplanned,
      ai: { ...DEFAULT_AI_PERMISSIONS, boardFirst: false },
    } as Project).call('propose_edits', edit);
    expect(off.isError).toBeFalsy();
  });

  it('checks the changes, hands the proposal to the app and tells the AI what happened', async () => {
    const proposals: unknown[] = [];
    const t = new AiTools({
      ffmpeg: 'ffmpeg',
      tempDir: tmpdir(),
      snapshot: () => ({ project, folder: null, missing: [] }),
      log: () => undefined,
      propose: (p) => proposals.push(p),
    });
    const out = json(
      await t.call(
        'propose_edits',
        {
          summary: 'Tighter cut',
          request: 'cut the slow parts and fade in left at 0:04',
          changes: [
            {
              title: 'Remove 2 slow stretches',
              ops: [
                { op: 'delete_range', from: 1, to: 2 },
                { op: 'delete_range', from: 20, to: 24 },
              ],
            },
            { title: 'Fade in left', requested: 'fade in left', ops: [{ op: 'add_effect', at: 4 }] },
            { title: 'Bad', ops: [{ op: 'move_clip', clip: 'x', start: 1 }] },
          ],
        },
        'Some AI app',
      ),
    );
    expect(out).toMatchObject({
      status: 'waiting for the user to review in DeskCut',
      accepted: [{ title: 'Remove 2 slow stretches', detail: '−0:05' }],
      rejected: [{ title: 'Bad' }],
      notSupportedYet: [{ title: 'Fade in left', reason: "DeskCut can't do effects yet." }],
      length: { before: '0:30', after: '0:25' },
    });
    expect(proposals).toEqual([
      expect.objectContaining({
        summary: 'Tighter cut',
        client: 'Some AI app',
        status: 'pending',
        request: 'cut the slow parts and fade in left at 0:04',
      }),
    ]);
  });

  it('updates a waiting proposal, and refuses one already applied', async () => {
    const pending = {
      id: 'prop_1',
      versionId: v.id,
      summary: 'Cut',
      createdAt: '',
      changes: [],
      unsupported: [],
      status: 'pending' as const,
    };
    const sent: Array<{ id: string; changes: unknown[] }> = [];
    const make = (status: 'pending' | 'applied') =>
      new AiTools({
        ffmpeg: 'ffmpeg',
        tempDir: tmpdir(),
        snapshot: () => ({
          project: { ...project, proposals: [{ ...pending, status }] },
          folder: null,
          missing: [],
        }),
        log: () => undefined,
        propose: (p) => sent.push(p),
      });
    await make('pending').call('update_proposal', {
      id: 'prop_1',
      changes: [{ title: 'Keep only one cut', ops: [{ op: 'delete_range', from: 1, to: 2 }] }],
    });
    expect(sent[0]).toMatchObject({ id: 'prop_1', changes: [{ title: 'Keep only one cut' }] });
    const refused = await make('applied').call('update_proposal', { id: 'prop_1', changes: [] });
    expect(refused).toMatchObject({
      isError: true,
      content: [{ text: expect.stringMatching(/already applied/) }],
    });
  });
});

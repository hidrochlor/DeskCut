// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { applyChanges, checkChanges, readChanges } from '@shared/ai/edits';
import { AddClip, AddText, SetClipKeys, SplitClips, TrimClip } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { cleanKeys, keyPoseAt, keySampleTimes, sliceKeys, stackPoses } from '@shared/motion/keyframes';
import { REST } from '@shared/motion/MotionSpec';
import { activeVersion } from '@shared/project/createProject';
import { findClip } from '@shared/timeline/timeline';
import { frameAt } from '@shared/timeline/frameAt';
import type { Project } from '@shared/types/project';
import { buildExportPlan } from '../src/main/export/exportPlan';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

/** The game clip (10 s) at 2 s on Video 1, with a key at 0 (normal) and 4 s in (bigger, moved right). */
function keyed(): { project: Project; clipId: string } {
  const p0 = projectWithMedia();
  const add = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 2);
  const p1 = run(p0, add);
  const project = run(
    p1,
    new SetClipKeys(add.clipId, [
      { t: 0, pose: { scale: 1, x: 0 } },
      { t: 4, pose: { scale: 1.5, x: 0.2 }, ease: 'linear' },
    ]),
  );
  return { project, clipId: add.clipId };
}

describe('keyframe maths', () => {
  it('holds before the first key and after the last, and eases in between per channel', () => {
    const keys = [
      { t: 1, pose: { x: 0 } },
      { t: 3, pose: { x: 1, opacity: 0.5 }, ease: 'linear' as const },
    ];
    expect(keyPoseAt(keys, 0).x).toBe(0);
    expect(keyPoseAt(keys, 2).x).toBeCloseTo(0.5);
    expect(keyPoseAt(keys, 9).x).toBe(1);
    // Opacity is only set by one key: it holds that value everywhere.
    expect(keyPoseAt(keys, 0).opacity).toBe(0.5);
    // Nothing sets scale: it stays at rest.
    expect(keyPoseAt(keys, 2).scale).toBe(1);
    expect(keyPoseAt(undefined, 2)).toEqual(REST);
  });

  it('stacks keyframes and a transition: moves add, sizes and opacity multiply', () => {
    const a = { ...REST, x: 0.1, scale: 2, opacity: 0.5 };
    const b = { ...REST, x: 0.2, scale: 0.5, opacity: 0.5 };
    expect(stackPoses(a, b)).toMatchObject({ x: 0.30000000000000004, scale: 1, opacity: 0.25 });
  });

  it('cleans untrusted keys: sorted, inside the clip, clamped, merged, unknown channels dropped', () => {
    const notes: string[] = [];
    const keys = cleanKeys(
      [
        { t: 5, pose: { x: 9 } },
        { t: -1, pose: { scale: 1 } },
        { t: 5.001, pose: { y: 0.1 } },
        { t: 2, pose: { rotation: 30 } },
        { t: 'soon', pose: { x: 1 } },
      ],
      4,
      (n) => notes.push(n),
    );
    expect(keys.map((k) => k.t)).toEqual([0, 4]);
    expect(keys[1]!.pose).toEqual({ x: 2, y: 0.1 });
    expect(notes.some((n) => n.includes('rotation'))).toBe(true);
    expect(notes.some((n) => n.includes('kept within'))).toBe(true);
  });

  it('samples eased stretches finely and straight ones once', () => {
    const times = keySampleTimes(
      [
        { t: 0, pose: { x: 0 } },
        { t: 1, pose: { x: 1 }, ease: 'linear' },
        { t: 2, pose: { x: 0 } },
      ],
      0,
      2,
    );
    expect(times.filter((t) => t > 0 && t < 1)).toHaveLength(0);
    expect(times.filter((t) => t > 1 && t < 2)).toHaveLength(11);
  });

  it('slicing a clip keeps what shows at the new edges', () => {
    const keys = [
      { t: 0, pose: { x: 0 } },
      { t: 4, pose: { x: 1 }, ease: 'linear' as const },
    ];
    const right = sliceKeys(keys, 2, 6)!;
    expect(right[0]).toEqual({ t: 0, pose: expect.objectContaining({ x: 0.5 }) });
    expect(keyPoseAt(right, 2).x).toBeCloseTo(1);
  });
});

describe('keyframes on the timeline', () => {
  it('pose the picture at the playhead (what the preview shows)', () => {
    const { project } = keyed();
    const v = activeVersion(project);
    expect(frameAt(v, project.media, 2).pictures[0]!.pose).toMatchObject({ scale: 1, x: 0 });
    expect(frameAt(v, project.media, 4).pictures[0]!.pose.scale).toBeCloseTo(1.25);
    expect(frameAt(v, project.media, 9).pictures[0]!.pose).toMatchObject({ scale: 1.5, x: 0.2 });
  });

  it('splitting keeps each half looking the same', () => {
    const { project, clipId } = keyed();
    const p = run(project, new SplitClips([clipId], 4));
    const v = activeVersion(p);
    const clips = v.rows.find((r) => r.name === 'Video 1')!.clips;
    expect(clips).toHaveLength(2);
    expect(frameAt(v, p.media, 3).pictures[0]!.pose.scale).toBeCloseTo(1.125);
    expect(frameAt(v, p.media, 5).pictures[0]!.pose.scale).toBeCloseTo(1.375);
    expect(findClip(v, clipId)!.clip.keys!.at(-1)!.t).toBeCloseTo(2);
  });

  it('trimming the start keeps keys on the same moments', () => {
    const { project, clipId } = keyed();
    const p = run(project, new TrimClip(clipId, 'start', 4));
    const v = activeVersion(p);
    expect(frameAt(v, p.media, 6).pictures[0]!.pose.scale).toBeCloseTo(1.5);
    expect(frameAt(v, p.media, 4).pictures[0]!.pose.scale).toBeCloseTo(1.25);
  });

  it('are not allowed on sound clips', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(rowId(activeVersion(p0), 'Sound 1'), 'm-song', 0);
    const p1 = run(p0, add);
    expect(() => run(p1, new SetClipKeys(add.clipId, [{ t: 0, pose: { x: 0.1 } }]))).toThrow(/no keyframes/);
  });
});

describe('keyframes in the export', () => {
  const plan = (p: Project) =>
    buildExportPlan(p, {
      versionId: p.activeVersionId,
      aspect: '16:9',
      quality: '1080p',
      encoder: 'software',
      output: 'out.mp4',
      textImage: () => '/t.png',
    });
  const graph = (args: string[]): string => args[args.indexOf('-filter_complex') + 1]!;

  it('animate a picture over its whole clip with per-frame size and position', () => {
    const g = graph(plan(keyed().project).args);
    expect(g).toContain('eval=frame');
    // Moves right by 0.2 of the frame by 4 s into the clip (6 s on the timeline).
    expect(g).toMatch(/if\(lt\(t,6\)/);
  });

  it('animate text too', () => {
    const p0 = projectWithMedia();
    const add = new AddText(rowId(activeVersion(p0), 'Text'), 'Hi', 'title', 0);
    const p = run(
      p0,
      add,
      new SetClipKeys(add.clipId, [
        { t: 0, pose: { y: 0.2, opacity: 0 } },
        { t: 1, pose: { y: 0, opacity: 1 }, ease: 'out' },
      ]),
    );
    const g = graph(plan(p).args);
    expect(g).toContain('blend=all_expr');
  });
});

describe('set_keyframes from the AI', () => {
  it('reads timeline times, turns them into clip keys and arrives as one change', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 2);
    const p = run(p0, add);
    const read = readChanges([
      {
        title: 'Ken Burns',
        ops: [
          {
            op: 'set_keyframes',
            clip: add.clipId,
            frames: [
              { at: 2, scale: 1 },
              { at: 8, scale: 1.2, x: -0.05, ease: 'linear', rotation: 10 },
            ],
          },
        ],
      },
    ]);
    expect(read.invalid).toEqual([]);
    expect(read.notes.some((n) => n.reason.includes('rotation'))).toBe(true);
    const out = applyChanges(p, activeVersion(p), read.changes);
    expect(findClip(out, add.clipId)!.clip.keys).toEqual([
      { t: 0, pose: { scale: 1 } },
      { t: 6, pose: { scale: 1.2, x: -0.05 }, ease: 'linear' },
    ]);
  });

  it('explains frames outside the clip and refuses sound clips', () => {
    const p0 = projectWithMedia();
    const v0 = activeVersion(p0);
    const pic = new AddClip(rowId(v0, 'Video 1'), 'm-video', 0);
    const song = new AddClip(rowId(v0, 'Sound 1'), 'm-song', 0);
    const p = run(p0, pic, song);
    const { changes } = readChanges([
      { title: 'Late', ops: [{ op: 'set_keyframes', clip: pic.clipId, frames: [{ at: 50, x: 0.1 }] }] },
      { title: 'Song', ops: [{ op: 'set_keyframes', clip: song.clipId, frames: [{ at: 1, x: 0.1 }] }] },
    ]);
    const checked = checkChanges(p, activeVersion(p), changes);
    expect(checked.rejected.map((r) => r.reason)).toEqual([
      expect.stringMatching(/outside that clip/),
      expect.stringMatching(/Sound clips have no keyframes/),
    ]);
  });
});

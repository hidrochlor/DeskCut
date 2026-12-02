import { describe, expect, it } from 'vitest';
import { applyChanges, checkChanges, readChanges, removedRanges } from '@shared/ai/edits';
import { AddClip, RippleDelete } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { SetRowFlag } from '@shared/commands/rowCommands';
import { activeVersion } from '@shared/project/createProject';
import { versionDuration } from '@shared/timeline/timeline';
import type { Project } from '@shared/types/project';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

/** Game clip 0–10 s on Video 1, song 0–30 s on Sound 1. */
function setup(): Project {
  const p0 = projectWithMedia();
  const v = activeVersion(p0);
  return run(
    p0,
    new AddClip(rowId(v, 'Video 1'), 'm-video', 0),
    new AddClip(rowId(v, 'Sound 1'), 'm-song', 0),
  );
}

describe('removing a stretch (ripple delete)', () => {
  it('cuts every row and closes the gap, keeping the picture in sync with the sound', () => {
    const p = setup();
    const v = new RippleDelete(2, 5).apply(activeVersion(p));
    const video = v.rows.find((r) => r.name === 'Video 1')!.clips;
    const sound = v.rows.find((r) => r.name === 'Sound 1')!.clips;
    expect(video).toEqual([
      expect.objectContaining({ startSec: 0, inSec: 0, outSec: 2 }),
      expect.objectContaining({ startSec: 2, inSec: 5, outSec: 10 }),
    ]);
    expect(sound.map((c) => [c.startSec, c.inSec, c.outSec])).toEqual([
      [0, 0, 2],
      [2, 5, 30],
    ]);
    expect(versionDuration(v)).toBe(27);
  });

  it('without ripple leaves a gap', () => {
    const v = new RippleDelete(2, 5, false).apply(activeVersion(setup()));
    expect(versionDuration(v)).toBe(30);
    expect(v.rows.find((r) => r.name === 'Video 1')!.clips[1]).toMatchObject({ startSec: 5, inSec: 5 });
  });

  it('refuses when a locked row would fall out of step', () => {
    const p0 = setup();
    const p = run(p0, new SetRowFlag(rowId(activeVersion(p0), 'Sound 1'), 'locked', true));
    expect(() => new RippleDelete(2, 5).apply(activeVersion(p))).toThrow(/Sound 1" is locked/);
  });
});

describe('reading what the AI sends', () => {
  it('keeps good changes, flags unknown and not-yet edits, rejects broken ones', () => {
    const read = readChanges([
      { title: 'Remove a slow bit', ops: [{ op: 'delete_range', from: 2, to: 5 }] },
      { title: 'Fade in left', requested: 'fade in left', ops: [{ op: 'add_transition', at: 4 }] },
      { title: 'Spin', ops: [{ op: 'spin_3d' }] },
      { title: 'Broken', ops: [{ op: 'delete_range', from: 'soon' }] },
      { title: 'No ops' },
    ]);
    expect(read.changes.map((c) => c.title)).toEqual(['Remove a slow bit']);
    expect(read.unsupported).toEqual([
      { title: 'Fade in left', reason: "DeskCut can't do transitions yet." },
      { title: 'Spin', reason: expect.stringContaining('no edit called "spin_3d"') },
    ]);
    expect(read.invalid.map((i) => i.title)).toEqual(['Broken', 'No ops']);
    expect(readChanges('nope').invalid[0]!.reason).toMatch(/must be a list/);
  });
});

describe('applying changes', () => {
  it('reads every time on the timeline as it is now, whatever the order', () => {
    const p = setup();
    const v = activeVersion(p);
    const { changes } = readChanges([
      { title: 'A', ops: [{ op: 'delete_range', from: 2, to: 4 }] },
      { title: 'B', ops: [{ op: 'delete_range', from: 20, to: 25 }] },
    ]);
    const out = applyChanges(p, v, changes);
    expect(versionDuration(out)).toBe(23);
    // Song: 0–2, then 4–20 moved to 2, then 25–30 moved to 18.
    expect(out.rows.find((r) => r.name === 'Sound 1')!.clips.map((c) => [c.startSec, c.inSec])).toEqual([
      [0, 0],
      [2, 4],
      [18, 25],
    ]);
    expect(removedRanges(changes)).toEqual([
      { from: 2, to: 4 },
      { from: 20, to: 25 },
    ]);
  });

  it('checks each change on its own, explaining what is wrong and adding a length note', () => {
    const p = setup();
    const v = activeVersion(p);
    const clipId = v.rows.find((r) => r.name === 'Video 1')!.clips[0]!.id;
    const { changes } = readChanges([
      { title: 'Cut', ops: [{ op: 'delete_range', from: 2, to: 5 }] },
      { title: 'Corner', ops: [{ op: 'set_clip', clip: clipId, layout: 'corner' }] },
      { title: 'Ghost', ops: [{ op: 'delete_clip', clip: 'clip_nope' }] },
      { title: 'Too late', ops: [{ op: 'split', at: 99 }] },
      { title: 'Music down', ops: [{ op: 'set_row', row: 'sound 1', hidden: true }] },
    ]);
    const checked = checkChanges(p, v, changes);
    expect(checked.accepted.map((c) => [c.title, c.detail])).toEqual([
      ['Cut', '−0:03'],
      ['Corner', undefined],
      ['Music down', undefined],
    ]);
    expect(checked.rejected).toEqual([
      { title: 'Ghost', reason: 'No clip "clip_nope" (clip ids come from get_timeline).' },
      { title: 'Too late', reason: expect.stringMatching(/outside the video/) },
    ]);
  });
});

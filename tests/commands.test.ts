import { describe, expect, it } from 'vitest';
import {
  AddClip,
  DeleteClips,
  MoveClip,
  SetClipTransform,
  SplitClips,
  TrimClip,
} from '@shared/commands/clipCommands';
import { CommandBundle, CommandError, type Command } from '@shared/commands/Command';
import { emptyHistory, execute, HISTORY_LIMIT, MERGE_WINDOW_MS, redo, undo } from '@shared/commands/history';
import { AddRow, MoveRow, MoveRowTo, RemoveRow, SetRowFlag } from '@shared/commands/rowCommands';
import { activeVersion } from '@shared/project/createProject';
import { clipEnd, findClip } from '@shared/timeline/timeline';
import type { Project } from '@shared/types/project';
import { projectWithMedia, rowId } from './helpers/project';

/** Runs commands one after another, like the app does. */
function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

const video1 = (p: Project): string => rowId(activeVersion(p), 'Video 1');
const sound1 = (p: Project): string => rowId(activeVersion(p), 'Sound 1');

describe('clip commands', () => {
  it('adds a clip at the asked time; a taken spot puts it on a new row above, same time', () => {
    const p0 = projectWithMedia();
    const a = new AddClip(video1(p0), 'm-video', 0);
    const b = new AddClip(video1(p0), 'm-video', 3); // would overlap "a"
    const p = run(p0, a, b);
    const v = activeVersion(p);
    expect(findClip(v, a.clipId)?.clip).toMatchObject({ startSec: 0, inSec: 0, outSec: 10 });
    const placed = findClip(v, b.clipId)!;
    expect(placed.clip.startSec).toBe(3);
    const rows = v.rows.filter((r) => r.kind === 'video');
    expect(rows.indexOf(placed.row)).toBeLessThan(rows.findIndex((r) => r.id === video1(p0)));
  });

  it('refuses a file on the wrong kind of row', () => {
    const p = projectWithMedia();
    expect(() => run(p, new AddClip(sound1(p), 'm-video', 0))).toThrow(CommandError);
    expect(() => run(p, new AddClip(video1(p), 'm-song', 0))).toThrow(/sound row/);
  });

  it('moves a clip in time and between rows of the same kind, never between kinds', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(video1(p0), 'm-video', 0);
    const addRow = new AddRow('video');
    let p = run(p0, add, addRow, new MoveClip(add.clipId, addRow.row.id, 4));
    const found = findClip(activeVersion(p), add.clipId);
    expect(found?.row.id).toBe(addRow.row.id);
    expect(found?.clip.startSec).toBe(4);
    expect(() => (p = run(p, new MoveClip(add.clipId, sound1(p), 0)))).toThrow(/between video and sound/);
  });

  it('trims within the source length and keeps the picture in place when trimming the start', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(video1(p0), 'm-video', 0);
    let p = run(p0, add, new TrimClip(add.clipId, 'start', 2), new TrimClip(add.clipId, 'end', 99));
    const clip = findClip(activeVersion(p), add.clipId)!.clip;
    expect(clip).toMatchObject({ startSec: 2, inSec: 2, outSec: 10 });
    p = run(p, new TrimClip(add.clipId, 'start', -5));
    expect(findClip(activeVersion(p), add.clipId)!.clip).toMatchObject({ startSec: 0, inSec: 0 });
  });

  it('splits a clip into two that play on without a gap', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(video1(p0), 'm-video', 0);
    const p = run(p0, add, new SplitClips([add.clipId], 4));
    const clips = activeVersion(p).rows.find((r) => r.id === video1(p))!.clips;
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({ startSec: 0, inSec: 0, outSec: 4 });
    expect(clips[1]).toMatchObject({ startSec: 4, inSec: 4, outSec: 10 });
    expect(clipEnd(clips[1]!)).toBe(10);
    expect(() => run(p, new SplitClips([add.clipId], 0))).toThrow(/Nothing to split/);
  });

  it('locked rows refuse edits with a readable reason', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(video1(p0), 'm-video', 0);
    const p = run(p0, add, new SetRowFlag(video1(p0), 'locked', true));
    expect(() => run(p, new DeleteClips([add.clipId]))).toThrow(/locked/);
    expect(() => run(p, new SetClipTransform(add.clipId, { x: 0, y: 0, scale: 2 }))).toThrow(/locked/);
  });

  it('a bundle applies all of its commands or none', () => {
    const p0 = projectWithMedia();
    const addRow = new AddRow('sound');
    const ok = new AddClip(addRow.row.id, 'm-song', 0);
    expect(activeVersion(run(p0, new CommandBundle('Add', [addRow, ok]))).rows).toHaveLength(4);
    const bad = new CommandBundle('Add', [new AddRow('sound'), new AddClip(video1(p0), 'm-song', 0)]);
    expect(() => run(p0, bad)).toThrow(CommandError);
  });
});

describe('row commands', () => {
  it('new picture rows go on top, sound rows at the bottom; reorder moves one step', () => {
    const p0 = projectWithMedia();
    const v2 = new AddRow('video');
    const s2 = new AddRow('sound');
    let p = run(p0, v2, s2);
    expect(activeVersion(p).rows.map((r) => r.name)).toEqual([
      'Text',
      'Video 2',
      'Video 1',
      'Sound 1',
      'Sound 2',
    ]);
    p = run(p, new MoveRow(v2.row.id, 1));
    expect(activeVersion(p).rows.map((r) => r.name)).toEqual([
      'Text',
      'Video 1',
      'Video 2',
      'Sound 1',
      'Sound 2',
    ]);
  });

  it('keeps at least one video row', () => {
    const p = projectWithMedia();
    expect(() => run(p, new RemoveRow(video1(p)))).toThrow(/at least one video row/);
  });
});

describe('undo history', () => {
  it('undo and redo restore exact versions, media is never touched', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(video1(p0), 'm-video', 0);
    const r1 = execute(p0, emptyHistory(), add);
    const r2 = undo(r1.project, r1.history);
    expect(r2.project.versions).toBe(p0.versions);
    expect(r2.project.media).toBe(r1.project.media);
    const r3 = redo(r2.project, r2.history);
    expect(r3.project.versions).toBe(r1.project.versions);
    expect(r3.history.past.map((e) => e.label)).toEqual(['Add clip']);
  });

  it('a drag (same merge key, close in time) is one undo step', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(video1(p0), 'm-video', 0);
    let r = execute(p0, emptyHistory(), add, { now: 0 });
    for (let i = 1; i <= 5; i += 1) {
      r = execute(r.project, r.history, new MoveClip(add.clipId, video1(p0), i), {
        mergeKey: 'drag-1',
        now: i * 16,
      });
    }
    expect(r.history.past).toHaveLength(2);
    const back = undo(r.project, r.history);
    expect(findClip(activeVersion(back.project), add.clipId)?.clip.startSec).toBe(0);

    const later = execute(r.project, r.history, new MoveClip(add.clipId, video1(p0), 8), {
      mergeKey: 'drag-1',
      now: 80 + MERGE_WINDOW_MS + 1,
    });
    expect(later.history.past).toHaveLength(3);
  });

  it('a new edit clears redo, and history is capped', () => {
    const p0 = projectWithMedia();
    let r = execute(p0, emptyHistory(), new AddRow('video'));
    r = undo(r.project, r.history);
    r = execute(r.project, r.history, new AddRow('sound'));
    expect(r.history.future).toHaveLength(0);
    for (let i = 0; i < HISTORY_LIMIT + 5; i += 1)
      r = execute(r.project, r.history, new SetRowFlag(video1(p0), 'hidden', i % 2 === 0));
    expect(r.history.past).toHaveLength(HISTORY_LIMIT);
  });

  it('an edit that changes nothing is not recorded', () => {
    const p0 = projectWithMedia();
    const r = execute(p0, emptyHistory(), new MoveRow(activeVersion(p0).rows[0]!.id, -1));
    expect(r.history.past).toHaveLength(0);
  });
});

describe('MoveRowTo', () => {
  it('moves to a position but keeps pictures above sound', () => {
    const p0 = projectWithMedia();
    const s2 = new AddRow('sound');
    let p = run(p0, s2, new MoveRowTo(s2.row.id, 0));
    expect(activeVersion(p).rows.map((r) => r.name)).toEqual(['Text', 'Video 1', 'Sound 2', 'Sound 1']);
    p = run(p, new MoveRowTo(rowId(activeVersion(p), 'Text'), 99));
    expect(activeVersion(p).rows.map((r) => r.name)).toEqual(['Video 1', 'Text', 'Sound 2', 'Sound 1']);
  });
});

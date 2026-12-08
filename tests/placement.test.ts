import { describe, expect, it } from 'vitest';
import {
  AddClip,
  ClipToRow,
  MoveClip,
  RippleDelete,
  SetClipLook,
  SetClipTransform,
} from '@shared/commands/clipCommands';
import { CommandError, type Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { AddRow, SetRowFlag } from '@shared/commands/rowCommands';
import { describeTimeline } from '@shared/mcp/describe';
import { activeVersion } from '@shared/project/createProject';
import { blackSpans, defaultRowFor, hiddenSpans, landingRow, mainRow } from '@shared/timeline/placement';
import { findClip } from '@shared/timeline/timeline';
import type { Project, Version } from '@shared/types/project';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

const v = (p: Project): Version => activeVersion(p);
const videoRows = (p: Project) => v(p).rows.filter((r) => r.kind === 'video');
const rowOf = (p: Project, clipId: string) => findClip(v(p), clipId)!.row;

describe('Main and where new clips go', () => {
  it('Main is the bottom video row; adding without a row goes there, even with rows above', () => {
    const p0 = projectWithMedia();
    const above = new AddRow('video');
    const p = run(p0, above);
    expect(mainRow(v(p))?.id).toBe(rowId(v(p0), 'Video 1'));
    expect(defaultRowFor(v(p), 'video')?.id).toBe(rowId(v(p0), 'Video 1'));
    expect(defaultRowFor(v(p), 'sound')?.id).toBe(rowId(v(p0), 'Sound 1'));
  });

  it('a locked Main sends new clips to the lowest unlocked video row', () => {
    const p0 = projectWithMedia();
    const above = new AddRow('video');
    const p = run(p0, above, new SetRowFlag(rowId(v(p0), 'Video 1'), 'locked', true));
    expect(defaultRowFor(v(p), 'video')?.id).toBe(above.row.id);
  });
});

describe('a taken spot: land on the row above, same time', () => {
  it('uses a free row above before making a new one', () => {
    const p0 = projectWithMedia();
    const main = rowId(v(p0), 'Video 1');
    const top = new AddRow('video');
    const a = new AddClip(main, 'm-video', 0);
    const p = run(p0, top, a);
    expect(landingRow(v(p), main, 4, 3)?.id).toBe(top.row.id);
    const b = new AddClip(main, 'm-logo', 4);
    const p2 = run(p, b);
    expect(rowOf(p2, b.clipId).id).toBe(top.row.id);
    expect(findClip(v(p2), b.clipId)!.clip.startSec).toBe(4);
    expect(videoRows(p2)).toHaveLength(2);
  });

  it('makes a new row directly above when nothing is free', () => {
    const p0 = projectWithMedia();
    const main = rowId(v(p0), 'Video 1');
    const a = new AddClip(main, 'm-video', 0);
    const b = new AddClip(main, 'm-video', 2);
    const p = run(p0, a, b);
    const rows = videoRows(p);
    expect(rows).toHaveLength(2);
    expect(rowOf(p, b.clipId).id).toBe(rows[0]!.id);
    expect(mainRow(v(p))?.id).toBe(main);
  });

  it('dragging a clip onto a taken spot keeps its time and lifts it above', () => {
    const p0 = projectWithMedia();
    const main = rowId(v(p0), 'Video 1');
    const a = new AddClip(main, 'm-video', 0);
    const b = new AddClip(main, 'm-logo', 10);
    const p = run(p0, a, b, new MoveClip(b.clipId, main, 3));
    expect(findClip(v(p), b.clipId)!.clip.startSec).toBe(3);
    expect(rowOf(p, b.clipId).id).not.toBe(main);
    expect(findClip(v(p), a.clipId)!.clip.startSec).toBe(0);
  });

  it('sound lands on a row below instead (sound rows all play)', () => {
    const p0 = projectWithMedia();
    const s1 = rowId(v(p0), 'Sound 1');
    const a = new AddClip(s1, 'm-song', 0);
    const b = new AddClip(s1, 'm-song', 5);
    const p = run(p0, a, b);
    const sounds = v(p).rows.filter((r) => r.kind === 'sound');
    expect(sounds).toHaveLength(2);
    expect(rowOf(p, b.clipId).id).toBe(sounds[1]!.id);
  });
});

describe('Bring to front / Send back', () => {
  it('moves a clip up a row and back down at the same time', () => {
    const p0 = projectWithMedia();
    const main = rowId(v(p0), 'Video 1');
    const a = new AddClip(main, 'm-logo', 2);
    let p = run(p0, a, new ClipToRow(a.clipId, 'front'));
    expect(rowOf(p, a.clipId).id).not.toBe(main);
    expect(findClip(v(p), a.clipId)!.clip.startSec).toBe(2);
    p = run(p, new ClipToRow(a.clipId, 'back'));
    expect(rowOf(p, a.clipId).id).toBe(main);
  });

  it('Send back refuses when the spot below is taken or it is already on Main', () => {
    const p0 = projectWithMedia();
    const main = rowId(v(p0), 'Video 1');
    const a = new AddClip(main, 'm-video', 0);
    const b = new AddClip(main, 'm-logo', 3); // lands above
    const p = run(p0, a, b);
    expect(() => run(p, new ClipToRow(b.clipId, 'back'))).toThrow(/already has a clip there/);
    expect(() => run(p, new ClipToRow(a.clipId, 'back'))).toThrow(/bottom row/);
  });

  it('has no front or back for sound', () => {
    const p0 = projectWithMedia();
    const s = new AddClip(rowId(v(p0), 'Sound 1'), 'm-song', 0);
    const p = run(p0, s);
    expect(() => run(p, new ClipToRow(s.clipId, 'front'))).toThrow(CommandError);
  });
});

describe('hidden parts and black gaps', () => {
  it('marks the part of a clip covered by a full-frame clip above', () => {
    const p0 = projectWithMedia();
    const main = rowId(v(p0), 'Video 1');
    const a = new AddClip(main, 'm-video', 0);
    const b = new AddClip(main, 'm-video', 4); // lands above, 4..14
    const p = run(p0, a, b);
    const clip = findClip(v(p), a.clipId)!.clip;
    expect(hiddenSpans(v(p), p.media, main, clip)).toEqual([{ from: 4, to: 10 }]);
  });

  it('does not count a smaller, see-through or wrong-shape clip as covering', () => {
    const p0 = projectWithMedia();
    const main = rowId(v(p0), 'Video 1');
    const a = new AddClip(main, 'm-video', 0);
    const small = new AddClip(main, 'm-video', 0);
    const cam = new AddClip(main, 'm-cam', 0); // 9:16 in a 16:9 frame: bars at the sides
    let p = run(p0, a, small, new SetClipTransform(small.clipId, { x: 0.5, y: 0.5, scale: 0.4 }));
    const clipA = () => findClip(v(p), a.clipId)!.clip;
    expect(hiddenSpans(v(p), p.media, main, clipA())).toEqual([]);
    p = run(
      p,
      new SetClipTransform(small.clipId, { x: 0.5, y: 0.5, scale: 1 }),
      new SetClipLook(small.clipId, { opacity: 0.5 }),
    );
    expect(hiddenSpans(v(p), p.media, main, clipA())).toEqual([]);
    p = run(p, new SetClipLook(small.clipId, { opacity: 1 }), cam);
    expect(hiddenSpans(v(p), p.media, main, clipA())).toEqual([{ from: 0, to: 10 }]);
    p = run(p, new SetRowFlag(rowOf(p, small.clipId).id, 'hidden', true));
    expect(hiddenSpans(v(p), p.media, main, clipA())).toEqual([]);
  });

  it('finds stretches with no picture and closes one; the AI sees them too', () => {
    const p0 = projectWithMedia();
    const main = rowId(v(p0), 'Video 1');
    const a = new AddClip(main, 'm-video', 2);
    const b = new AddClip(main, 'm-video', 15);
    let p = run(p0, a, b);
    expect(blackSpans(v(p))).toEqual([
      { from: 0, to: 2 },
      { from: 12, to: 15 },
    ]);
    expect(describeTimeline(p, v(p))['blackGaps']).toEqual([
      { from: 0, to: 2 },
      { from: 12, to: 15 },
    ]);
    const close = new RippleDelete(12, 15, true, 'Close gap');
    expect(close.label).toBe('Close gap');
    p = run(p, close);
    expect(findClip(v(p), b.clipId)!.clip.startSec).toBe(12);
    expect(blackSpans(v(p))).toEqual([{ from: 0, to: 2 }]);
  });

  it('marks Main in the timeline the AI reads', () => {
    const p = projectWithMedia();
    const rows = describeTimeline(p, v(p))['rows'] as Array<{ name: string; main?: boolean }>;
    expect(rows.filter((r) => r.main).map((r) => r.name)).toEqual(['Video 1']);
  });
});

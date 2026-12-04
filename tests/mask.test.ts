// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { applyChanges, checkChanges, readChanges } from '@shared/ai/edits';
import { AddClip, AddText, SetClipMask, SplitClips } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import {
  cleanMask,
  edgePosition,
  maskAlpha,
  maskAt,
  maskCss,
  maskGeq,
  type ClipMask,
} from '@shared/motion/mask';
import { activeVersion } from '@shared/project/createProject';
import { findClip } from '@shared/timeline/timeline';
import type { Project } from '@shared/types/project';
import { buildExportPlan } from '../src/main/export/exportPlan';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

/** Evaluates an FFmpeg geq expression in JS (if, clip, gt, gte, lt and arithmetic). */
function evalGeq(expr: string, vars: { X: number; Y: number; W: number; H: number; T: number }): number {
  const js = expr.replace(/\bif\(/g, 'iff(');
  const fn = new Function('X', 'Y', 'W', 'H', 'T', 'iff', 'clip', 'gt', 'gte', 'lt', `return ${js};`) as (
    ...a: unknown[]
  ) => number;
  return fn(
    vars.X,
    vars.Y,
    vars.W,
    vars.H,
    vars.T,
    (c: number, a: number, b: number) => (c ? a : b),
    (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x)),
    (a: number, b: number) => (a > b ? 1 : 0),
    (a: number, b: number) => (a >= b ? 1 : 0),
    (a: number, b: number) => (a < b ? 1 : 0),
  );
}

describe('mask shape', () => {
  it('edge positions follow CSS gradient angles (0 up, 90 right, 180 down, 270 left)', () => {
    expect(edgePosition(180, 0.5, 0, 16 / 9)).toBeCloseTo(0);
    expect(edgePosition(180, 0.5, 1, 16 / 9)).toBeCloseTo(1);
    expect(edgePosition(90, 0, 0.5, 16 / 9)).toBeCloseTo(0);
    expect(edgePosition(270, 0, 0.5, 16 / 9)).toBeCloseTo(1);
    expect(edgePosition(0, 0.5, 0, 1)).toBeCloseTo(1);
  });

  it('keeps below a horizon, softly, and inverts', () => {
    const m = maskAt({ kind: 'edge', angle: 180, at: 0.6, feather: 0.1 }, 0);
    expect(maskAlpha(m, 0.5, 0.2, 16 / 9)).toBe(0);
    expect(maskAlpha(m, 0.5, 0.6, 16 / 9)).toBeCloseTo(0.5);
    expect(maskAlpha(m, 0.5, 0.9, 16 / 9)).toBe(1);
    expect(maskAlpha({ ...m, invert: true }, 0.5, 0.9, 16 / 9)).toBe(0);
  });

  it('keeps a box', () => {
    const m = maskAt({ kind: 'rect', left: 0.2, top: 0.2, width: 0.6, height: 0.6, feather: 0 }, 0);
    expect(maskAlpha(m, 0.5, 0.5, 1)).toBe(1);
    expect(maskAlpha(m, 0.1, 0.5, 1)).toBe(0);
    expect(maskAlpha(m, 0.5, 0.9, 1)).toBe(0);
  });

  it('animates with keys (a reveal), holding before and after', () => {
    const mask: ClipMask = {
      kind: 'edge',
      angle: 270,
      keys: [
        { t: 0, at: 1 },
        { t: 1, at: 0, ease: 'linear' },
      ],
    };
    expect(maskAt(mask, -1).at).toBe(1);
    expect(maskAt(mask, 0.5).at).toBeCloseTo(0.5);
    expect(maskAt(mask, 9).at).toBe(0);
  });

  it('writes CSS: one gradient for an edge, two intersected for a box (three to invert it)', () => {
    expect(maskCss(maskAt({ kind: 'edge', angle: 180, at: 0.6, feather: 0.1 }, 0))).toEqual({
      image: 'linear-gradient(180deg, transparent 55%, #000 65%)',
      composite: 'add',
    });
    const box = maskCss(maskAt({ kind: 'rect', feather: 0 }, 0));
    expect(box.composite).toBe('intersect, add');
    expect(maskCss(maskAt({ kind: 'rect', invert: true }, 0)).composite).toBe('exclude, intersect, add');
  });

  it('the export expression gives the same alpha as the shared formula', () => {
    const W = 480;
    const H = 270;
    const cases: ClipMask[] = [
      { kind: 'edge', angle: 180, at: 0.55, feather: 0.06 },
      { kind: 'edge', angle: 135, at: 0.4, feather: 0.2, invert: true },
      { kind: 'rect', left: 0.1, top: 0.3, width: 0.5, height: 0.4, feather: 0.05 },
      {
        kind: 'edge',
        angle: 270,
        keys: [
          { t: 0, at: 1 },
          { t: 2, at: 0, ease: 'linear' },
        ],
      },
    ];
    for (const mask of cases) {
      const expr = maskGeq(mask, 10, 4, W / H);
      for (const [u, v, t] of [
        [0.1, 0.1, 0],
        [0.5, 0.5, 1],
        [0.7, 0.62, 1.5],
        [0.95, 0.9, 3],
      ] as const) {
        const want = maskAlpha(maskAt(mask, t), u, v, W / H);
        const got = evalGeq(expr, { X: u * W, Y: v * H, W, H, T: 10 + t }) / 255;
        expect(got).toBeCloseTo(want, 2);
      }
    }
  });

  it('cleans untrusted masks', () => {
    const notes: string[] = [];
    expect(cleanMask({ kind: 'blob' })).toBeNull();
    const m = cleanMask(
      { kind: 'edge', angle: -90, at: 5, feather: 2, keys: [{ t: 1, at: 0.2 }, { t: 0 }] },
      (n) => notes.push(n),
    )!;
    expect(m).toEqual({ kind: 'edge', angle: 270, at: 1.5, feather: 0.5, keys: [{ t: 1, at: 0.2 }] });
    expect(notes.length).toBeGreaterThan(0);
  });
});

describe('masks on clips', () => {
  it('splitting keeps an animated mask on the same moments', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 0);
    const p = run(
      p0,
      add,
      new SetClipMask(add.clipId, {
        kind: 'edge',
        angle: 270,
        keys: [
          { t: 0, at: 1 },
          { t: 4, at: 0, ease: 'linear' },
        ],
      }),
      new SplitClips([add.clipId], 2),
    );
    const clips = activeVersion(p).rows.find((r) => r.name === 'Video 1')!.clips;
    expect(maskAt(clips[1]!.mask!, 0).at).toBeCloseTo(0.5);
  });

  it('are refused on sound clips', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(rowId(activeVersion(p0), 'Sound 1'), 'm-song', 0);
    expect(() => run(p0, add, new SetClipMask(add.clipId, { kind: 'edge' }))).toThrow(/no picture to mask/);
  });

  it('the export cuts the picture with the mask (and text too)', () => {
    const p0 = projectWithMedia();
    const v = activeVersion(p0);
    const pic = new AddClip(rowId(v, 'Video 1'), 'm-video', 0);
    const text = new AddText(rowId(v, 'Text'), 'Hi', 'title', 0);
    const p = run(
      p0,
      pic,
      text,
      new SetClipMask(pic.clipId, { kind: 'edge', angle: 180, at: 0.55 }),
      new SetClipMask(text.clipId, {
        kind: 'edge',
        angle: 270,
        keys: [
          { t: 0, at: 1 },
          { t: 1, at: 0 },
        ],
      }),
    );
    const { args } = buildExportPlan(p, {
      versionId: p.activeVersionId,
      aspect: '16:9',
      quality: '1080p',
      encoder: 'software',
      output: 'out.mp4',
      textImage: () => '/t.png',
    });
    const graph = args[args.indexOf('-filter_complex') + 1]!;
    expect(graph.match(/alphamerge/g)).toHaveLength(2);
    // Text already has alpha: the mask multiplies it.
    expect(graph).toContain('blend=all_mode=multiply');
    expect(graph).toContain('geq=lum=');
  });
});

describe('set_mask from the AI', () => {
  it('reads timeline times for frames and arrives as one change', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 3);
    const p = run(p0, add);
    const read = readChanges([
      {
        title: 'Wipe in',
        ops: [
          {
            op: 'set_mask',
            clip: add.clipId,
            mask: {
              kind: 'edge',
              angle: 270,
              frames: [
                { time: 3, at: 1 },
                { time: 4, at: 0, ease: 'out' },
              ],
            },
          },
        ],
      },
    ]);
    expect(read.invalid).toEqual([]);
    const out = applyChanges(p, activeVersion(p), read.changes);
    expect(findClip(out, add.clipId)!.clip.mask).toEqual({
      kind: 'edge',
      angle: 270,
      keys: [
        { t: 0, at: 1 },
        { t: 1, at: 0, ease: 'out' },
      ],
    });
  });

  it('null removes the mask; a bad kind is explained', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 0);
    const p = run(p0, add, new SetClipMask(add.clipId, { kind: 'rect' }));
    const read = readChanges([
      { title: 'Off', ops: [{ op: 'set_mask', clip: add.clipId, mask: null }] },
      { title: 'Bad', ops: [{ op: 'set_mask', clip: add.clipId, mask: { kind: 'circle' } }] },
    ]);
    expect(read.invalid[0]!.reason).toMatch(/edge" or "rect/);
    const checked = checkChanges(p, activeVersion(p), read.changes);
    expect(checked.accepted).toHaveLength(1);
    expect(findClip(applyChanges(p, activeVersion(p), read.changes), add.clipId)!.clip.mask).toBeUndefined();
  });
});

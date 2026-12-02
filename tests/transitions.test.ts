// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AddClip } from '@shared/commands/clipCommands';
import { CommandError, type Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { AddRow, SetRowFlag } from '@shared/commands/rowCommands';
import { AddTransition, RemoveTransition } from '@shared/commands/transitionCommands';
import { poseAt, poseBox, windowsOf } from '@shared/motion/motionWindows';
import { REST } from '@shared/motion/MotionSpec';
import { activeVersion } from '@shared/project/createProject';
import { frameAt } from '@shared/timeline/frameAt';
import type { Project } from '@shared/types/project';
import { buildExportPlan } from '../src/main/export/exportPlan';
import { piecewise } from '../src/main/export/motionFilters';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

/** Two 10 s clips back to back on Video 1: A is 0..10, B is 10..20. */
function twoClips(): { p: Project; row: string } {
  const p0 = projectWithMedia();
  const row = rowId(activeVersion(p0), 'Video 1');
  const p = run(p0, new AddClip(row, 'm-video', 0), new AddClip(row, 'm-video', 10));
  return { p, row };
}

describe('transition commands', () => {
  it('adds at a cut, replaces the one already there, and undoes cleanly', () => {
    const { p, row } = twoClips();
    const a = run(p, new AddTransition(row, 10, 'fade', 1));
    const b = run(a, new AddTransition(row, 10, 'zoom', 0.8));
    expect(activeVersion(b).transitions).toMatchObject([{ type: 'zoom', durationSec: 0.8, atSec: 10 }]);
    expect(activeVersion(p).transitions).toEqual([]);
  });

  it('refuses a spot with no clip edge, unknown names, text rows and locked rows', () => {
    const { p, row } = twoClips();
    expect(() => run(p, new AddTransition(row, 5, 'fade'))).toThrow(/starts or ends/);
    expect(() => run(p, new AddTransition(row, 10, 'wobble'))).toThrow(/no transition called/);
    const text = rowId(activeVersion(p), 'Text');
    expect(() => run(p, new AddTransition(text, 0, 'fade'))).toThrow(CommandError);
    const locked = run(p, new SetRowFlag(row, 'locked', true));
    expect(() => run(locked, new AddTransition(row, 10, 'fade'))).toThrow(/locked/);
  });

  it('keeps the length in a sensible range and removes by spot', () => {
    const { p, row } = twoClips();
    const a = run(p, new AddTransition(row, 10, 'fade', 99));
    expect(activeVersion(a).transitions[0]!.durationSec).toBe(6);
    expect(activeVersion(run(a, new RemoveTransition(row, 10))).transitions).toEqual([]);
    expect(() => run(p, new RemoveTransition(row, 10))).toThrow(/no transition/);
  });
});

describe('where motion plays', () => {
  it('splits the length between the clip that leaves and the clip that arrives', () => {
    const { p, row } = twoClips();
    const v = activeVersion(run(p, new AddTransition(row, 10, 'slide-left', 1)));
    const r = v.rows.find((x) => x.id === row)!;
    const [a, b] = r.clips;
    expect(windowsOf(v, r, a!).map((w) => [w.phase, w.startSec, w.endSec])).toEqual([['out', 9.5, 10]]);
    expect(windowsOf(v, r, b!).map((w) => [w.phase, w.startSec, w.endSec])).toEqual([['in', 10, 10.5]]);
  });

  it('gives a lone edge the whole length', () => {
    const { p, row } = twoClips();
    const v = activeVersion(run(p, new AddTransition(row, 0, 'fade', 1)));
    const r = v.rows.find((x) => x.id === row)!;
    expect(windowsOf(v, r, r.clips[0]!).map((w) => [w.phase, w.startSec, w.endSec])).toEqual([['in', 0, 1]]);
  });

  it('poses: rest outside windows, moved inside, back to rest at the end of an arrival', () => {
    const { p, row } = twoClips();
    const v = activeVersion(run(p, new AddTransition(row, 10, 'slide-left', 1)));
    const r = v.rows.find((x) => x.id === row)!;
    const b = windowsOf(v, r, r.clips[1]!);
    expect(poseAt(b, 10).x).toBeCloseTo(1); // starts off to the right
    expect(poseAt(b, 10.25).x).toBeGreaterThan(0);
    expect(poseAt(b, 10.25).x).toBeLessThan(1);
    expect(poseAt(b, 10.5)).toEqual(REST);
    expect(poseAt(b, 15)).toEqual(REST);
  });

  it('frameAt hands the preview the pose, and poseBox moves and scales the picture', () => {
    const { p, row } = twoClips();
    const q = run(p, new AddTransition(row, 10, 'zoom', 1));
    const layer = frameAt(activeVersion(q), q.media, 10.01).pictures[0]!;
    expect(layer.pose.scale).toBeLessThan(1);
    expect(layer.pose.opacity).toBeLessThan(1);
    expect(frameAt(activeVersion(q), q.media, 14).pictures[0]!.pose).toEqual(REST);
    expect(poseBox({ left: 0, top: 0, width: 1, height: 1 }, { ...REST, x: 0.5, scale: 0.5 })).toEqual({
      left: 0.75,
      top: 0.25,
      width: 0.5,
      height: 0.5,
    });
  });

  it('ignores a transition whose type the project no longer knows', () => {
    const { p, row } = twoClips();
    const v = activeVersion(run(p, new AddTransition(row, 10, 'fade')));
    const r = v.rows.find((x) => x.id === row)!;
    expect(windowsOf(v, r, r.clips[0]!, () => undefined)).toEqual([]);
  });
});

describe('export of transitions', () => {
  const plan = (p: Project) =>
    buildExportPlan(p, {
      versionId: p.activeVersionId,
      aspect: '16:9',
      quality: '1080p',
      encoder: 'software',
      output: 'o.mp4',
    });
  const graph = (args: string[]): string => args[args.indexOf('-filter_complex') + 1]!;

  it('draws a plain overlay when there is no transition', () => {
    const { p } = twoClips();
    expect(graph(plan(p).args)).not.toMatch(/split|blend|eval=frame/);
  });

  it('fade uses blend for opacity, slide only moves the picture', () => {
    const { p, row } = twoClips();
    const fade = graph(plan(run(p, new AddTransition(row, 10, 'fade', 1))).args);
    expect(fade).toMatch(/blend=all_expr='A\+\(B-A\)\*\(/);
    const slide = graph(plan(run(p, new AddTransition(row, 10, 'slide-left', 1))).args);
    expect(slide).toMatch(/overlay=x='[^']*\(if\(lt\(t,/);
    expect(slide).not.toMatch(/blend/);
  });

  it('zoom animates the size per frame, only inside the window', () => {
    const { p, row } = twoClips();
    const g = graph(plan(run(p, new AddTransition(row, 10, 'zoom', 1))).args);
    expect(g).toMatch(/scale=w='max\(2,trunc\(/);
    expect(g).toMatch(/eval=frame/);
    expect(g).toMatch(/trim=start=10:end=10\.5/);
  });
});

describe('piecewise', () => {
  it('is a plain number when nothing changes, and straight lines between samples otherwise', () => {
    expect(
      piecewise(
        [
          [0, 1],
          [1, 1],
        ],
        't',
      ),
    ).toBe('1');
    expect(
      piecewise(
        [
          [0, 0],
          [1, 2],
        ],
        't',
      ),
    ).toBe('if(lt(t,1),0+(2)*(t-0)/1,2)');
  });
});

describe('AddRow stays untouched by transitions', () => {
  it('a new row has none', () => {
    const p = run(projectWithMedia(), new AddRow('video', 'Camera'));
    expect(activeVersion(p).transitions).toEqual([]);
  });
});

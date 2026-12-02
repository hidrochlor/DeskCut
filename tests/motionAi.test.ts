// @vitest-environment node
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { AddClip } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { applyChanges, checkChanges, readChanges } from '@shared/ai/edits';
import type { AiSnapshot } from '@shared/ipc';
import { TOOLS } from '@shared/mcp/tools';
import { describeCapabilities, describeTimeline } from '@shared/mcp/describe';
import { poseAt, windowsOf } from '@shared/motion/motionWindows';
import { activeVersion } from '@shared/project/createProject';
import { loadProject } from '@shared/project/projectFile';
import type { Project } from '@shared/types/project';
import { AiTools } from '../src/main/bridge/AiTools';
import { buildExportPlan } from '../src/main/export/exportPlan';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

const MORPH = {
  name: 'Morph in right, fly out top-left',
  out: { dur: 0.4, ease: 'in', from: {}, to: { x: -0.6, y: -0.6, scale: 0.3, opacity: 0 } },
  in: { dur: 0.5, ease: 'outBack', from: { x: 0.6, scale: 0.4, opacity: 0 }, to: {} },
};

function twoClips(): { p: Project; row: string } {
  const p0 = projectWithMedia();
  const row = rowId(activeVersion(p0), 'Video 1');
  return { p: run(p0, new AddClip(row, 'm-video', 0), new AddClip(row, 'm-video', 10)), row };
}

const change = (ops: unknown[]) => [{ title: 'Morph', ops }];

describe('the AI builds a transition', () => {
  it('reads add_transition with a motion, cleans it and reports what it changed', () => {
    const read = readChanges(
      change([
        { op: 'add_transition', row: 'Video 1', at: 10, motion: { ...MORPH, in: { ...MORPH.in, dur: 99 } } },
      ]),
    );
    expect(read.invalid).toEqual([]);
    const op = read.changes[0]!.ops[0]!;
    expect(op).toMatchObject({
      op: 'add_transition',
      at: 10,
      motion: { id: 'morph-in-right-fly-out-top-left' },
    });
    expect(read.notes.some((n) => /limited to 3s/.test(n.reason))).toBe(true);
  });

  it('refuses a motion with nothing usable and a transition with neither type nor motion', () => {
    const bad = readChanges(
      change([{ op: 'add_transition', row: 'Video 1', at: 10, motion: { name: 'x' } }]),
    );
    expect(bad.changes).toEqual([]);
    expect(bad.invalid[0]!.reason).toMatch(/can't be used/);
    expect(readChanges(change([{ op: 'add_transition', row: 'Video 1', at: 10 }])).invalid).toHaveLength(1);
  });

  it('puts the motion on the timeline and the preview and export both use it', () => {
    const { p } = twoClips();
    const version = activeVersion(p);
    const read = readChanges(
      change([{ op: 'add_transition', row: 'Video 1', at: 10, motion: MORPH, duration: 1 }]),
    );
    expect(checkChanges(p, version, read.changes).rejected).toEqual([]);
    const next = applyChanges(p, version, read.changes);
    expect(next.transitions).toHaveLength(1);
    expect(next.transitions[0]!.motion?.name).toBe(MORPH.name);

    const row = next.rows.find((r) => r.name === 'Video 1')!;
    const second = windowsOf(next, row, row.clips[1]!);
    expect(poseAt(second, 10).x).toBeCloseTo(0.6);
    expect(poseAt(second, 10).opacity).toBeCloseTo(0);

    const withIt: Project = { ...p, versions: p.versions.map((v) => (v.id === version.id ? next : v)) };
    const graph = (args: string[]): string => args[args.indexOf('-filter_complex') + 1]!;
    const plan = buildExportPlan(withIt, {
      versionId: withIt.activeVersionId,
      aspect: '16:9',
      quality: '1080p',
      encoder: 'software',
      output: 'o.mp4',
    });
    expect(graph(plan.args)).toMatch(/blend=all_expr/);
    expect(graph(plan.args)).toMatch(/eval=frame/);
  });

  it('rejects a spot that is not a cut, with a reason the AI can read', () => {
    const { p } = twoClips();
    const read = readChanges(change([{ op: 'add_transition', row: 'Video 1', at: 5, motion: MORPH }]));
    expect(checkChanges(p, activeVersion(p), read.changes).rejected[0]!.reason).toMatch(/starts or ends/);
  });

  it('is described to the AI: capabilities, the timeline and the tool list', () => {
    const caps = describeCapabilities() as { transitions: { builtIn: string[]; motionFormat: unknown } };
    expect(caps.transitions.builtIn).toContain('slide-left');
    expect(caps.transitions.motionFormat).toBeTruthy();
    expect(TOOLS.map((t) => t.name)).toContain('check_motion');
    const { p, row } = twoClips();
    const read = readChanges(change([{ op: 'add_transition', row, at: 10, type: 'fade' }]));
    const next = applyChanges(p, activeVersion(p), read.changes);
    expect(describeTimeline(p, next)['transitions']).toEqual([
      { row: 'Video 1', at: 10, type: 'fade', duration: 0.6 },
    ]);
  });
});

describe('check_motion', () => {
  const tools = new AiTools({
    ffmpeg: 'ffmpeg',
    tempDir: tmpdir(),
    snapshot: () => ({ project: null, folder: null, missing: [] }) as AiSnapshot,
    log: () => undefined,
    propose: () => undefined,
  });
  const out = async (motion: unknown) => {
    const r = await tools.call('check_motion', { motion });
    return {
      error: r.isError === true,
      body: JSON.parse((r.content[0] as { text: string }).text) as Record<string, unknown>,
    };
  };

  it('shows where the picture is along each phase, and what it changed', async () => {
    const { error, body } = await out({ ...MORPH, in: { ...MORPH.in, from: { x: 0.6, blur: 0.5 } } });
    expect(error).toBe(false);
    const keyframes = body['keyframes'] as Record<string, Array<{ progress: number; x: number }>>;
    expect(keyframes['in']).toHaveLength(5);
    expect(keyframes['in']![0]!.x).toBeCloseTo(0.6);
    expect(keyframes['in']![4]!.x).toBeCloseTo(0);
    expect(JSON.stringify(body['notes'])).toMatch(/blur is not available yet/);
  });

  it('says why an unusable motion is unusable', async () => {
    const { error, body } = await out({ name: 'nothing' });
    expect(error).toBe(true);
    expect(JSON.stringify(body['problems'])).toMatch(/needs an .*and\/or an/);
  });
});

describe('saved projects', () => {
  it('keep a valid AI motion and drop a broken one when loaded', () => {
    const { p, row } = twoClips();
    const read = readChanges(change([{ op: 'add_transition', row, at: 10, motion: MORPH }]));
    const next = applyChanges(p, activeVersion(p), read.changes);
    const saved = JSON.parse(JSON.stringify({ ...p, versions: [next] })) as Project;
    expect(loadProject(saved).versions[0]!.transitions[0]!.motion?.name).toBe(MORPH.name);
    saved.versions[0]!.transitions[0]!.motion = {
      id: 'x',
      name: 'x',
      in: { dur: 1, ease: 'out', from: {}, to: {} },
    };
    expect(loadProject(saved).versions[0]!.transitions[0]!.motion).toBeUndefined();
  });
});

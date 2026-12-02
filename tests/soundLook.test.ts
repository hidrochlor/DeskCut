// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { applyChanges, checkChanges, readChanges } from '@shared/ai/edits';
import { SUPPORTED_OPS } from '@shared/ai/ops';
import { AddClip, cleanLook, SetClipCrop, SetClipLook, SetClipSound } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { CommandError } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { colorRecipe, ffmpegColor, svgMatrix } from '@shared/look/look';
import { TOOLS } from '@shared/mcp/tools';
import { activeVersion } from '@shared/project/createProject';
import { clipEnvelope, duckEnvelope, DUCK, fadeGain, gainAt, type Peaks } from '@shared/sound/sound';
import type { Clip, Project, Version } from '@shared/types/project';
import { buildExportPlan } from '../src/main/export/exportPlan';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

/** Game clip 0–10 s on Video 1 (it has sound), song 0–30 s on Sound 1. */
function setup(): Project {
  const p0 = projectWithMedia();
  const v = activeVersion(p0);
  return run(
    p0,
    new AddClip(rowId(v, 'Video 1'), 'm-video', 0),
    new AddClip(rowId(v, 'Sound 1'), 'm-song', 0),
  );
}
const clipOn = (v: Version, row: string): Clip => v.rows.find((r) => r.name === row)!.clips[0]!;

describe('fades', () => {
  const clip = { id: 'c', startSec: 2, inSec: 0, outSec: 10, fadeInSec: 2, fadeOutSec: 4 } as Clip;

  it('ramps up at the start and down at the end, 1 in between', () => {
    expect(fadeGain(clip, 2)).toBe(0);
    expect(fadeGain(clip, 3)).toBeCloseTo(0.5);
    expect(fadeGain(clip, 6)).toBe(1);
    expect(fadeGain(clip, 10)).toBeCloseTo(0.5);
    expect(fadeGain(clip, 12)).toBe(0);
  });

  it('never lets the fades overlap on a short clip', () => {
    const short = { ...clip, outSec: 2 }; // 2 s long: each fade is cut to 1 s
    expect(fadeGain(short, 3)).toBeCloseTo(1);
    expect(fadeGain(short, 2.5)).toBeCloseTo(0.5);
  });
});

describe('lowering music while someone talks (ducking)', () => {
  /** The game clip "talks" from 3 s to 6 s; the song is steady. */
  const peaks = (id: string): Peaks => {
    const pps = 10;
    const data = new Uint8Array(30 * pps);
    if (id === 'm-video') for (let i = 30; i < 60; i++) data[i] = 200;
    else data.fill(120);
    return { peaksPerSecond: pps, data };
  };

  it('does nothing when no clip asks for it', () => {
    const p = setup();
    expect(duckEnvelope(activeVersion(p), p.media, (m) => peaks(m.id))).toEqual([]);
  });

  it('drops the song to the duck level while the game talks, then brings it back', () => {
    let p = setup();
    const song = clipOn(activeVersion(p), 'Sound 1');
    p = run(p, new SetClipSound(song.id, { duck: true }));
    const keys = duckEnvelope(activeVersion(p), p.media, (m) => peaks(m.id));
    expect(gainAt(keys, 1)).toBe(1);
    expect(gainAt(keys, 4.5)).toBeCloseTo(DUCK.gain);
    expect(gainAt(keys, 9)).toBe(1);
    // Kept small: only the corners.
    expect(keys.length).toBeLessThan(10);
  });

  it('cuts the curve to a clip, in seconds from its start', () => {
    const keys = [
      { t: 0, gain: 1 },
      { t: 4, gain: 0.3 },
      { t: 8, gain: 1 },
    ];
    const clip = { id: 'c', startSec: 2, inSec: 0, outSec: 4 } as Clip;
    expect(clipEnvelope(keys, clip)).toEqual([
      { t: 0, gain: 0.65 },
      { t: 2, gain: 0.3 },
      { t: 4, gain: 0.65 },
    ]);
  });
});

describe('clip sound and look commands', () => {
  it('sets and clears fades, ducking and noise clean-up', () => {
    const p = setup();
    const id = clipOn(activeVersion(p), 'Sound 1').id;
    let v = new SetClipSound(id, { fadeInSec: 1.234, fadeOutSec: 99, duck: true, denoise: true }).apply(
      activeVersion(p),
    );
    expect(clipOn(v, 'Sound 1')).toMatchObject({
      fadeInSec: 1.23,
      fadeOutSec: 10,
      duck: true,
      denoise: true,
    });
    v = new SetClipSound(id, { fadeInSec: 0, duck: false }).apply(v);
    expect(clipOn(v, 'Sound 1').fadeInSec).toBeUndefined();
    expect(clipOn(v, 'Sound 1').duck).toBeUndefined();
    expect(clipOn(v, 'Sound 1').denoise).toBe(true);
  });

  it('keeps only changed look values, clamped', () => {
    expect(cleanLook({ radius: 0, opacity: 1, brightness: 1 })).toBeUndefined();
    expect(cleanLook({ radius: 2, opacity: -1, warmth: 0.25 })).toEqual({
      radius: 0.5,
      opacity: 0,
      warmth: 0.25,
    });
    const p = setup();
    const id = clipOn(activeVersion(p), 'Video 1').id;
    let v = new SetClipLook(id, { radius: 0.1, saturation: 1.4 }).apply(activeVersion(p));
    v = new SetClipLook(id, { saturation: 1 }).apply(v);
    expect(clipOn(v, 'Video 1').look).toEqual({ radius: 0.1 });
    expect(() => new SetClipLook(clipOn(v, 'Sound 1').id, { radius: 0.1 }).apply(v)).toThrow(CommandError);
  });

  it('crops edges, always leaving at least 10% of the picture', () => {
    const p = setup();
    const id = clipOn(activeVersion(p), 'Video 1').id;
    let v = new SetClipCrop(id, { left: 0.6, right: 0.45, top: 0.1 }).apply(activeVersion(p));
    expect(clipOn(v, 'Video 1').transform?.crop).toEqual({ left: 0.45, right: 0.45, top: 0.1, bottom: 0 });
    v = new SetClipCrop(id, null).apply(v);
    expect(clipOn(v, 'Video 1').transform?.crop).toBeUndefined();
  });
});

describe('colour fix', () => {
  it('is nothing for an unchanged look', () => {
    expect(colorRecipe(undefined)).toBeNull();
    expect(colorRecipe({ radius: 0.2 })).toBeNull();
  });

  it('gives the same numbers to the preview and the export', () => {
    const r = colorRecipe({ brightness: 1.2, saturation: 0, contrast: 1.3 })!;
    // No colour: every channel reads the same grey, brightened by 20%.
    expect(r.matrix.slice(0, 3)).toEqual(r.matrix.slice(3, 6));
    expect(r.matrix[0]! + r.matrix[1]! + r.matrix[2]!).toBeCloseTo(1.2);
    expect(svgMatrix(r).split(' ')).toHaveLength(20);
    expect(ffmpegColor(r)).toContain(`colorchannelmixer=rr=${r.matrix[0]}`);
    expect(ffmpegColor(r)).toContain("lutrgb=r='clip((val-127.5)*1.3+127.5,0,255)'");
  });
});

describe('export with sound and look', () => {
  const plan = (p: Project, duck: { t: number; gain: number }[] = []) =>
    buildExportPlan(p, {
      versionId: p.activeVersionId,
      aspect: '16:9',
      quality: '1080p',
      encoder: 'software',
      output: 'out.mp4',
      duck,
    });
  const graph = (args: string[]): string => args[args.indexOf('-filter_complex') + 1]!;

  it('adds fades, ducking and noise clean-up to the sound', () => {
    let p = setup();
    const song = clipOn(activeVersion(p), 'Sound 1').id;
    p = run(p, new SetClipSound(song, { fadeInSec: 1, fadeOutSec: 2, duck: true, denoise: true }));
    const g = graph(
      plan(p, [
        { t: 0, gain: 1 },
        { t: 4, gain: 0.3 },
      ]).args,
    );
    expect(g).toContain('afftdn');
    expect(g).toContain('afade=t=in');
    expect(g).toContain('afade=t=out');
    expect(g).toMatch(/volume='[^']*0\.3[^']*':eval=frame/);
  });

  it('crops, rounds and colour-fixes the picture', () => {
    let p = setup();
    const id = clipOn(activeVersion(p), 'Video 1').id;
    p = run(
      p,
      new SetClipLook(id, { radius: 0.1, brightness: 1.1 }),
      new SetClipCrop(id, { left: 0.1, right: 0.1 }),
    );
    const g = graph(plan(p).args);
    expect(g).toContain('crop=');
    expect(g).toContain('colorchannelmixer');
    expect(g).toContain('geq=');
    expect(g).toContain('yuva420p');
  });
});

describe('AI sound and look edits', () => {
  it('lists every edit DeskCut reads in the tool schema', () => {
    const propose = TOOLS.find((t) => t.name === 'propose_edits')!;
    const json = JSON.stringify(propose.inputSchema);
    for (const op of SUPPORTED_OPS) expect(json).toContain(`"${op}"`);
  });

  it('reads and applies set_sound and set_look', () => {
    const p = setup();
    const v = activeVersion(p);
    const song = clipOn(v, 'Sound 1').id;
    const game = clipOn(v, 'Video 1').id;
    const { changes, invalid } = readChanges([
      {
        title: 'Polish',
        ops: [
          { op: 'set_sound', clip: song, volume: 0.8, fadeOut: 2, duck: true },
          { op: 'set_look', clip: game, look: { radius: 0.05, warmth: 0.3 }, crop: { top: 0.1 } },
        ],
      },
    ]);
    expect(invalid).toEqual([]);
    const out = applyChanges(p, v, changes);
    expect(clipOn(out, 'Sound 1')).toMatchObject({ volume: 0.8, fadeOutSec: 2, duck: true });
    expect(clipOn(out, 'Video 1').look).toEqual({ radius: 0.05, warmth: 0.3 });
    expect(clipOn(out, 'Video 1').transform?.crop).toMatchObject({ top: 0.1 });
  });

  it('explains bad input instead of guessing', () => {
    const { invalid } = readChanges([
      { title: 'A', ops: [{ op: 'set_sound', clip: 'x' }] },
      { title: 'B', ops: [{ op: 'set_look', clip: 'x', look: { blur: 3 } }] },
    ]);
    expect(invalid.map((i) => i.reason)).toEqual([
      expect.stringMatching(/needs volume/),
      expect.stringMatching(/no "blur"/),
    ]);
  });

  it('refuses a look on a sound clip', () => {
    const p = setup();
    const v = activeVersion(p);
    const { changes } = readChanges([
      { title: 'A', ops: [{ op: 'set_look', clip: clipOn(v, 'Sound 1').id, look: { radius: 0.1 } }] },
    ]);
    const checked = checkChanges(p, v, changes);
    expect(checked.accepted).toEqual([]);
    expect(checked.rejected[0]!.reason).toMatch(/Only pictures/);
  });
});

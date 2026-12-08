// @vitest-environment node
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyChanges, readChanges, removedRanges } from '@shared/ai/edits';
import { AddClip, AddText, RippleDelete } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { AddRow, SetAspect } from '@shared/commands/rowCommands';
import type { AiSnapshot } from '@shared/ipc';
import { activeVersion, createProject } from '@shared/project/createProject';
import { focusAt, placement, simplifyFocus } from '@shared/timeline/geometry';
import type { MediaItem, Project, Version } from '@shared/types/project';
import type { Proposal } from '@shared/types/proposals';
import { ACTION_HEIGHT, ACTION_WIDTH, ActionTracker, keysFromTrack } from '@shared/versions/action';
import {
  SetFocus,
  SetVerticalLayout,
  anchorMoments,
  keepRanges,
  makeVersion,
  rangesFor,
  rebuildFrom,
} from '@shared/versions/versions';
import { AiTools } from '../src/main/bridge/AiTools';
import { buildExportPlan, focusExpression } from '../src/main/export/exportPlan';
import { ExportService } from '../src/main/export/ExportService';
import { FfmpegLocator } from '../src/main/ffmpeg/FfmpegLocator';
import { runProcess } from '../src/main/ffmpeg/runProcess';
import { probeFile } from '../src/main/media/probe';
import { MEDIA, projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

const VIDEO = MEDIA[0]!; // 1920×1080, 10 s, with sound

/** Full cut: gameplay on Video 1 (0–10 s), a camera on Video 2, a title. */
function fullCut(): Project {
  const p0 = projectWithMedia();
  const v = activeVersion(p0);
  const cam = new AddRow('video', 'Camera');
  return run(
    p0,
    new AddClip(rowId(v, 'Video 1'), 'm-video', 0),
    cam,
    new AddClip(cam.row.id, 'm-cam', 0),
    new AddText(rowId(v, 'Text'), 'Ep. 12', 'title', 0),
  );
}

const rowNamed = (v: Version, name: string) => v.rows.find((r) => r.name === name)!;

describe('strips in a vertical frame', () => {
  const band = { top: 0.36, height: 0.64 };

  it('cover the strip, keep the focus point in the middle, never leave a gap', () => {
    const mid = placement(VIDEO, '9:16', { x: 0.5, y: 0.5, scale: 1, band });
    // 16:9 picture filling a 1080×1229 strip: 2185 px wide = 2.02 frame widths.
    expect(mid.box.width).toBeCloseTo(2.0227, 3);
    expect(mid.box.height).toBeCloseTo(0.64, 5);
    expect(mid.box.left).toBeCloseTo(-0.5114, 3);
    expect(mid.box.top).toBeCloseTo(0.36, 5);
    expect(mid.clip).toEqual({ left: 0, top: 0.36, width: 1, height: 0.64 });
    expect(placement(VIDEO, '9:16', { x: 0, y: 0.5, scale: 1, band }).box.left).toBe(0);
    expect(placement(VIDEO, '9:16', { x: 1, y: 0.5, scale: 1, band }).box.left).toBeCloseTo(-1.0227, 3);
    // Pictures without a strip are placed as before.
    expect(placement(VIDEO, '16:9', { x: 0.5, y: 0.5, scale: 1 }).clip).toBeNull();
  });

  it('look where the focus path says, eased between points', () => {
    const t = {
      x: 0.5,
      y: 0.5,
      scale: 1,
      band,
      focus: [
        { s: 2, x: 0.2 },
        { s: 4, x: 0.8 },
      ],
    };
    expect(focusAt(t, 0)).toBe(0.2);
    expect(focusAt(t, 3)).toBeCloseTo(0.5);
    expect(focusAt(t, 9)).toBe(0.8);
    expect(simplifyFocus(Array.from({ length: 11 }, (_, i) => ({ s: i, x: i / 10 })))).toEqual([
      { s: 0, x: 0 },
      { s: 10, x: 1 },
    ]);
  });
});

describe('making a Short from the Full cut', () => {
  it('copies the edit with new ids, in 9:16, camera on top, the main picture below', () => {
    const p = fullCut();
    const full = activeVersion(p);
    const short = makeVersion(full, { name: 'Short', now: '2026-12-02T00:00:00Z' });
    expect(short.aspect).toBe('9:16');
    expect(short.id).not.toBe(full.id);
    expect(short.vertical).toEqual({ layout: 'camera-top', follow: false, showZones: true });
    expect(short.source).toEqual({ versionId: full.id, moments: [], at: '2026-12-02T00:00:00Z' });
    const ids = new Set(full.rows.flatMap((r) => [r.id, ...r.clips.map((c) => c.id)]));
    expect(short.rows.flatMap((r) => [r.id, ...r.clips.map((c) => c.id)]).some((id) => ids.has(id))).toBe(
      false,
    );
    expect(rowNamed(short, 'Camera').clips[0]!.transform?.band).toEqual({ top: 0, height: 0.36 });
    expect(rowNamed(short, 'Video 1').clips[0]!.transform?.band).toEqual({ top: 0.36, height: 0.64 });
    expect(rowNamed(short, 'Text').clips[0]!.text).toBe('Ep. 12');
    expect(rowNamed(short, 'Video 1').from).toBe(rowNamed(full, 'Video 1').id);
  });

  it('keeps only the chosen moments, one after another, and remembers them by file time', () => {
    const p = fullCut();
    const full = activeVersion(p);
    const short = makeVersion(full, {
      name: 'Short',
      ranges: [
        { from: 6, to: 8 },
        { from: 1, to: 3 },
      ],
    });
    const main = rowNamed(short, 'Video 1').clips;
    expect(main.map((c) => [c.startSec, c.inSec, c.outSec])).toEqual([
      [0, 1, 3],
      [2, 6, 8],
    ]);
    expect(short.source!.moments).toEqual([
      { mediaId: 'm-video', inSec: 1, outSec: 3 },
      { mediaId: 'm-video', inSec: 6, outSec: 8 },
    ]);
    expect(anchorMoments(full, [{ from: 1, to: 3 }])).toEqual([{ mediaId: 'm-video', inSec: 1, outSec: 3 }]);
    expect(() => keepRanges(full, [])).toThrow(/at least one/);
  });

  it('without a camera, the main picture fills the frame; layouts switch the camera', () => {
    const p0 = projectWithMedia();
    const p = run(p0, new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 0));
    const short = makeVersion(activeVersion(p), { name: 'Short' });
    expect(short.vertical!.layout).toBe('no-camera');
    expect(rowNamed(short, 'Video 1').clips[0]!.transform?.band).toEqual({ top: 0, height: 1 });

    const withCam = makeVersion(activeVersion(fullCut()), { name: 'Short' });
    const hidden = new SetVerticalLayout('no-camera').apply(withCam);
    expect(rowNamed(hidden, 'Camera').hidden).toBe(true);
    const split = new SetVerticalLayout('split').apply(hidden);
    expect(rowNamed(split, 'Camera').hidden).toBe(false);
    expect(rowNamed(split, 'Video 1').clips[0]!.transform?.band).toEqual({ top: 0.5, height: 0.5 });
    expect(() => new SetVerticalLayout('split').apply(activeVersion(fullCut()))).toThrow(/vertical/);
  });

  it('moving the crop by hand stops following; leaving 9:16 puts pictures back', () => {
    const short = makeVersion(activeVersion(fullCut()), { name: 'Short' });
    const clip = rowNamed(short, 'Video 1').clips[0]!;
    const following = new SetFocus(clip.id, {
      keys: [
        { s: 0, x: 0.2 },
        { s: 5, x: 0.8 },
      ],
    }).apply(short);
    expect(rowNamed(following, 'Video 1').clips[0]!.transform?.focus).toHaveLength(2);
    const manual = new SetFocus(clip.id, { x: 0.3, keys: null }).apply(following);
    expect(rowNamed(manual, 'Video 1').clips[0]!.transform).toMatchObject({ x: 0.3 });
    expect(rowNamed(manual, 'Video 1').clips[0]!.transform?.focus).toBeUndefined();
    const flat = new SetAspect('16:9').apply(manual);
    expect(rowNamed(flat, 'Video 1').clips[0]!.transform).toEqual({ x: 0.5, y: 0.5, scale: 1 });
    const plain = activeVersion(fullCut());
    expect(() => new SetFocus(rowNamed(plain, 'Video 1').clips[0]!.id, { x: 0 }).apply(plain)).toThrow(
      /vertical/,
    );
  });

  it('brings in newer changes: same moments by file time, own rows and crops kept', () => {
    let p = fullCut();
    const full = activeVersion(p);
    let short = makeVersion(full, { name: 'Short', ranges: [{ from: 6, to: 8 }] });
    const main = rowNamed(short, 'Video 1').clips[0]!;
    short = new SetFocus(main.id, { x: 0.25 }).apply(short);
    const own = new AddRow('text', 'Hook');
    short = own.apply(short);
    short = new AddText(own.row.id, 'Wait for it', 'callout', 0).apply(short);
    // The Full cut loses 0–2 s: the moment now sits at 4–6.
    p = run(p, new RippleDelete(0, 2));
    const now = activeVersion(p);
    expect(rangesFor(now, short.source!.moments)).toEqual([{ from: 4, to: 6 }]);
    const fresh = rebuildFrom(short, now, '2026-12-03T00:00:00Z');
    expect(fresh.id).toBe(short.id);
    expect(rowNamed(fresh, 'Video 1').clips.map((c) => [c.startSec, c.inSec, c.outSec])).toEqual([[0, 6, 8]]);
    expect(rowNamed(fresh, 'Video 1').clips[0]!.transform?.x).toBe(0.25);
    expect(rowNamed(fresh, 'Hook').clips[0]!.text).toBe('Wait for it');
    expect(fresh.source!.at).toBe('2026-12-03T00:00:00Z');
    // A transition added only in the Short survives bringing in changes.
    const withFade: Version = {
      ...short,
      transitions: [
        { id: 'tr1', rowId: rowNamed(short, 'Video 1').id, atSec: 0, type: 'fade', durationSec: 0.5 },
      ],
    };
    const again = rebuildFrom(withFade, now);
    expect(again.transitions).toEqual([
      { id: 'tr1', rowId: rowNamed(again, 'Video 1').id, atSec: 0, type: 'fade', durationSec: 0.5 },
    ]);
    expect(() => rebuildFrom(full, now)).toThrow(/not made from/);
  });
});

describe('following the action', () => {
  /** A bright block moving left to right over a dark picture, then nothing moving. */
  function frames(): Uint8Array[] {
    const out: Uint8Array[] = [];
    for (let i = 0; i < 12; i++) {
      const f = new Uint8Array(ACTION_WIDTH * ACTION_HEIGHT);
      const x0 = Math.min(ACTION_WIDTH - 8, i * 5);
      for (let y = 10; y < 26; y++) for (let x = x0; x < x0 + 8; x++) f[y * ACTION_WIDTH + x] = 255;
      out.push(f);
    }
    for (let i = 0; i < 6; i++) out.push(out.at(-1)!);
    return out;
  }

  it('glides towards where things change, and holds still when nothing does', () => {
    const tracker = new ActionTracker();
    for (const f of frames()) tracker.push(f);
    const track = tracker.finish();
    expect(track.rate).toBe(2);
    expect(track.x[0]).toBe(0.5);
    // Moves right, never faster than the speed limit, then holds.
    for (let i = 1; i < 12; i++) expect(track.x[i]! - track.x[i - 1]!).toBeLessThanOrEqual(0.09 + 1e-9);
    expect(track.x[11]!).toBeGreaterThan(track.x[3]!);
    expect(track.x.at(-1)).toBe(track.x[12]);
    expect(keysFromTrack(track, 1, 4).every((k) => k.s >= 1 && k.s <= 4)).toBe(true);
  });
});

describe('the AI and versions', () => {
  it('proposes a Short as moments; applying makes the new version, the original stays', async () => {
    const p = { ...fullCut(), board: { steps: [{ title: 'Plan', state: 'next' as const }] } };
    const proposals: Proposal[] = [];
    const snapshot: AiSnapshot = { project: p, folder: null, missing: [] };
    const tools = new AiTools({
      ffmpeg: 'ffmpeg',
      tempDir: tmpdir(),
      snapshot: () => snapshot,
      log: () => undefined,
      propose: (x) => proposals.push(x),
    });
    const result = await tools.call('propose_short', {
      summary: '20 s Short',
      moments: [
        { from: 1, to: 4, title: 'Opening' },
        { from: 6, to: 9, title: 'Clutch' },
        { from: 9, to: 30, title: 'Too long' },
      ],
    });
    const out = JSON.parse((result.content[0] as { text: string }).text) as Record<string, unknown>;
    expect(out['rejected']).toEqual([{ title: 'Too long', reason: expect.stringMatching(/Outside/) }]);
    const prop = proposals[0]!;
    expect(prop.newVersion).toEqual({ name: 'Short', aspect: '9:16' });
    expect(prop.changes.map((c) => c.title)).toEqual(['Opening', 'Clutch']);
    expect(removedRanges(prop.changes, 10)).toEqual([
      { from: 0, to: 1 },
      { from: 4, to: 6 },
      { from: 9, to: 10 },
    ]);
  });

  it('aims the crop in a vertical version with timeline times', () => {
    const p0 = fullCut();
    const short = makeVersion(activeVersion(p0), { name: 'Short', ranges: [{ from: 4, to: 8 }] });
    const p: Project = { ...p0, versions: [...p0.versions, short], activeVersionId: short.id };
    const clip = rowNamed(short, 'Video 1').clips[0]!; // file 4–8 s at 0–4 s
    const read = readChanges([
      {
        title: 'Follow',
        ops: [
          {
            op: 'set_focus',
            clip: clip.id,
            keys: [
              { at: 0, x: 0.3 },
              { at: 4, x: 0.7 },
            ],
          },
        ],
      },
      { title: 'Split', ops: [{ op: 'set_layout', layout: 'split' }] },
    ]);
    const out = applyChanges(p, short, read.changes);
    expect(rowNamed(out, 'Video 1').clips[0]!.transform?.focus).toEqual([
      { s: 4, x: 0.3 },
      { s: 8, x: 0.7 },
    ]);
    expect(rowNamed(out, 'Video 1').clips[0]!.transform?.band).toEqual({ top: 0.5, height: 0.5 });
  });
});

describe('exporting a vertical version', () => {
  it('crops each strip, with a moving window when the crop follows', () => {
    const p0 = fullCut();
    let short = makeVersion(activeVersion(p0), { name: 'Short' });
    const main = rowNamed(short, 'Video 1').clips[0]!;
    short = new SetFocus(main.id, {
      keys: [
        { s: 0, x: 0 },
        { s: 10, x: 1 },
      ],
    }).apply(short);
    const p: Project = { ...p0, versions: [...p0.versions, short] };
    const plan = buildExportPlan(p, {
      versionId: short.id,
      aspect: '9:16',
      quality: '1080p',
      encoder: 'software',
      output: 'out.mp4',
      textImage: () => '/cache/t.png',
    });
    const graph = plan.args[plan.args.indexOf('-filter_complex') + 1]!;
    // Main: 2186×1230 scaled, 1080×1230 window sliding from 0 to 1105 px; placed at y 691.
    expect(graph).toContain(
      "scale=2186:1230,setsar=1,crop=1080:1230:'if(lt(t,0),0,if(lt(t,10),0+(1105)*(t-0)/10,1105))':0",
    );
    // Camera (9:16) in the top 36%: its middle 1080×692.
    expect(graph).toContain("scale=1080:1920,setsar=1,crop=1080:692:'0':614");
    expect(graph).toMatch(/overlay=x=0:y=691/);
    expect(focusExpression([], 2, () => 42)).toBe('42');
  });
});

const ffmpeg = new FfmpegLocator().locate();
const ffmpegWorks = await runProcess(ffmpeg.ffmpeg, ['-version']).then(
  () => true,
  () => false,
);

describe.skipIf(!ffmpegWorks)('a real vertical export', () => {
  it('FFmpeg accepts the moving crop and writes a 9:16 file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskcut-short-'));
    const video = join(dir, 'game.mp4');
    await runProcess(ffmpeg.ffmpeg, [
      '-hide_banner',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=30:duration=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      video,
    ]);
    const info = await probeFile(ffmpeg.ffprobe, video);
    const media: MediaItem[] = [{ id: 'v', path: video, kind: 'video', info, durationSec: info.durationSec }];
    let project: Project = {
      ...createProject('Short test'),
      media,
      settings: { width: 640, height: 360, fps: 30 },
    };
    project = run(project, new AddClip(rowId(activeVersion(project), 'Video 1'), 'v', 0));
    let short = makeVersion(activeVersion(project), { name: 'Short' });
    const clip = rowNamed(short, 'Video 1').clips[0]!;
    short = new SetFocus(clip.id, {
      keys: [
        { s: 0, x: 0.1 },
        { s: 2, x: 0.9 },
      ],
    }).apply(short);
    project = { ...project, versions: [...project.versions, short] };
    const output = join(dir, 'short.mp4');
    await new ExportService({ ffmpeg, emit: () => undefined }).start({
      project,
      versionId: short.id,
      aspect: '9:16',
      quality: 'original',
      hardware: false,
      output,
    });
    expect(existsSync(output)).toBe(true);
    const out = await probeFile(ffmpeg.ffprobe, output);
    expect([out.width, out.height]).toEqual([360, 640]);
  }, 60_000);
});

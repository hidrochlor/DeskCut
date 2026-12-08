// @vitest-environment node
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyChanges, readChanges } from '@shared/ai/edits';
import { AddClip, AddText, SetClipText } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { SetRowFlag } from '@shared/commands/rowCommands';
import type { AiSnapshot } from '@shared/ipc';
import { activeVersion } from '@shared/project/createProject';
import { loadProject } from '@shared/project/projectFile';
import {
  DEFAULT_KIT,
  cleanOverrides,
  parseKit,
  saveToKit,
  styleOf,
  type BrandKit,
} from '@shared/style/brandKit';
import { TEXT_KEY, textImageKey, textSpec } from '@shared/style/textImage';
import type { Project } from '@shared/types/project';
import { AiTools } from '../src/main/bridge/AiTools';
import { buildExportPlan, ExportError } from '../src/main/export/exportPlan';
import { TextCache } from '../src/main/text/TextCache';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

describe('brand kit', () => {
  it('reads untrusted kits, keeping only what makes sense', () => {
    const kit = parseKit({
      headingFont: 'Comic Sans',
      bodyFont: 'Bitter',
      accent: '#ABCDEF',
      highlight: 'yellow',
      titleSize: 5,
      captionLook: 'boxed',
      rules: ['  Fades only  ', { text: 'Off rule', on: false }, '', 42],
      answers: [{ q: 'Who watches?', a: 'Phones' }, { q: 1 }],
    });
    expect(kit.headingFont).toBe(DEFAULT_KIT.headingFont);
    expect(kit.bodyFont).toBe('Bitter');
    expect(kit.accent).toBe('#abcdef');
    expect(kit.highlight).toBe(DEFAULT_KIT.highlight);
    expect(kit.titleSize).toBe(0.2);
    expect(kit.captionLook).toBe('boxed');
    expect(kit.rules).toEqual([
      { text: 'Fades only', on: true },
      { text: 'Off rule', on: false },
    ]);
    expect(kit.answers).toEqual([{ q: 'Who watches?', a: 'Phones' }]);
    expect(parseKit('nonsense')).toEqual(DEFAULT_KIT);
  });

  it("a video's style is the kit with its own changes on top; saving copies them into the kit", () => {
    const own = cleanOverrides(
      { highlight: '#00ff00', captionPosition: 'top', accent: DEFAULT_KIT.accent },
      DEFAULT_KIT,
    );
    // Same as the kit = not a change.
    expect(own).toEqual({ highlight: '#00ff00', captionPosition: 'top' });
    const style = styleOf(DEFAULT_KIT, own);
    expect(style.highlight).toBe('#00ff00');
    expect(style.headingFont).toBe(DEFAULT_KIT.headingFont);
    const saved = saveToKit(DEFAULT_KIT, own);
    expect(saved.captionPosition).toBe('top');
    expect(saved.rules).toBe(DEFAULT_KIT.rules);
  });

  it("drops broken parts of a saved video's style", () => {
    const p = loadProject({
      ...projectWithMedia(),
      style: { highlight: '#00FF00', headingFont: 'Papyrus', captionSize: 9, titleUppercase: 'yes', junk: 1 },
    });
    expect(p.style).toEqual({ highlight: '#00ff00', captionSize: 0.15 });
    expect(loadProject({ ...projectWithMedia(), style: 'x' }).style).toBeUndefined();
  });

  it('names each text picture after everything that changes how it looks', () => {
    const p0 = projectWithMedia();
    const p = run(p0, new AddText(rowId(activeVersion(p0), 'Text'), 'Hi', 'title', 0));
    const clip = activeVersion(p).rows.find((r) => r.kind === 'text')!.clips[0]!;
    const style = styleOf(DEFAULT_KIT, undefined);
    const key = textImageKey(textSpec(clip, style, p.settings, '16:9'));
    expect(key).toMatch(TEXT_KEY);
    expect(textImageKey(textSpec(clip, style, p.settings, '16:9'))).toBe(key);
    expect(textImageKey(textSpec(clip, style, p.settings, '9:16'))).not.toBe(key);
    expect(textImageKey(textSpec(clip, { ...style, accent: '#000000' }, p.settings, '16:9'))).not.toBe(key);
    expect(textImageKey(textSpec({ ...clip, text: 'Bye' }, style, p.settings, '16:9'))).not.toBe(key);
  });
});

describe('text clips', () => {
  const p0 = projectWithMedia();
  const textRow = rowId(activeVersion(p0), 'Text');

  it('go on text rows, default to 3 seconds, and a taken spot puts them on a text row above', () => {
    const a = new AddText(textRow, '  Hello  ', 'title', 2);
    const b = new AddText(textRow, 'Again', 'caption', 3);
    const p = run(p0, a, b);
    const clips = activeVersion(p).rows.find((r) => r.id === textRow)!.clips;
    expect(clips[0]).toMatchObject({
      id: a.clipId,
      text: 'Hello',
      textKind: 'title',
      startSec: 2,
      outSec: 3,
    });
    expect(clips).toHaveLength(1);
    const texts = activeVersion(p).rows.filter((r) => r.kind === 'text');
    expect(texts).toHaveLength(2);
    expect(texts[0]!.clips[0]).toMatchObject({ id: b.clipId, startSec: 3 });
    expect(() => run(p0, new AddText(rowId(activeVersion(p0), 'Video 1'), 'x', 'title', 0))).toThrow(
      /text row/,
    );
    expect(() => run(p0, new AddText(textRow, '   ', 'title', 0))).toThrow(/empty/);
    expect(() =>
      run(p0, new SetRowFlag(textRow, 'locked', true), new AddText(textRow, 'x', 'title', 0)),
    ).toThrow();
  });

  it('can change words and kind', () => {
    const add = new AddText(textRow, 'Hello', 'title', 0);
    const p = run(p0, add, new SetClipText(add.clipId, { text: 'Bye *now*', kind: 'caption' }));
    expect(activeVersion(p).rows.find((r) => r.id === textRow)!.clips[0]).toMatchObject({
      text: 'Bye *now*',
      textKind: 'caption',
    });
  });

  it('are an edit the AI can propose (and the row is made when missing)', () => {
    const v = activeVersion(p0);
    const read = readChanges([
      { title: 'Title', ops: [{ op: 'add_text', text: 'Ep. 12', start: 0, kind: 'title' }] },
      { title: 'Bad kind', ops: [{ op: 'add_text', text: 'x', start: 0, kind: 'banner' }] },
    ]);
    expect(read.changes).toHaveLength(1);
    expect(read.invalid[0]!.reason).toMatch(/title, caption or callout/);
    const out = applyChanges(p0, v, read.changes);
    expect(out.rows.find((r) => r.kind === 'text')!.clips[0]).toMatchObject({
      text: 'Ep. 12',
      textKind: 'title',
    });

    const noTextRow: Project = {
      ...p0,
      versions: [{ ...v, rows: v.rows.filter((r) => r.kind !== 'text') }],
    };
    const made = applyChanges(noTextRow, activeVersion(noTextRow), read.changes);
    expect(made.rows[0]!.kind).toBe('text');
    expect(made.rows[0]!.clips[0]!.text).toBe('Ep. 12');

    const clipId = out.rows.find((r) => r.kind === 'text')!.clips[0]!.id;
    const edit = readChanges([{ title: 'Fix', ops: [{ op: 'set_text', clip: clipId, text: 'Ep. 13' }] }]);
    const p1 = { ...p0, versions: [out] };
    expect(applyChanges(p1, out, edit.changes).rows.find((r) => r.kind === 'text')!.clips[0]!.text).toBe(
      'Ep. 13',
    );
  });
});

describe('text pictures on disk', () => {
  it('stores only PNGs under a proper name, and finds them again', () => {
    const cache = new TextCache(mkdtempSync(join(tmpdir(), 'deskcut-text-')));
    expect(cache.path('txt-0000abcd')).toBeNull();
    const file = cache.store('txt-0000abcd', PNG);
    expect(readFileSync(file)).toEqual(Buffer.from(PNG));
    expect(cache.path('txt-0000abcd')).toBe(file);
    expect(() => cache.store('../evil', PNG)).toThrow(/name/);
    expect(() => cache.store('txt-0000abce', new Uint8Array([1, 2, 3, 4]))).toThrow(/PNG/);
    expect(cache.path('../../etc/passwd')).toBeNull();
  });
});

describe('exporting text', () => {
  const p0 = projectWithMedia();
  const v0 = activeVersion(p0);
  const add = new AddText(rowId(v0, 'Text'), 'Hello', 'title', 1);
  const p = run(p0, new AddClip(rowId(v0, 'Video 1'), 'm-video', 0), add);
  const options = {
    versionId: p.activeVersionId,
    aspect: '16:9' as const,
    quality: '1080p' as const,
    encoder: 'software' as const,
    output: 'out.mp4',
  };

  it('lays the drawn picture over the video for as long as the text is on screen', () => {
    const plan = buildExportPlan(p, {
      ...options,
      textImage: (c) => (c.id === add.clipId ? '/cache/txt.png' : null),
    });
    const at = plan.args.indexOf('/cache/txt.png');
    expect(at).toBeGreaterThan(0);
    expect(plan.args.slice(at - 7, at)).toEqual(['-loop', '1', '-framerate', '30', '-t', '3', '-i']);
    const graph = plan.args[plan.args.indexOf('-filter_complex') + 1]!;
    expect(graph).toMatch(/format=rgba/);
    expect(graph).toMatch(/between\(t,1,4\)/);
  });

  it('waits when the picture is not drawn yet', () => {
    expect(() => buildExportPlan(p, { ...options, textImage: () => null })).toThrow(ExportError);
    expect(() => buildExportPlan(p, { ...options, textImage: () => null })).toThrow(/still being drawn/);
  });
});

describe('the AI and the brand kit', () => {
  function tools(kit: BrandKit, project: Project | null) {
    const drafts: BrandKit[] = [];
    const snapshot: AiSnapshot = { project, folder: null, missing: [] };
    const t = new AiTools({
      ffmpeg: 'ffmpeg',
      tempDir: tmpdir(),
      snapshot: () => snapshot,
      log: () => undefined,
      propose: () => undefined,
      brandKit: () => kit,
      proposeKit: (k) => drafts.push(k),
    });
    return { t, drafts };
  }
  const json = (r: { content: Array<{ type: string; text?: string }> }): Record<string, unknown> =>
    JSON.parse(r.content[0]!.text ?? '{}');

  it("reads the kit, the rules that are on, and this video's changes", async () => {
    const kit = parseKit({ rules: ['Fades only', { text: 'Old rule', on: false }] });
    const project: Project = { ...projectWithMedia(), style: { highlight: '#00ff00' } };
    const out = json(await tools(kit, project).t.call('get_brand_kit'));
    expect(out['editingRules']).toEqual(['Fades only']);
    expect(out['thisVideoChanges']).toEqual([
      { setting: 'Highlight colour', brandKit: DEFAULT_KIT.highlight, thisVideo: '#00ff00' },
    ]);
  });

  it('sends a drafted kit to the app, cleaned, with the answers', async () => {
    const { t, drafts } = tools(DEFAULT_KIT, null);
    const result = await t.call('propose_brand_kit', {
      answers: [{ q: 'How should it feel?', a: 'Clean' }],
      kit: { accent: '#7C4DFF', captionLook: 'plain', headingFont: 'Papyrus', rules: ['Cut silences'] },
    });
    expect(result.isError).toBeUndefined();
    expect(drafts[0]).toMatchObject({
      accent: '#7c4dff',
      captionLook: 'plain',
      headingFont: DEFAULT_KIT.headingFont,
      rules: [{ text: 'Cut silences', on: true }],
      answers: [{ q: 'How should it feel?', a: 'Clean' }],
    });
    expect((await t.call('propose_brand_kit', { kit: 'x' })).isError).toBe(true);
  });
});

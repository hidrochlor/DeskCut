// @vitest-environment node
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { applyChanges, readChanges } from '@shared/ai/edits';
import { AddClip, AddText, DuplicateClip } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute } from '@shared/commands/history';
import { maskAt } from '@shared/motion/mask';
import { activeVersion } from '@shared/project/createProject';
import { BUILTIN_RECIPES, findBuiltinRecipe } from '@shared/recipes/builtins';
import { expandRecipe, parseRecipe, RecipeError, type Recipe } from '@shared/recipes/recipe';
import { findClip } from '@shared/timeline/timeline';
import type { Project, Version } from '@shared/types/project';
import type { Proposal } from '@shared/types/proposals';
import { AiTools } from '../src/main/bridge/AiTools';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

/** The game clip (10 s) at 2 s on Video 1. */
function shot(): { project: Project; clipId: string } {
  const p0 = projectWithMedia();
  const add = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 2);
  return { project: run(p0, add), clipId: add.clipId };
}

/** Fills a recipe and applies it like Review would. */
function use(project: Project, recipe: Recipe, args: Record<string, string | number>): Version {
  const version = activeVersion(project);
  const read = readChanges([{ title: recipe.name, ops: expandRecipe(recipe, args, version) }]);
  expect(read.invalid).toEqual([]);
  expect(read.unsupported).toEqual([]);
  return applyChanges(project, version, read.changes);
}

describe('recipe format', () => {
  it('checks the shape, the ops and that every blank names a param', () => {
    const good = {
      name: 'Pop title',
      params: [
        { name: 'text', kind: 'text' },
        { name: 'at', kind: 'time' },
      ],
      steps: [{ op: 'add_text', text: 'Hi {{text}}!', start: '{{at+0.5}}' }],
    };
    expect(parseRecipe(good)).toMatchObject({ id: 'pop-title', name: 'Pop title' });
    expect(() => parseRecipe({ ...good, steps: [{ op: 'launch_rockets' }] })).toThrow(/no known "op"/);
    expect(() => parseRecipe({ ...good, steps: [{ op: 'add_text', text: '{{nope}}', start: 0 }] })).toThrow(
      /names no param/,
    );
    expect(() =>
      parseRecipe({ ...good, steps: [{ op: 'add_text', text: 'x', start: '{{at+text}}' }] }),
    ).toThrow(/isn't a time or number param/);
    expect(() => parseRecipe({ name: 'x', steps: [] })).toThrow(RecipeError);
  });

  it('fills blanks: params, sums, clip times, words inside sentences and fresh ids', () => {
    const { project, clipId } = shot();
    const recipe = parseRecipe({
      name: 'Test',
      params: [
        { name: 'clip', kind: 'clip' },
        { name: 'at', kind: 'time' },
        { name: 'length', kind: 'number', default: 2 },
        { name: 'who', kind: 'text' },
      ],
      steps: [
        { op: 'add_text', id: '{{new:t}}', text: 'Meet {{who}}', start: '{{at+length-0.5}}' },
        { op: 'set_keyframes', clip: '{{new:t}}', frames: [{ at: '{{clip.end-1}}', x: 0 }] },
      ],
    });
    const [a, b] = expandRecipe(recipe, { clip: clipId, at: 3, who: 'Ada' }, activeVersion(project));
    expect(a).toMatchObject({ text: 'Meet Ada', start: 4.5 });
    expect(b!['clip']).toBe(a!['id']);
    expect((b!['frames'] as Array<{ at: number }>)[0]!.at).toBe(11);
    expect(() =>
      expandRecipe(recipe, { clip: 'clip_nope', at: 3, who: 'x' }, activeVersion(project)),
    ).toThrow(/No clip/);
    expect(() => expandRecipe(recipe, { clip: clipId, at: 3 }, activeVersion(project))).toThrow(
      /needs "who"/,
    );
  });

  it('every built-in recipe reads cleanly', () => {
    for (const r of BUILTIN_RECIPES) expect(parseRecipe(r, 'builtin')).toEqual(r);
  });
});

describe('copying a clip to a new row', () => {
  it('copies everything onto a row right above, or above another row', () => {
    const { project, clipId } = shot();
    const copy = new DuplicateClip(clipId);
    const p = run(project, copy);
    const v = activeVersion(p);
    const source = findClip(v, clipId)!;
    const made = findClip(v, copy.clipId)!;
    expect(made.clip).toEqual({ ...source.clip, id: copy.clipId });
    expect(v.rows.indexOf(made.row)).toBe(v.rows.indexOf(source.row) - 1);

    const p2 = run(project, new DuplicateClip(clipId, rowId(activeVersion(project), 'Text')));
    const v2 = activeVersion(p2);
    expect(v2.rows[0]!.kind).toBe('video');
    expect(v2.rows[1]!.name).toBe('Text');
  });
});

describe('built-in recipes', () => {
  it('Title from behind the horizon: title, a masked copy above it, and the title rising', () => {
    const { project, clipId } = shot();
    const v = use(project, findBuiltinRecipe('title-behind-horizon')!, {
      clip: clipId,
      text: 'Mount Kenya',
      at: 4,
    });
    const titleRow = v.rows.find((r) => r.kind === 'text')!;
    const title = titleRow.clips[0]!;
    expect(title.text).toBe('Mount Kenya');
    expect(title.keys?.map((k) => k.t)).toEqual([0, 1.2]);
    // The copy sits on the row right above the title's row, masked to below the horizon.
    const coverRow = v.rows[v.rows.indexOf(titleRow) - 1]!;
    expect(coverRow.kind).toBe('video');
    const cover = coverRow.clips[0]!;
    expect(maskAt(cover.mask!, 0)).toMatchObject({ kind: 'edge', angle: 180, at: 0.55 });
  });

  it('Reveal, Ken Burns and Lower third', () => {
    const { project, clipId } = shot();
    const revealed = use(project, findBuiltinRecipe('reveal')!, { clip: clipId, at: 2 });
    expect(maskAt(findClip(revealed, clipId)!.clip.mask!, 0.5).at).toBeLessThan(1);

    const zoomed = use(project, findBuiltinRecipe('ken-burns')!, { clip: clipId });
    expect(findClip(zoomed, clipId)!.clip.keys).toEqual([
      { t: 0, pose: { scale: 1, x: 0 } },
      { t: 10, pose: { scale: 1.15, x: -0.03 }, ease: 'linear' },
    ]);

    const named = use(project, findBuiltinRecipe('lower-third')!, { text: 'Ada, host', at: 3, length: 5 });
    const line = named.rows.find((r) => r.kind === 'text')!.clips[0]!;
    expect(line).toMatchObject({ text: 'Ada, host', startSec: 3 });
    expect(line.keys?.map((k) => k.t)).toEqual([0, 0.5, 4.5, 5]);
  });
});

describe('recipes for the AI', () => {
  function tools(project: Project) {
    const proposals: Proposal[] = [];
    const saved: Array<{ recipe: Recipe; scope: string }> = [];
    const t = new AiTools({
      ffmpeg: 'ffmpeg',
      tempDir: tmpdir(),
      snapshot: () => ({ project, folder: null, missing: [] }),
      log: () => undefined,
      propose: (p) => proposals.push(p),
      globalRecipes: () => [],
      saveRecipe: (recipe, scope) => saved.push({ recipe, scope }),
    });
    return { t, proposals, saved };
  }

  it('lists recipes with their params and steps', () => {
    const { t } = tools(shot().project);
    const list = JSON.parse(t.read('deskcut://recipes').text) as {
      recipes: Array<{ id: string; params: unknown[] }>;
    };
    expect(list.recipes.map((r) => r.id)).toEqual([
      'reveal',
      'title-behind-horizon',
      'ken-burns',
      'lower-third',
    ]);
  });

  it('apply_recipe proposes the steps as one change; save_recipe hands it to the app', async () => {
    const { project: shotProject, clipId } = shot();
    const project = { ...shotProject, board: { steps: [{ title: 'Titles', state: 'next' as const }] } };
    const { t, proposals, saved } = tools(project);
    const out = await t.call('apply_recipe', {
      recipe: 'title-behind-horizon',
      args: { clip: clipId, text: 'Lake Nakuru', at: 5 },
    });
    expect(out.isError).toBeFalsy();
    expect(proposals[0]!.changes).toHaveLength(1);
    expect(proposals[0]!.changes[0]!.ops.map((o) => o.op)).toEqual([
      'add_text',
      'duplicate_clip',
      'set_mask',
      'set_keyframes',
    ]);

    const missing = await t.call('apply_recipe', { recipe: 'title-behind-horizon', args: { clip: clipId } });
    expect(missing.isError).toBe(true);
    expect(missing.content[0]).toMatchObject({ text: expect.stringMatching(/needs "text"/) });

    const ok = await t.call('save_recipe', {
      recipe: {
        name: 'Quick fade',
        params: [{ name: 'clip', kind: 'clip' }],
        steps: [
          {
            op: 'set_keyframes',
            clip: '{{clip}}',
            frames: [
              { at: '{{clip.start}}', opacity: 0 },
              { at: '{{clip.start+0.5}}', opacity: 1 },
            ],
          },
        ],
      },
      scope: 'all',
    });
    expect(ok.isError).toBeFalsy();
    expect(saved[0]).toMatchObject({ scope: 'all', recipe: { id: 'quick-fade', source: 'ai' } });
    const bad = await t.call('save_recipe', { recipe: { name: 'x', steps: [{ op: 'nope' }] } });
    expect(bad.isError).toBe(true);
  });
});

describe('duplicate_clip from the AI', () => {
  it('names the copy so a later edit in the same change can use it', () => {
    const { project, clipId } = shot();
    const read = readChanges([
      {
        title: 'Copy and mask',
        ops: [
          { op: 'duplicate_clip', clip: clipId, id: 'cover_1' },
          { op: 'set_mask', clip: 'cover_1', mask: { kind: 'edge', angle: 180, at: 0.6 } },
        ],
      },
    ]);
    const v = applyChanges(project, activeVersion(project), read.changes);
    expect(findClip(v, 'cover_1')!.clip.mask?.at).toBe(0.6);
    const again = readChanges([
      { title: 'Twice', ops: [{ op: 'add_text', text: 'x', start: 1, id: clipId }] },
    ]);
    expect(() => applyChanges(project, activeVersion(project), again.changes)).toThrow(/already exists/);
  });
});

describe('text helpers used by recipes', () => {
  it('AddText can take an id chosen up front', () => {
    const p0 = projectWithMedia();
    const p = run(p0, new AddText(rowId(activeVersion(p0), 'Text'), 'Hi', 'title', 0, 3, 'clip_named'));
    expect(findClip(activeVersion(p), 'clip_named')).not.toBeNull();
  });
});

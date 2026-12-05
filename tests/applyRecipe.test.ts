import { describe, expect, it } from 'vitest';
import {
  AddClip,
  AddText,
  DuplicateClip,
  SetClipKeys,
  SetClipVolume,
} from '../src/shared/commands/clipCommands';
import { CommandBundle, type Command } from '../src/shared/commands/Command';
import { emptyHistory, execute } from '../src/shared/commands/history';
import { ApplyRecipe, RemoveRecipe } from '../src/shared/commands/recipeCommands';
import { activeVersion } from '../src/shared/project/createProject';
import { findClip } from '../src/shared/timeline/timeline';
import type { Project } from '../src/shared/types/project';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, command: Command): Project {
  return execute(project, emptyHistory(), command).project;
}

function setup(): { project: Project; main: string; other: string } {
  const p0 = projectWithMedia();
  const add = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 0);
  const other = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 20);
  return {
    project: run(p0, new CommandBundle('setup', [add, other])),
    main: add.clipId,
    other: other.clipId,
  };
}

describe('recipe runs', () => {
  it('tags only the clips a recipe made or changed', () => {
    const { project, main, other } = setup();
    const title = new AddText(rowId(activeVersion(project), 'Text'), 'Hi', 'title', 1, 2);
    const copy = new DuplicateClip(main);
    const keys = new SetClipKeys(main, [{ t: 0, pose: { scale: 1.2 } }]);
    const p = run(project, new ApplyRecipe('Horizon', new CommandBundle('x', [title, copy, keys])));
    const v = activeVersion(p);
    expect(findClip(v, title.clipId)!.clip.recipe).toMatchObject({ name: 'Horizon', made: true });
    expect(findClip(v, copy.clipId)!.clip.recipe).toMatchObject({ name: 'Horizon', made: true });
    expect(findClip(v, main)!.clip.recipe).toMatchObject({ name: 'Horizon', unset: ['keys'] });
    expect(findClip(v, other)!.clip.recipe).toBeUndefined();
  });

  it('Remove takes the run off: made clips and their new rows go, changed fields come back', () => {
    const { project, main } = setup();
    const rowsBefore = activeVersion(project).rows.length;
    const copy = new DuplicateClip(main);
    const recipe = new ApplyRecipe(
      'Ken Burns',
      new CommandBundle('x', [copy, new SetClipKeys(main, [{ t: 0, pose: { scale: 1.2 } }])]),
    );
    let p = run(project, recipe);
    // A later change of your own, on another field, survives the removal.
    p = run(p, new SetClipVolume(main, 0.5));
    p = run(p, new RemoveRecipe(recipe.run, 'Ken Burns'));
    const v = activeVersion(p);
    expect(findClip(v, copy.clipId)).toBeNull();
    expect(v.rows.length).toBe(rowsBefore);
    const back = findClip(v, main)!.clip;
    expect(back.keys).toBeUndefined();
    expect(back.recipe).toBeUndefined();
    expect(back.volume).toBe(0.5);
    expect(() => run(p, new RemoveRecipe(recipe.run, 'Ken Burns'))).toThrow(/no longer/);
  });

  it('a copy of a recipe clip made by hand is not part of that recipe', () => {
    const { project, main } = setup();
    const p = run(project, new ApplyRecipe('Zoom', new SetClipKeys(main, [{ t: 0, pose: { scale: 2 } }])));
    const copy = new DuplicateClip(main);
    expect(findClip(activeVersion(run(p, copy)), copy.clipId)!.clip.recipe).toBeUndefined();
  });

  it('keeps a row that was already there when its only clip was made by the recipe', () => {
    const { project } = setup();
    const textRow = rowId(activeVersion(project), 'Text');
    const title = new AddText(textRow, 'Hi', 'title', 1, 2);
    const recipe = new ApplyRecipe('Title', title);
    const p = run(run(project, recipe), new RemoveRecipe(recipe.run, 'Title'));
    expect(activeVersion(p).rows.some((r) => r.id === textRow)).toBe(true);
  });
});

import { describe, expect, it } from 'vitest';
import { AddClip, AddText, ApplyRecipe, DuplicateClip } from '../src/shared/commands/clipCommands';
import { CommandBundle } from '../src/shared/commands/Command';
import { emptyHistory, execute } from '../src/shared/commands/history';
import { activeVersion } from '../src/shared/project/createProject';
import { findClip } from '../src/shared/timeline/timeline';
import { projectWithMedia, rowId } from './helpers/project';

describe('ApplyRecipe', () => {
  it('marks only the clips the recipe made or changed', () => {
    const p0 = projectWithMedia();
    const add = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 0);
    const other = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 20);
    let { project } = execute(p0, emptyHistory(), new CommandBundle('setup', [add, other]));
    const title = new AddText(rowId(activeVersion(project), 'Text'), 'Hi', 'title', 1, 2);
    const copy = new DuplicateClip(add.clipId);
    ({ project } = execute(
      project,
      emptyHistory(),
      new ApplyRecipe('Horizon', new CommandBundle('x', [title, copy])),
    ));
    const v = activeVersion(project);
    expect(findClip(v, title.clipId)!.clip.recipe).toBe('Horizon');
    expect(findClip(v, copy.clipId)!.clip.recipe).toBe('Horizon');
    expect(findClip(v, add.clipId)!.clip.recipe).toBeUndefined();
    expect(findClip(v, other.clipId)!.clip.recipe).toBeUndefined();
  });
});

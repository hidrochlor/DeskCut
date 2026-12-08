import { describe, expect, it } from 'vitest';
import { AddClip, MoveClip } from '@shared/commands/clipCommands';
import { emptyHistory, execute, executeVersions, undo } from '@shared/commands/history';
import { changedSpans } from '@shared/commands/historyDiff';
import { activeVersion } from '@shared/project/createProject';
import { projectWithMedia, rowId } from './helpers/project';

describe('history steps for the History panel', () => {
  it('records who made a step and the edits inside it; plain edits are yours', () => {
    const p0 = projectWithMedia();
    const main = rowId(activeVersion(p0), 'Video 1');
    let r = execute(p0, emptyHistory(), new AddClip(main, 'm-video', 0));
    expect(r.history.past[0]).not.toHaveProperty('source');
    r = execute(r.project, r.history, new AddClip(main, 'm-logo', 10), {
      source: 'ai',
      steps: ['Add the logo'],
    });
    expect(r.history.past[1]).toMatchObject({ source: 'ai', steps: ['Add the logo'] });
    const v = executeVersions(
      r.project,
      r.history,
      'AI: copy',
      [...r.project.versions],
      r.project.activeVersionId,
      1,
      {
        source: 'ai',
      },
    );
    expect(v.history.past[2]?.source).toBe('ai');
    expect(undo(r.project, r.history).history.past).toHaveLength(1);
  });

  it('works out where a step changed the timeline', () => {
    const p0 = projectWithMedia();
    const main = rowId(activeVersion(p0), 'Video 1');
    const add = new AddClip(main, 'm-video', 2);
    let r = execute(p0, emptyHistory(), add);
    expect(changedSpans(r.history.past[0]!).spans).toEqual([{ from: 2, to: 12 }]);
    r = execute(r.project, r.history, new MoveClip(add.clipId, main, 20));
    expect(changedSpans(r.history.past[1]!).spans).toEqual([
      { from: 2, to: 12 },
      { from: 20, to: 30 },
    ]);
    const copy = executeVersions(
      r.project,
      r.history,
      'Copy',
      [...r.project.versions],
      r.project.activeVersionId,
    );
    expect(changedSpans(copy.history.past[2]!).spans).toEqual([]);
  });
});

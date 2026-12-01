import { describe, expect, it } from 'vitest';
import { AddClip, SetClipVolume } from '@shared/commands/clipCommands';
import { emptyHistory, execute } from '@shared/commands/history';
import { AddRow, SetRowFlag } from '@shared/commands/rowCommands';
import type { Command } from '@shared/commands/Command';
import { activeVersion } from '@shared/project/createProject';
import { frameAt } from '@shared/timeline/frameAt';
import type { Project } from '@shared/types/project';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

describe('frameAt', () => {
  it('lists pictures bottom to top with their source time, and sounds', () => {
    const p0 = projectWithMedia();
    const camRow = new AddRow('video', 'Camera');
    const game = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 2);
    const cam = new AddClip(camRow.row.id, 'm-cam', 0);
    const song = new AddClip(rowId(activeVersion(p0), 'Sound 1'), 'm-song', 0);
    const p = run(p0, camRow, game, cam, song, new SetClipVolume(song.clipId, 0.5));

    const frame = frameAt(activeVersion(p), p.media, 5);
    expect(frame.pictures.map((l) => l.clip.id)).toEqual([game.clipId, cam.clipId]);
    expect(frame.pictures[0]!.sourceSec).toBe(3);
    expect(frame.pictures[1]!.depth).toBeGreaterThan(frame.pictures[0]!.depth);
    // The game clip has sound, the camera clip doesn't, plus the song at half volume.
    expect(frame.sounds.map((l) => l.clip.id).sort()).toEqual([game.clipId, song.clipId].sort());
    expect(frame.sounds.find((l) => l.clip.id === song.clipId)?.volume).toBe(0.5);
  });

  it('hidden picture rows disappear; hidden sound rows are muted', () => {
    const p0 = projectWithMedia();
    const v = activeVersion(p0);
    const p = run(
      p0,
      new AddClip(rowId(v, 'Video 1'), 'm-video', 0),
      new AddClip(rowId(v, 'Sound 1'), 'm-song', 0),
      new SetRowFlag(rowId(v, 'Video 1'), 'hidden', true),
      new SetRowFlag(rowId(v, 'Sound 1'), 'hidden', true),
    );
    const frame = frameAt(activeVersion(p), p.media, 1);
    expect(frame.pictures).toHaveLength(0);
    expect(frame.sounds.map((l) => l.volume)).toEqual([0]);
  });

  it('nothing plays past the end', () => {
    const p0 = projectWithMedia();
    const p = run(p0, new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 0));
    expect(frameAt(activeVersion(p), p.media, 10)).toEqual({ pictures: [], sounds: [] });
  });
});

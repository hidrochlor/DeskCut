// @vitest-environment node
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { boardToMarkdown, checkedByDeskCut, cleanBoard, isEmptyBoard } from '@shared/board/board';
import type { AiSnapshot } from '@shared/ipc';
import { loadProject } from '@shared/project/projectFile';
import type { Project, ProjectBoard } from '@shared/types/project';
import { AiTools } from '../src/main/bridge/AiTools';
import { writeProjectFile } from '../src/main/projects/projectFiles';
import { projectWithMedia } from './helpers/project';

const BOARD: ProjectBoard = {
  goal: 'Boss fight week. Hook in 10 s.',
  words: ['energetic', 'clean', 'energetic'],
  target: { min: 540, max: 480 },
  story: [
    { name: 'Hook', sec: 10 },
    { name: 'Boss fight', sec: 180 },
  ],
  keep: [
    { at: 73, note: '"No way" reaction' },
    { at: 41, note: 'Phase 2 clutch', by: 'you' },
  ],
  steps: [
    { title: 'Cut silences', state: 'review' },
    { title: 'Captions', state: 'later' },
  ],
};

describe('the board', () => {
  it('keeps only known, valid fields: words once, range in order, moments sorted', () => {
    const b = cleanBoard({ ...BOARD, colour: 'red', story: [{ name: '', sec: 4 }, ...BOARD.story!] });
    expect(b).not.toHaveProperty('colour');
    expect(b.words).toEqual(['energetic', 'clean']);
    expect(b.target).toEqual({ min: 480, max: 540 });
    expect(b.story).toHaveLength(2);
    expect(b.keep!.map((m) => m.at)).toEqual([41, 73]);
    expect(cleanBoard({ steps: [{ title: 'x', state: 'whenever' }] }).steps![0]!.state).toBe('later');
    expect(isEmptyBoard({ goal: '   ', updatedBy: 'ai' })).toBe(true);
  });

  it('"checked by DeskCut" comes from its own log, newest first, with the AI\'s "instead"', () => {
    const project = {
      requestedFeatures: [
        { text: 'Spinning 3D transition', at: '1' },
        { text: 'speed ramp', at: '2' },
        { text: 'Speed ramp', at: '3' },
      ],
      board: { instead: { 'Spinning 3D transition': 'soft wipe from the left' } },
    };
    expect(checkedByDeskCut(project)).toEqual([
      { asked: 'Speed ramp' },
      { asked: 'Spinning 3D transition', instead: 'soft wipe from the left' },
    ]);
  });

  it('writes edit.md with every filled section, and only those', () => {
    const md = boardToMarkdown({ name: 'Ep. 12', board: BOARD, requestedFeatures: [] });
    expect(md).toContain('# Ep. 12: edit.md');
    expect(md).toContain('## Goal\nBoss fight week. Hook in 10 s.');
    expect(md).toContain('2. Boss fight (3:00)');
    expect(md).toContain('- 0:41 Phase 2 clutch (added by you)');
    expect(md).toContain('- [~] Cut silences (waiting for review)');
    expect(md).not.toContain('## References');
    expect(md).not.toContain("## Can't do yet");
  });

  it('survives saving and opening; a broken board is dropped; edit.md is written beside project.json', () => {
    const folder = mkdtempSync(join(tmpdir(), 'deskcut-board-'));
    const project: Project = { ...projectWithMedia(), board: cleanBoard(BOARD) };
    writeProjectFile(folder, project);
    expect(readFileSync(join(folder, 'edit.md'), 'utf8')).toContain('## Story');
    const back = loadProject(JSON.parse(readFileSync(join(folder, 'project.json'), 'utf8')));
    expect(back.board?.goal).toBe(BOARD.goal);
    expect(loadProject({ ...project, board: 'nonsense' })).not.toHaveProperty('board');
    const empty = mkdtempSync(join(tmpdir(), 'deskcut-board-'));
    writeProjectFile(empty, projectWithMedia());
    expect(existsSync(join(empty, 'edit.md'))).toBe(false);
  });
});

describe('the AI and the board', () => {
  const tools = (project: Project) => {
    const saved: ProjectBoard[] = [];
    const snapshot: AiSnapshot = { project, folder: null, missing: [] };
    const t = new AiTools({
      ffmpeg: 'ffmpeg',
      tempDir: tmpdir(),
      snapshot: () => snapshot,
      log: () => undefined,
      propose: () => undefined,
      setBoard: (b) => saved.push(b),
      now: () => new Date('2026-12-08T12:00:00Z'),
    });
    return { t, saved };
  };
  const text = (r: { content: Array<{ type: string; text?: string }> }) =>
    JSON.parse(r.content[0]?.text ?? '{}') as Record<string, unknown>;

  it('get_board says when it is empty and what to do', async () => {
    const { t } = tools(projectWithMedia());
    const out = text(await t.call('get_board'));
    expect(out.empty).toBe(true);
    expect(out.hint).toMatch(/set_board/);
  });

  it("set_board merges the fields sent, marks it as the AI's, and says what it ignored", async () => {
    const { t, saved } = tools({ ...projectWithMedia(), board: { goal: 'Old goal', notes: 'Keep me' } });
    const out = text(
      await t.call('set_board', { board: { goal: 'New goal', mood: 'x', steps: BOARD.steps } }),
    );
    expect(out.saved).toEqual(['goal', 'steps']);
    expect(out.ignored).toEqual(['mood']);
    expect(saved[0]).toMatchObject({
      goal: 'New goal',
      notes: 'Keep me',
      updatedBy: 'ai',
      updatedAt: '2026-12-08T12:00:00.000Z',
    });
    const bad = await t.call('set_board', { board: { mood: 'x' } });
    expect(bad.isError).toBe(true);
  });
});

describe('reference pictures', () => {
  it('keeps small image data only, and writes just the note to edit.md', () => {
    const data = 'data:image/jpeg;base64,AAAA';
    const board = cleanBoard({
      pictures: [{ data, note: 'thumbnail style' }, { data: 'https://example.com/a.jpg' }],
    });
    expect(board.pictures).toEqual([{ data, note: 'thumbnail style' }]);
    const md = boardToMarkdown({ name: 'x', board });
    expect(md).toContain('- (picture) thumbnail style');
    expect(md).not.toContain('base64');
  });
});

import { describe, expect, it } from 'vitest';
import { createProject } from '@shared/project/createProject';
import { loadProject } from '@shared/project/projectFile';
import { formatTime, resolutionFor } from '@shared/project/resolution';
import { MigrationError, runMigrations, type Migration } from '@shared/schema/migrations';
import { PROJECT_SCHEMA_VERSION } from '@shared/types/project';

describe('project file', () => {
  it('a new project is already at the current format', () => {
    const project = createProject('Ep. 12', 'talking');
    expect(project.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(loadProject(structuredClone(project))).toEqual(project);
  });

  it('a new project starts with one empty picture row (text and sound rows come when needed)', () => {
    const rows = createProject('x').versions[0]?.rows ?? [];
    expect(rows.map((r) => r.name)).toEqual(['Video 1']);
  });

  it('opens a file from before versioning and fills in missing fields', () => {
    const old = {
      name: 'Old one',
      versions: [{ id: 'v1', name: 'Full cut', aspect: '16:9', rows: [], transitions: [] }],
    };
    const project = loadProject(old);
    expect(project.schemaVersion).toBe(1);
    expect(project.name).toBe('Old one');
    expect(project.activeVersionId).toBe('v1');
    expect(project.media).toEqual([]);
    expect(project.settings.fps).toBe(30);
  });

  it('keeps fields it does not know about', () => {
    const file = { ...createProject('x'), madeByNewerVersion: { foo: 1 } };
    expect(loadProject(file)).toHaveProperty('madeByNewerVersion', { foo: 1 });
  });

  it('refuses files from a newer version with a clear message', () => {
    const file = { ...createProject('x'), schemaVersion: 99 };
    expect(() => loadProject(file)).toThrow(/newer DeskCut/);
  });

  it('refuses things that are not project files', () => {
    expect(() => loadProject('hello')).toThrow(MigrationError);
    expect(() => loadProject({ schemaVersion: 1 })).toThrow(/missing or has broken fields/);
  });
});

describe('runMigrations', () => {
  it('runs every step in order', () => {
    const steps: Migration[] = [
      { from: 0, to: 1, note: 'a', up: (d) => ({ ...d, a: true }) },
      { from: 1, to: 2, note: 'b', up: (d) => ({ ...d, b: true }) },
    ];
    expect(runMigrations({}, steps, 2)).toEqual({ a: true, b: true, schemaVersion: 2 });
  });

  it('fails loudly when a step is missing', () => {
    expect(() => runMigrations({ schemaVersion: 1 }, [], 2)).toThrow(/No upgrade step from format 1/);
  });
});

describe('resolution and time', () => {
  const settings = { width: 1920, height: 1080, fps: 30 };
  it('turns the project size to match the shape', () => {
    expect(resolutionFor(settings, '16:9')).toEqual({ width: 1920, height: 1080 });
    expect(resolutionFor(settings, '9:16')).toEqual({ width: 1080, height: 1920 });
    expect(resolutionFor(settings, '1:1')).toEqual({ width: 1080, height: 1080 });
  });
  it('formats times', () => {
    expect(formatTime(75.5)).toBe('1:15');
    expect(formatTime(3725)).toBe('1:02:05');
  });
});

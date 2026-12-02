// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MediaEvent, RecentProject } from '@shared/ipc';
import { activeVersion, createProject } from '@shared/project/createProject';
import type { MediaItem } from '@shared/types/project';
import { JobQueue } from '../src/main/jobs/JobQueue';
import { MediaCache } from '../src/main/media/MediaCache';
import { MediaService } from '../src/main/media/MediaService';
import {
  findMovedFile,
  projectFolderOf,
  readProjectFile,
  safeFolderName,
  uniqueFolder,
  writeProjectFile,
} from '../src/main/projects/projectFiles';
import { ProjectService } from '../src/main/projects/ProjectService';
import { addRecent, RECENT_KEPT } from '../src/main/projects/recentProjects';
import { SettingsStore } from '../src/main/settings/SettingsStore';

const tempDir = (): string => mkdtempSync(join(tmpdir(), 'deskcut-projects-'));

describe('project folders', () => {
  it('turns any name into a safe folder name', () => {
    expect(safeFolderName('Weekly upload — Ep. 12')).toBe('Weekly upload — Ep. 12');
    expect(safeFolderName('a/b\\c:d*e?"f<g>h|')).toBe('a b c d e f g h');
    expect(safeFolderName('   ...  ')).toBe('Untitled project');
    expect(safeFolderName('trailing dots...')).toBe('trailing dots');
    expect(safeFolderName('CON')).toBe('CON_');
    expect(safeFolderName('x'.repeat(200))).toHaveLength(80);
  });

  it('never reuses an existing folder', () => {
    const root = tempDir();
    mkdirSync(join(root, 'Ep 1'));
    mkdirSync(join(root, 'Ep 1 (2)'));
    expect(uniqueFolder(root, 'Ep 1')).toBe(join(root, 'Ep 1 (3)'));
    expect(uniqueFolder(root, 'Ep 2')).toBe(join(root, 'Ep 2'));
  });

  it('accepts the folder or the project.json inside it', () => {
    expect(projectFolderOf(join('a', 'b', 'project.json'))).toBe(join('a', 'b'));
    expect(projectFolderOf(join('a', 'b'))).toBe(join('a', 'b'));
  });

  it('writes safely and keeps the previous version as a backup', () => {
    const folder = join(tempDir(), 'P');
    const project = createProject('First');
    writeProjectFile(folder, project);
    writeProjectFile(folder, { ...project, name: 'Second' });
    expect(readProjectFile(folder).name).toBe('Second');
    expect(JSON.parse(readFileSync(join(folder, 'project.json.bak'), 'utf8')).name).toBe('First');
    expect(existsSync(join(folder, 'project.json.tmp'))).toBe(false);
  });

  it('explains a missing or damaged project file', () => {
    const folder = tempDir();
    expect(() => readProjectFile(folder)).toThrow(/project.json is missing/);
    writeFileSync(join(folder, 'project.json'), '{ not json');
    expect(() => readProjectFile(folder)).toThrow(/damaged/);
  });

  it('finds a moved file by name and size', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'clip.mp4'), 'abcd');
    const item = { id: 'm', kind: 'video', path: 'D:\\old\\clip.mp4', sizeBytes: 4 } as MediaItem;
    expect(findMovedFile(item, [tempDir(), dir])).toBe(join(dir, 'clip.mp4'));
    expect(findMovedFile({ ...item, sizeBytes: 5 }, [dir])).toBeNull();
  });
});

describe('recent projects', () => {
  const entry = (folder: string): RecentProject => ({
    folder,
    name: folder,
    type: 'other',
    durationSec: 0,
    updatedAt: '2026-12-01T00:00:00Z',
  });

  it('puts the latest first, without duplicates, and keeps a few', () => {
    let list: RecentProject[] = [];
    for (let i = 0; i < RECENT_KEPT + 3; i += 1) list = addRecent(list, entry(`P${i}`));
    list = addRecent(list, entry('P9/'));
    expect(list[0]!.folder).toBe('P9/');
    expect(list.filter((r) => r.folder.startsWith('P9'))).toHaveLength(1);
    expect(list).toHaveLength(RECENT_KEPT);
  });
});

function settings(): SettingsStore {
  return new SettingsStore(join(tempDir(), 'settings.json'));
}

function fakeMedia(): MediaService {
  return new MediaService({
    ffmpeg: { ffmpeg: 'deskcut-no-such-ffmpeg', ffprobe: 'deskcut-no-such-ffprobe' },
    cache: new MediaCache(join(tempDir(), 'cache')),
    queue: new JobQueue(1),
    emit: () => undefined,
    allowPath: () => undefined,
  });
}

describe('ProjectService', () => {
  it('creates a project folder in the root and lists it as recent', () => {
    const root = tempDir();
    const store = settings();
    const service = new ProjectService({ root: () => root, media: fakeMedia(), settings: store });
    const opened = service.create('Ep: 12', 'gaming');
    expect(opened.folder).toBe(join(root, 'Ep 12'));
    expect(readProjectFile(opened.folder).type).toBe('gaming');
    expect(service.recent().map((r) => r.name)).toEqual(['Ep: 12']);
  });

  it('renames a recent project inside its file; the folder keeps its name', () => {
    const service = new ProjectService({ root: () => tempDir(), media: fakeMedia(), settings: settings() });
    const { folder } = service.create('Ep 11', 'talking');
    const list = service.rename(folder, '  Ep. 11 — final  ');
    expect(list.map((r) => r.name)).toEqual(['Ep. 11 — final']);
    expect(readProjectFile(folder).name).toBe('Ep. 11 — final');
    expect(existsSync(folder)).toBe(true);
    expect(() => service.rename(folder, '   ')).toThrow(/name/);
    expect(() => service.rename(tempDir(), 'x')).toThrow(/Recent/);
  });

  it('removes from the list, or sends only real project folders to the bin', async () => {
    const root = tempDir();
    const store = settings();
    const service = new ProjectService({ root: () => root, media: fakeMedia(), settings: store });
    const a = service.create('A', 'other').folder;
    const b = service.create('B', 'other').folder;
    const binned: string[] = [];
    const bin = async (path: string): Promise<void> => void binned.push(path);

    expect((await service.remove(a, false, bin)).map((r) => r.name)).toEqual(['B']);
    expect(existsSync(a)).toBe(true);
    expect(binned).toEqual([]);

    expect(await service.remove(b, true, bin)).toEqual([]);
    expect(binned).toEqual([b]);
    await expect(service.remove(b, true, bin)).rejects.toThrow(/Recent/);

    // Never the projects folder itself, and never a folder without a project in it.
    const c = service.create('C', 'other');
    const list = store.get().recentProjects ?? [];
    store.update({ recentProjects: [{ ...list[0]!, folder: root }, ...list] });
    await expect(service.remove(root, true, bin)).rejects.toThrow(/no project/);
    writeProjectFile(root, c.project);
    await expect(service.remove(root, true, bin)).rejects.toThrow(/won't move/);
    expect(binned).toEqual([b]);
  });

  it('only saves into folders it created or opened', () => {
    const service = new ProjectService({ root: () => tempDir(), media: fakeMedia(), settings: settings() });
    const { folder, project } = service.create('A', 'other');
    expect(() => service.save(folder, { ...project, name: 'B' })).not.toThrow();
    expect(readProjectFile(folder).name).toBe('B');
    expect(() => service.save(tempDir(), project)).toThrow(/not opened/);
    expect(() => service.save(folder, { nonsense: true })).toThrow();
  });

  it('reopens a project, relinks moved files and reports missing ones', () => {
    const root = tempDir();
    const store = settings();
    const allowed: string[] = [];
    const media = new MediaService({
      ffmpeg: { ffmpeg: 'deskcut-no-such-ffmpeg', ffprobe: 'deskcut-no-such-ffprobe' },
      cache: new MediaCache(join(tempDir(), 'cache')),
      queue: new JobQueue(1),
      emit: (_e: MediaEvent) => undefined,
      allowPath: (p) => allowed.push(p),
    });
    const first = new ProjectService({ root: () => root, media, settings: store });
    const { folder, project } = first.create('Trip', 'event');
    // One file now sits next to the project; the other is gone.
    writeFileSync(join(folder, 'beach.mp4'), 'xx');
    const moved: MediaItem = {
      id: 'm1',
      kind: 'video',
      path: 'Z:\\gone\\beach.mp4',
      name: 'beach.mp4',
      sizeBytes: 2,
      thumbnailPath: 'Z:\\cache\\t.jpg',
    };
    const lost: MediaItem = { id: 'm2', kind: 'audio', path: 'Z:\\gone\\song.mp3', name: 'song.mp3' };
    first.save(folder, { ...project, media: [moved, lost] });

    const again = new ProjectService({ root: () => root, media, settings: store });
    const opened = again.open(join(folder, 'project.json'));
    expect(opened.missing).toEqual(['m2']);
    const relinked = opened.project.media.find((m) => m.id === 'm1')!;
    expect(relinked.path).toBe(join(folder, 'beach.mp4'));
    // A cached file that no longer exists is dropped so it gets made again.
    expect(relinked.thumbnailPath).toBeUndefined();
    expect(allowed).toContain(join(folder, 'beach.mp4'));
    expect(activeVersion(opened.project).rows).toHaveLength(3);
  });
});

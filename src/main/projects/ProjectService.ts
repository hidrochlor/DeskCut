import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { OpenedProject, RecentProject } from '@shared/ipc';
import { activeVersion, createProject } from '@shared/project/createProject';
import { loadProject } from '@shared/project/projectFile';
import { versionDuration } from '@shared/timeline/timeline';
import type { MediaItem, Project, ProjectType } from '@shared/types/project';
import type { MediaService } from '../media/MediaService';
import type { SettingsStore } from '../settings/SettingsStore';
import {
  PROJECT_FILE,
  findMovedFile,
  projectFolderOf,
  readProjectFile,
  uniqueFolder,
  writeProjectFile,
} from './projectFiles';
import { addRecent, normalise } from './recentProjects';

export interface ProjectServiceDeps {
  /** Where new projects go (the projects folder from settings). */
  root: () => string;
  media: MediaService;
  settings: SettingsStore;
}

/**
 * Creates, opens and saves project folders. Each project is a folder with project.json;
 * original media stays where it is. Only folders created or opened in this session can be
 * written to, so the UI can't be used to write files elsewhere.
 */
export class ProjectService {
  private readonly writable = new Set<string>();

  constructor(private readonly deps: ProjectServiceDeps) {}

  create(name: string, type: ProjectType): OpenedProject {
    const folder = uniqueFolder(this.deps.root(), name.trim() || 'Untitled project');
    const project = createProject(name.trim() || 'Untitled project', type);
    writeProjectFile(folder, project);
    this.writable.add(resolve(folder));
    this.deps.media.useProject([]);
    this.remember(folder, project);
    return { folder, project, missing: [] };
  }

  open(path: string): OpenedProject {
    const folder = resolve(projectFolderOf(path));
    const project = readProjectFile(folder);
    const watch = this.deps.settings.get().watchFolder;

    // Files that moved: look next to the project and in the watched folder.
    const missing = new Set<string>();
    const media: MediaItem[] = project.media.map((item) => {
      if (existsSync(item.path)) return item;
      const found = findMovedFile(item, [folder, dirname(folder), ...(watch ? [watch] : [])]);
      if (found) return { ...item, path: found };
      missing.add(item.id);
      return item;
    });

    const checked = this.deps.media.useProject(media, missing);
    const opened: Project = { ...project, media: checked };
    this.writable.add(folder);
    this.remember(folder, opened);
    return { folder, project: opened, missing: [...missing] };
  }

  save(folder: string, data: unknown): { savedAt: string } {
    const full = resolve(folder);
    if (!this.writable.has(full)) throw new Error('This project folder was not opened in DeskCut.');
    const project = loadProject(data);
    writeProjectFile(full, project);
    const savedAt = new Date().toISOString();
    this.remember(full, project, savedAt);
    return { savedAt };
  }

  /**
   * Renames a project from the Recent list: the name inside project.json changes, the folder
   * keeps its name (exports and links to it keep working).
   */
  rename(folder: string, name: string): RecentProject[] {
    const entry = this.known(folder);
    const clean = name.trim().slice(0, 120);
    if (!clean) throw new Error('A project needs a name.');
    const project = readProjectFile(entry.folder);
    writeProjectFile(entry.folder, { ...project, name: clean });
    const list = (this.deps.settings.get().recentProjects ?? []).map((r) =>
      normalise(r.folder) === normalise(entry.folder) ? { ...r, name: clean } : r,
    );
    this.deps.settings.update({ recentProjects: list });
    return this.recent();
  }

  /**
   * Takes a project off the Recent list. With `trash`, its folder (project.json and whatever
   * was saved inside, like exports) also goes to the Recycle Bin, where it can be restored.
   * Original videos elsewhere are never touched.
   */
  async remove(
    folder: string,
    trash: boolean,
    moveToTrash: (path: string) => Promise<void>,
  ): Promise<RecentProject[]> {
    const entry = this.known(folder);
    if (trash) {
      const full = resolve(entry.folder);
      const root = resolve(this.deps.root());
      const watch = this.deps.settings.get().watchFolder;
      // Only a real project folder; never the projects folder, a drive, or the watched folder.
      if (!existsSync(join(full, PROJECT_FILE)))
        throw new Error('That folder has no project in it any more.');
      if (full === root || full === dirname(full) || (watch && inside(resolve(watch), full)))
        throw new Error("DeskCut won't move this folder. Delete it yourself if you're sure.");
      await moveToTrash(full);
      this.writable.delete(full);
    }
    const list = (this.deps.settings.get().recentProjects ?? []).filter(
      (r) => normalise(r.folder) !== normalise(entry.folder),
    );
    this.deps.settings.update({ recentProjects: list });
    return this.recent();
  }

  /** Only folders on the Recent list can be renamed or removed from the Start screen. */
  private known(folder: string): RecentProject {
    const entry = (this.deps.settings.get().recentProjects ?? []).find(
      (r) => normalise(r.folder) === normalise(folder),
    );
    if (!entry) throw new Error('That project is not in the Recent list.');
    return entry;
  }

  /** Recent projects whose folders still exist. */
  recent(): RecentProject[] {
    return (this.deps.settings.get().recentProjects ?? []).filter((r) => existsSync(r.folder));
  }

  private remember(folder: string, project: Project, updatedAt = new Date().toISOString()): void {
    const entry: RecentProject = {
      folder,
      name: project.name,
      type: project.type,
      durationSec: versionDuration(activeVersion(project)),
      updatedAt,
    };
    const list = addRecent(this.deps.settings.get().recentProjects ?? [], entry);
    this.deps.settings.update({ recentProjects: list });
  }
}

/** Whether `child` is `parent` or inside it (case and slash direction ignored). */
function inside(child: string, parent: string): boolean {
  const a = normalise(child).replace(/\\/g, '/');
  const b = normalise(parent).replace(/\\/g, '/');
  return a === b || a.startsWith(`${b}/`);
}

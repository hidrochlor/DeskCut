import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { OpenedProject, RecentProject } from '@shared/ipc';
import { activeVersion, createProject } from '@shared/project/createProject';
import { loadProject } from '@shared/project/projectFile';
import { versionDuration } from '@shared/timeline/timeline';
import type { MediaItem, Project, ProjectType } from '@shared/types/project';
import type { MediaService } from '../media/MediaService';
import type { SettingsStore } from '../settings/SettingsStore';
import {
  findMovedFile,
  projectFolderOf,
  readProjectFile,
  uniqueFolder,
  writeProjectFile,
} from './projectFiles';
import { addRecent } from './recentProjects';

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

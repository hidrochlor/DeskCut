import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
  copyFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { loadProject } from '@shared/project/projectFile';
import type { MediaItem, Project } from '@shared/types/project';
import { boardToMarkdown, isEmptyBoard } from '@shared/board/board';

export const PROJECT_FILE = 'project.json';
const BACKUP_FILE = 'project.json.bak';
const MAX_NAME = 80;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A project name made safe as a folder name on Windows, macOS and Linux. */
export function safeFolderName(name: string): string {
  let safe = name
    .replace(/[<>:"/\\|?*]/g, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, MAX_NAME)
    .trim();
  if (!safe) safe = 'Untitled project';
  if (WINDOWS_RESERVED.test(safe)) safe = `${safe}_`;
  return safe;
}

/** `root/name`, or `root/name (2)`, `root/name (3)`… if that folder already exists. */
export function uniqueFolder(root: string, name: string): string {
  const base = safeFolderName(name);
  for (let n = 1; ; n += 1) {
    const folder = join(root, n === 1 ? base : `${base} (${n})`);
    if (!existsSync(folder)) return folder;
  }
}

/** Accepts a project folder or the project.json inside it; returns the folder. */
export function projectFolderOf(path: string): string {
  return basename(path).toLowerCase() === PROJECT_FILE ? dirname(path) : path;
}

export function readProjectFile(folder: string): Project {
  const file = join(folder, PROJECT_FILE);
  if (!existsSync(file)) throw new Error('No DeskCut project in this folder (project.json is missing).');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error('project.json is damaged and could not be read.');
  }
  return loadProject(raw);
}

/**
 * Writes project.json without ever leaving a half-written file: write to a temporary file,
 * keep the previous version as project.json.bak, then swap the new file in.
 */
export function writeProjectFile(folder: string, project: Project): void {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, PROJECT_FILE);
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(project, null, 2));
  if (existsSync(file)) copyFileSync(file, join(folder, BACKUP_FILE));
  renameSync(temp, file);
  writeEditMd(folder, project);
}

export const EDIT_MD = 'edit.md';

/**
 * Writes the board out as edit.md next to project.json, for the AI and for you to read. It is
 * never read back (the board in project.json is the source); a failed write never stops a save.
 */
function writeEditMd(folder: string, project: Project): void {
  if (isEmptyBoard(project.board)) return;
  try {
    writeFileSync(join(folder, EDIT_MD), boardToMarkdown(project));
  } catch (error) {
    console.error('Could not write edit.md', error);
  }
}

export function fileSize(path: string): number | null {
  try {
    const st = statSync(path);
    return st.isFile() ? st.size : null;
  } catch {
    return null;
  }
}

/**
 * Looks for a file that moved: same name (and same size, when known) in one of the given folders.
 * Covers the common cases: the project folder was moved together with its media,
 * or the file sits in the watched folder.
 */
export function findMovedFile(item: MediaItem, folders: readonly string[]): string | null {
  const name = basename(item.path.replace(/\\/g, '/'));
  for (const folder of new Set(folders)) {
    const candidate = join(folder, name);
    const size = fileSize(candidate);
    if (size !== null && (item.sizeBytes === undefined || item.sizeBytes === size)) return candidate;
  }
  return null;
}

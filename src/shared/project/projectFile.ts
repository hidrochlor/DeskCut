import { createId } from '../id';
import { parseMotionSpec } from '../motion/parseMotionSpec';
import { isRecord, MigrationError, runMigrations, type Migration } from '../schema/migrations';
import { validOverrides } from '../style/brandKit';
import { cleanBoard, isEmptyBoard } from '../board/board';
import { PROJECT_SCHEMA_VERSION, type Project } from '../types/project';

/**
 * Upgrade steps for the project file. Add new steps at the end.
 * v0 = files from before versioning; they may miss fields that v1 requires.
 */
export const projectMigrations: readonly Migration[] = [
  {
    from: 0,
    to: 1,
    note: 'Add schemaVersion and fill in fields that early files may miss.',
    up: (data) => {
      const versions = Array.isArray(data['versions']) ? data['versions'] : [];
      const first = versions.find(isRecord);
      return {
        id: createId('prj'),
        name: 'Untitled project',
        type: 'other',
        createdAt: new Date(0).toISOString(),
        settings: { width: 1920, height: 1080, fps: 30 },
        media: [],
        ...data,
        versions,
        activeVersionId:
          typeof data['activeVersionId'] === 'string' ? data['activeVersionId'] : (first?.['id'] ?? ''),
      };
    },
  },
];

/** Opens a project file from any older format. Unknown fields are kept. */
export function loadProject(raw: unknown): Project {
  const data = runMigrations(raw, projectMigrations, PROJECT_SCHEMA_VERSION);
  assertProjectShape(data);
  // This video's style (v6) is optional; anything broken in it is dropped, not fatal.
  if ('style' in data) {
    const style = validOverrides(data['style']);
    if (Object.keys(style).length > 0) data.style = style;
    else delete data.style;
  }
  // The board (P10) is optional; anything broken in it is dropped, not fatal.
  if ('board' in data) {
    const board = cleanBoard(data['board']);
    if (isEmptyBoard(board)) delete data['board'];
    else data['board'] = board;
  }
  cleanMotions(data);
  return data;
}

/** Motions made by an AI app are data from outside: keep only what reads as a valid spec. */
function cleanMotions(data: Record<string, unknown>): void {
  if (!Array.isArray(data['versions'])) return;
  for (const version of data['versions']) {
    if (!isRecord(version) || !Array.isArray(version['transitions'])) continue;
    version['transitions'] = version['transitions'].map((t: unknown) => {
      if (!isRecord(t) || !('motion' in t)) return t;
      const { motion, ...rest } = t;
      const parsed = parseMotionSpec(motion).spec;
      return parsed ? { ...rest, motion: parsed } : rest;
    });
  }
}

function assertProjectShape(
  data: Record<string, unknown>,
): asserts data is Project & Record<string, unknown> {
  const problems: string[] = [];
  if (typeof data['id'] !== 'string') problems.push('id');
  if (typeof data['name'] !== 'string') problems.push('name');
  if (!Array.isArray(data['versions']) || data['versions'].length === 0) problems.push('versions');
  if (!Array.isArray(data['media'])) problems.push('media');
  if (!isRecord(data['settings'])) problems.push('settings');
  if (problems.length > 0) {
    throw new MigrationError(`Project file is missing or has broken fields: ${problems.join(', ')}.`);
  }
}

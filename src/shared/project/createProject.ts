import { createId } from '../id';
import {
  PROJECT_SCHEMA_VERSION,
  type AspectRatio,
  type Project,
  type ProjectType,
  type Row,
  type RowKind,
  type Version,
} from '../types/project';

export function createRow(kind: RowKind, name: string): Row {
  return { id: createId('row'), kind, name, hidden: false, locked: false, clips: [] };
}

/**
 * The rows a new version starts with: one empty picture row. Text and sound rows appear when
 * the first text or sound is added (EditOps.addMedia, StyleOps.addTextAtPlayhead), and more
 * rows come from Layers.
 */
export function defaultRows(): Row[] {
  return [createRow('video', 'Video 1')];
}

export function createVersion(name: string, aspect: AspectRatio = '16:9'): Version {
  return { id: createId('ver'), name, aspect, rows: defaultRows(), transitions: [] };
}

export function createProject(name: string, type: ProjectType = 'other'): Project {
  const version = createVersion('Full cut');
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    id: createId('prj'),
    name,
    type,
    createdAt: new Date().toISOString(),
    settings: { width: 1920, height: 1080, fps: 30 },
    media: [],
    versions: [version],
    activeVersionId: version.id,
  };
}

export function activeVersion(project: Project): Version {
  const found = project.versions.find((v) => v.id === project.activeVersionId) ?? project.versions[0];
  if (!found) {
    throw new Error('Project has no versions.');
  }
  return found;
}

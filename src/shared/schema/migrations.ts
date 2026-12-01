/**
 * Keeps old saved files working.
 *
 * Every saved file carries a `schemaVersion`. When the shape changes, add a step here
 * (`from: n, to: n + 1`). Loading runs every step in order, so a file from any older
 * version still opens. Never edit an old step; add a new one.
 *
 * Steps receive and return plain objects and must keep fields they don't know about,
 * so files written by a newer version lose nothing when an older step touches them.
 */

export type RawData = Record<string, unknown>;

export interface Migration {
  from: number;
  to: number;
  /** Short note on what changed, shown in logs. */
  note: string;
  up(data: RawData): RawData;
}

export class MigrationError extends Error {
  override name = 'MigrationError';
}

export function isRecord(value: unknown): value is RawData {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Files saved before versioning existed count as version 0. */
export function readSchemaVersion(data: RawData): number {
  const v = data['schemaVersion'];
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : 0;
}

export function runMigrations(raw: unknown, migrations: readonly Migration[], current: number): RawData {
  if (!isRecord(raw)) {
    throw new MigrationError('The file is not a DeskCut file (expected an object).');
  }
  let data: RawData = { ...raw };
  let version = readSchemaVersion(data);

  if (version > current) {
    throw new MigrationError(
      `This file was saved by a newer DeskCut (format ${version}). Update the app to open it.`,
    );
  }

  while (version < current) {
    const step = migrations.find((m) => m.from === version);
    if (!step) {
      throw new MigrationError(`No upgrade step from format ${version}.`);
    }
    if (step.to !== version + 1) {
      throw new MigrationError(`Upgrade step ${step.from}→${step.to} must move exactly one version.`);
    }
    data = { ...step.up(data), schemaVersion: step.to };
    version = step.to;
  }
  return data;
}

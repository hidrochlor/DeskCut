import { round, stamp } from '@shared/mcp/describe';
import { clipEnd, sortClips, versionDuration } from '@shared/timeline/timeline';
import type { Project, Version } from '@shared/types/project';
import { runProcess } from '../ffmpeg/runProcess';

export interface SceneChange {
  at: number;
  label: string;
  /** How different the picture is from the one before, 0..1. */
  score: number;
  file: string;
}

export interface ScenePart {
  path: string;
  file: string;
  /** Seconds in the file. */
  fileFrom: number;
  length: number;
  /** Where fileFrom sits on the timeline. */
  timelineAt: number;
}

const MAX_RESULTS = 200;

/** The parts of picture clips (visible rows) inside a time range, read from editing copies when possible. */
export function sceneParts(project: Project, version: Version, from = 0, to?: number): ScenePart[] {
  const end = Math.min(to ?? versionDuration(version), versionDuration(version));
  const media = new Map(project.media.map((m) => [m.id, m]));
  const parts: ScenePart[] = [];
  for (const row of version.rows) {
    if (row.kind !== 'video' || row.hidden) continue;
    for (const clip of sortClips(row.clips)) {
      const item = clip.mediaId ? media.get(clip.mediaId) : undefined;
      if (!item || item.kind !== 'video') continue;
      const a = Math.max(from, clip.startSec);
      const b = Math.min(end, clipEnd(clip));
      if (b - a < 0.2) continue;
      parts.push({
        path: item.proxyPath ?? item.path,
        file: item.name ?? item.id,
        fileFrom: clip.inSec + (a - clip.startSec),
        length: b - a,
        timelineAt: a,
      });
    }
  }
  return parts;
}

/** Parses FFmpeg showinfo/metadata lines into (time in part, score) pairs. */
export function parseSceneOutput(text: string): Array<{ t: number; score: number }> {
  const found: Array<{ t: number; score: number }> = [];
  let pending: number | null = null;
  for (const line of text.split('\n')) {
    const time = /pts_time:([\d.]+)/.exec(line);
    if (time) pending = Number(time[1]);
    const score = /lavfi\.scene_score=([\d.]+)/.exec(line);
    if (score && pending !== null) {
      found.push({ t: pending, score: Number(score[1]) });
      pending = null;
    }
  }
  return found;
}

/** Finds big picture changes by running FFmpeg's scene detection over each part. */
export async function findSceneChanges(
  ffmpeg: string,
  parts: readonly ScenePart[],
  sensitivity: number,
  signal?: AbortSignal,
): Promise<SceneChange[]> {
  const changes: SceneChange[] = [];
  for (const part of parts) {
    let output = '';
    await runProcess(
      ffmpeg,
      [
        '-hide_banner',
        '-nostdin',
        '-ss',
        String(round(part.fileFrom, 3)),
        '-t',
        String(round(part.length, 3)),
        '-i',
        part.path,
        '-an',
        '-vf',
        `scale=320:-2,select='gt(scene,${sensitivity})',metadata=print`,
        '-f',
        'null',
        '-',
      ],
      { signal, onStderr: (t) => (output += t) },
    );
    for (const { t, score } of parseSceneOutput(output)) {
      const at = part.timelineAt + t;
      changes.push({ at: round(at), label: stamp(at), score: round(score), file: part.file });
    }
    if (changes.length >= MAX_RESULTS) break;
  }
  return changes.sort((a, b) => a.at - b.at).slice(0, MAX_RESULTS);
}

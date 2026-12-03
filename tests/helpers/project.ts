import { createProject, createRow } from '@shared/project/createProject';
import type { MediaItem, Project, Version } from '@shared/types/project';

/** A 10-second 1920×1080 video with sound, a 30-second song and a still image. */
export const MEDIA: MediaItem[] = [
  {
    id: 'm-video',
    path: '/clips/game.mp4',
    kind: 'video',
    name: 'game.mp4',
    durationSec: 10,
    info: {
      durationSec: 10,
      width: 1920,
      height: 1080,
      fps: 60,
      hasVideo: true,
      hasAudio: true,
      variableFrameRate: false,
      rotation: 0,
    },
  },
  {
    id: 'm-cam',
    path: '/clips/cam.mp4',
    kind: 'video',
    name: 'cam.mp4',
    durationSec: 10,
    info: {
      durationSec: 10,
      width: 1080,
      height: 1920,
      fps: 30,
      hasVideo: true,
      hasAudio: false,
      variableFrameRate: false,
      rotation: 0,
    },
  },
  { id: 'm-song', path: '/music/song.mp3', kind: 'audio', name: 'song.mp3', durationSec: 30 },
  { id: 'm-logo', path: '/img/logo.png', kind: 'image', name: 'logo.png' },
];

/** New project with the test media and default rows (Text, Video 1, Sound 1). */
export function projectWithMedia(): Project {
  return { ...withClassicRows(createProject('Test')), media: MEDIA.map((m) => ({ ...m })) };
}

export function rowId(version: Version, name: string): string {
  const row = version.rows.find((r) => r.name === name);
  if (!row) throw new Error(`No row named ${name}`);
  return row.id;
}

/** Gives every version the rows new projects used to start with (Text, Video 1, Sound 1); tests are written against them. */
export function withClassicRows(project: Project): Project {
  return {
    ...project,
    versions: project.versions.map((v) => ({
      ...v,
      rows: [createRow('text', 'Text'), createRow('video', 'Video 1'), createRow('sound', 'Sound 1')],
    })),
  };
}

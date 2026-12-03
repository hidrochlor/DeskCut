import type { MediaKind } from '../types/project';

/** File types DeskCut imports. Add extensions here; everything else is skipped with a reason. */
const EXTENSIONS: Record<MediaKind, readonly string[]> = {
  video: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mts', 'm2ts', '3gp', 'flv', 'wmv'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma'],
  image: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'heic', 'heif'],
};

export function extensionOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** The kind guessed from the extension; the probe result has the final word for video vs audio. */
export function kindFromExtension(path: string): MediaKind | null {
  const ext = extensionOf(path);
  for (const [kind, list] of Object.entries(EXTENSIONS) as Array<[MediaKind, readonly string[]]>) {
    if (list.includes(ext)) return kind;
  }
  return null;
}

/** Photo types the preview can't show (phone HEIC/HEIF): they get a JPG copy when imported. */
const NEEDS_PHOTO_COPY: readonly string[] = ['heic', 'heif'];

export function needsPhotoCopy(path: string): boolean {
  return NEEDS_PHOTO_COPY.includes(extensionOf(path));
}

export function isSupportedFile(path: string): boolean {
  return kindFromExtension(path) !== null;
}

/** For the system file picker. */
export const PICKER_FILTERS = [
  {
    name: 'Videos, audio and images',
    extensions: [...EXTENSIONS.video, ...EXTENSIONS.audio, ...EXTENSIONS.image],
  },
  { name: 'Videos', extensions: [...EXTENSIONS.video] },
  { name: 'Audio', extensions: [...EXTENSIONS.audio] },
  { name: 'Images', extensions: [...EXTENSIONS.image] },
];

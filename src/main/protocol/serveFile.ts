import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { extensionOf } from '@shared/media/fileTypes';

const CONTENT_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  json: 'application/json',
};

export function contentTypeFor(path: string): string {
  return CONTENT_TYPES[extensionOf(path)] ?? 'application/octet-stream';
}

export interface RangePlan {
  status: 200 | 206 | 416;
  /** Inclusive byte range to send. */
  start: number;
  end: number;
}

/**
 * Works out which bytes to send. Video players ask for parts of a file ("bytes=1000-")
 * so they can jump around without downloading everything; that's what makes seeking work.
 */
export function planRange(size: number, header: string | null): RangePlan {
  if (!header) return { status: 200, start: 0, end: Math.max(0, size - 1) };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === '' && match[2] === ''))
    return { status: 200, start: 0, end: Math.max(0, size - 1) };

  let start: number;
  let end: number;
  if (match[1] === '') {
    // "bytes=-500" = the last 500 bytes
    const suffix = Number(match[2]);
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start >= size || start > end) return { status: 416, start: 0, end: 0 };
  return { status: 206, start, end };
}

/** A web Response for a local file, honouring Range requests. */
export async function fileResponse(path: string, rangeHeader: string | null): Promise<Response> {
  const { size } = await stat(path);
  const plan = planRange(size, rangeHeader);
  const headers = new Headers({ 'Content-Type': contentTypeFor(path), 'Accept-Ranges': 'bytes' });

  if (plan.status === 416) {
    headers.set('Content-Range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set('Content-Length', String(size === 0 ? 0 : plan.end - plan.start + 1));
  if (plan.status === 206) headers.set('Content-Range', `bytes ${plan.start}-${plan.end}/${size}`);
  if (size === 0) return new Response(null, { status: 200, headers });

  const stream = Readable.toWeb(
    createReadStream(path, { start: plan.start, end: plan.end }),
  ) as ReadableStream;
  return new Response(stream, { status: plan.status, headers });
}

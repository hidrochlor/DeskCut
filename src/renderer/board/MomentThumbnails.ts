import { mediaUrl } from '@shared/media/mediaUrl';
import { activeVersion } from '@shared/project/createProject';
import { frameAt } from '@shared/timeline/frameAt';
import { h } from '../core/dom';
import type { AppContext } from '../state/AppContext';

const WIDTH = 240;
const HEIGHT = 135;
const TIMEOUT_MS = 4000;

/**
 * Small pictures of the timeline at a moment, for the must-keep tiles. One hidden video reads
 * the frames one at a time (editing copies where there are any); each is read once and kept.
 */
export class MomentThumbnails {
  private readonly frames = new Map<string, Promise<HTMLCanvasElement | null>>();
  private queue: Promise<unknown> = Promise.resolve();
  private video: HTMLVideoElement | null = null;

  constructor(private readonly ctx: AppContext) {}

  /** A new element showing the top picture at `t`, or null when there is none. */
  at(t: number): HTMLElement | null {
    const { project } = this.ctx.store.get();
    const layer = frameAt(activeVersion(project), project.media, t)
      .pictures.filter((l) => l.media?.kind === 'video' || l.media?.kind === 'image')
      .at(-1);
    const media = layer?.media;
    if (!layer || !media) return null;
    if (media.kind === 'image') {
      return h('img', {
        class: 'dc-board__thumb',
        attrs: { src: mediaUrl(media.thumbnailPath ?? media.path), alt: '' },
      });
    }
    const canvas = h('canvas', { class: 'dc-board__thumb', attrs: { width: WIDTH, height: HEIGHT } });
    void this.frame(mediaUrl(media.proxyPath ?? media.path), layer.sourceSec).then((source) => {
      if (source) canvas.getContext('2d')?.drawImage(source, 0, 0);
    });
    return canvas;
  }

  destroy(): void {
    this.video?.removeAttribute('src');
    this.video = null;
    this.frames.clear();
  }

  private frame(url: string, sec: number): Promise<HTMLCanvasElement | null> {
    const key = `${url}@${sec.toFixed(1)}`;
    let found = this.frames.get(key);
    if (!found) {
      found = this.queue.then(() => this.read(url, sec));
      this.queue = found;
      this.frames.set(key, found);
      // A frame that couldn't be read is tried again next time.
      void found.then((canvas) => canvas ?? this.frames.delete(key));
    }
    return found;
  }

  private async read(url: string, sec: number): Promise<HTMLCanvasElement | null> {
    const video = (this.video ??= h('video', { attrs: { preload: 'auto', muted: true } }));
    if (video.getAttribute('src') !== url) {
      const loaded = once(video, 'loadeddata');
      video.setAttribute('src', url);
      if (!(await loaded)) return null;
    }
    const seeked = once(video, 'seeked');
    video.currentTime = sec;
    if (!(await seeked)) return null;
    const canvas = h('canvas', { attrs: { width: WIDTH, height: HEIGHT } });
    // Fill the tile, cropping what doesn't fit.
    const width = video.videoWidth || WIDTH;
    const height = video.videoHeight || HEIGHT;
    const scale = Math.max(WIDTH / width, HEIGHT / height);
    canvas
      .getContext('2d')
      ?.drawImage(
        video,
        (WIDTH - width * scale) / 2,
        (HEIGHT - height * scale) / 2,
        width * scale,
        height * scale,
      );
    return canvas;
  }
}

/** True when the event comes, false on an error or after a few seconds. */
function once(target: HTMLVideoElement, event: string): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean): void => {
      clearTimeout(timer);
      target.removeEventListener(event, good);
      target.removeEventListener('error', bad);
      resolve(ok);
    };
    const good = (): void => done(true);
    const bad = (): void => done(false);
    const timer = setTimeout(bad, TIMEOUT_MS);
    target.addEventListener(event, good);
    target.addEventListener('error', bad);
  });
}

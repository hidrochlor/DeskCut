import type { DeskCutApi } from '@shared/ipc';
import type { Style } from '@shared/style/brandKit';
import { textImageKey, textSpec, type TextImageSpec } from '@shared/style/textImage';
import type { AspectRatio, Clip, Project, Version } from '@shared/types/project';
import { activeVersion } from '@shared/project/createProject';
import type { Store } from '../core/Store';
import type { AppState } from '../state/AppState';
import type { StyleOps } from '../state/StyleOps';
import { drawText } from '../text/drawText';
import type { Box } from '@shared/timeline/geometry';

/** A drawn text picture and where its text sits in the frame (fractions of the frame, 0..1). */
export interface PaintedText {
  png: Blob;
  box: Box | null;
}

/** Turns a drawing request into a picture; replaced in tests (jsdom has no canvas). */
export type TextPainter = (spec: TextImageSpec) => Promise<PaintedText | null>;

/** How many drawn pictures stay in memory for the preview. */
const KEEP = 60;

/**
 * Draws text clips as transparent pictures, once per look (see shared/style/textImage.ts).
 * The preview shows them from memory; the same picture is handed to the main process so the
 * export and the AI's still frames use exactly what the preview showed.
 */
export class TextImages {
  private readonly urls = new Map<string, string>();
  /** Where the text sits in each drawing, for dragging it on the frame. */
  private readonly boxes = new Map<string, Box>();
  private readonly pending = new Map<string, Promise<string | null>>();
  private readonly stored = new Set<string>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly api: DeskCutApi | undefined,
    private readonly painter: TextPainter | null = canvasPainter(),
  ) {}

  /** Whether text can be drawn here at all (not in plain test environments). */
  get available(): boolean {
    return this.painter !== null;
  }

  /** Called whenever a new picture is ready, so the preview can show it. */
  onDrawn(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The picture for this clip if it's drawn; otherwise starts drawing it and returns null. */
  url(clip: Clip, style: Style, project: Project, aspect: AspectRatio): string | null {
    const spec = textSpec(clip, style, project.settings, aspect);
    const key = textImageKey(spec);
    const url = this.urls.get(key);
    if (url) return url;
    void this.draw(key, spec).then((done) => done && this.listeners.forEach((l) => l()));
    return null;
  }

  /** Where this clip's text sits in the frame (before it is moved), once it has been drawn. */
  box(clip: Clip, style: Style, project: Project, aspect: AspectRatio): Box | null {
    return this.boxes.get(textImageKey(textSpec(clip, style, project.settings, aspect))) ?? null;
  }

  /**
   * Makes sure every text clip of a version is drawn and saved where the main process can
   * find it. Call before exporting.
   */
  async ensure(project: Project, version: Version, style: Style, aspect: AspectRatio): Promise<void> {
    const work: Array<Promise<unknown>> = [];
    for (const row of version.rows) {
      if (row.kind !== 'text' || row.hidden) continue;
      for (const clip of row.clips) {
        if (clip.text === undefined) continue;
        const spec = textSpec(clip, style, project.settings, aspect);
        work.push(this.draw(textImageKey(spec), spec));
      }
    }
    await Promise.all(work);
  }

  /**
   * Keeps every text clip of the open version drawn and saved, shortly after each change, so
   * the AI's still frames include text the preview hasn't shown yet.
   */
  follow(store: Store<AppState>, style: StyleOps, delayMs = 600): () => void {
    if (!this.painter || !this.api?.text) return () => undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = store.select(
      (s) => [
        s.project.versions,
        s.project.activeVersionId,
        s.project.style,
        s.project.settings,
        s.settings?.brandKit,
      ],
      () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          const state = store.get();
          if (state.session.screen !== 'editor') return;
          const version = activeVersion(state.project);
          void this.ensure(state.project, version, style.style(state), version.aspect).catch(() => undefined);
        }, delayMs);
      },
      (a, b) => a.every((v, i) => v === b[i]),
    );
    return () => {
      stop();
      if (timer) clearTimeout(timer);
    };
  }

  dispose(): void {
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
  }

  private draw(key: string, spec: TextImageSpec): Promise<string | null> {
    const ready = this.urls.get(key);
    if (ready && (this.stored.has(key) || !this.api?.text)) return Promise.resolve(ready);
    const running = this.pending.get(key);
    if (running) return running;
    const job = this.paint(key, spec).finally(() => this.pending.delete(key));
    this.pending.set(key, job);
    return job;
  }

  private async paint(key: string, spec: TextImageSpec): Promise<string | null> {
    if (!this.painter) return null;
    const painted = await this.painter(spec);
    if (!painted) return null;
    const blob = painted.png;
    if (painted.box) this.boxes.set(key, painted.box);
    if (!this.urls.has(key)) {
      this.urls.set(key, URL.createObjectURL(blob));
      this.trim();
    }
    if (this.api?.text && !this.stored.has(key)) {
      await this.api.text.store(key, new Uint8Array(await blob.arrayBuffer()), painted.box ?? undefined);
      this.stored.add(key);
    }
    return this.urls.get(key) ?? null;
  }

  private trim(): void {
    while (this.urls.size > KEEP) {
      const [oldest, url] = this.urls.entries().next().value as [string, string];
      URL.revokeObjectURL(url);
      this.urls.delete(oldest);
      this.boxes.delete(oldest);
    }
  }
}

/** Draws with a real canvas after the fonts have loaded; null where there's no canvas. */
function canvasPainter(): TextPainter | null {
  if (typeof document === 'undefined' || !('fonts' in document)) return null;
  return async (spec) => {
    const fonts = [...new Set([spec.style.headingFont, spec.style.bodyFont])];
    await Promise.all(fonts.map((f) => document.fonts.load(`700 40px "${f}"`).catch(() => [])));
    const canvas = document.createElement('canvas');
    canvas.width = spec.width;
    canvas.height = spec.height;
    const g = canvas.getContext('2d');
    if (!g) return null;
    const at = drawText(g, spec);
    const box: Box = {
      left: at.x / spec.width,
      top: at.y / spec.height,
      width: at.width / spec.width,
      height: at.height / spec.height,
    };
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return png ? { png, box } : null;
  };
}

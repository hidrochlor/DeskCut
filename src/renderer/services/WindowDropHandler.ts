import type { Actions } from '../state/actions';
import type { MediaBridge } from './MediaBridge';

/**
 * Lets the user drop files anywhere on the window. Also stops the browser default,
 * which would open the dropped file and replace the app.
 */
export class WindowDropHandler {
  private depth = 0;
  private readonly cleanups: Array<() => void> = [];

  constructor(
    private readonly actions: Actions,
    private readonly media: MediaBridge,
    /** On the Start screen dropped files wait until the project is created. */
    private readonly holdFiles: () => boolean = () => false,
  ) {}

  start(target: Window = window): void {
    const on = <K extends keyof WindowEventMap>(type: K, handler: (e: WindowEventMap[K]) => void): void => {
      target.addEventListener(type, handler);
      this.cleanups.push(() => target.removeEventListener(type, handler));
    };

    on('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      this.depth += 1;
      this.actions.setDropActive(true);
    });
    on('dragover', (e) => {
      // Drags inside the app (a file from the Media panel onto the timeline) are handled where they land.
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    on('dragleave', (e) => {
      if (!hasFiles(e)) return;
      this.depth = Math.max(0, this.depth - 1);
      if (this.depth === 0) this.actions.setDropActive(false);
    });
    on('drop', (e) => {
      // Something in the app (a board reference) may have taken the files already.
      const taken = e.defaultPrevented;
      e.preventDefault();
      this.depth = 0;
      this.actions.setDropActive(false);
      if (taken) return;
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length > 0 && this.holdFiles()) {
        this.actions.addPending(this.media.pathsOf(files));
      } else if (files.length > 0) {
        this.actions.openPanel('media');
        void this.media.importFiles(files).catch((error: unknown) => console.error('Import failed', error));
      }
    });
  }

  stop(): void {
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }
}

function hasFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

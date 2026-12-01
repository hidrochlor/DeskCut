import { readdirSync, watch, type FSWatcher } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isSupportedFile } from '@shared/media/fileTypes';
import { StableFileWaiter, type FileStat } from './StableFileWaiter';

/**
 * Watches one folder (any source: phone sync, OBS, camera card, screen recorder)
 * and reports new media files once they've finished being written.
 * Files already in the folder when watching starts are left alone.
 */
export class FolderWatcher {
  private watcher: FSWatcher | null = null;
  private folder: string | null = null;
  private seen = new Set<string>();
  private controller: AbortController | null = null;

  constructor(
    private readonly onNewFile: (path: string) => void,
    private readonly waiter = new StableFileWaiter(statOrNull),
  ) {}

  get watching(): string | null {
    return this.folder;
  }

  start(folder: string): void {
    this.stop();
    this.folder = folder;
    this.controller = new AbortController();
    this.seen = new Set(safeList(folder));
    this.watcher = watch(folder, { persistent: false }, (_event, name) => {
      if (name) void this.consider(join(folder, name.toString()));
    });
    this.watcher.on('error', () => this.stop());
  }

  stop(): void {
    this.controller?.abort();
    this.controller = null;
    this.watcher?.close();
    this.watcher = null;
    this.folder = null;
  }

  private async consider(path: string): Promise<void> {
    const name = path.split(/[\\/]/).pop() ?? path;
    if (this.seen.has(name) || !isSupportedFile(path)) return;
    this.seen.add(name);
    const ready = await this.waiter.wait(path, this.controller?.signal);
    if (ready) this.onNewFile(path);
    else this.seen.delete(name); // try again if it shows up later
  }
}

async function statOrNull(path: string): Promise<FileStat | null> {
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

function safeList(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

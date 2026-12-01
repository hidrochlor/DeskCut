export interface FileStat {
  size: number;
  isFile(): boolean;
}

export type StatFn = (path: string) => Promise<FileStat | null>;
export type Sleep = (ms: number) => Promise<void>;

export interface StableFileOptions {
  /** How often to check the size. */
  intervalMs?: number;
  /** How many checks in a row the size must stay the same. */
  stableChecks?: number;
  /** Give up after this long (a recording that never finishes). */
  timeoutMs?: number;
}

/**
 * Waits until a file stops growing. A recording app writes the file while it records;
 * importing it half-written would give a broken clip.
 */
export class StableFileWaiter {
  private readonly intervalMs: number;
  private readonly stableChecks: number;
  private readonly timeoutMs: number;

  constructor(
    private readonly statFile: StatFn,
    options: StableFileOptions = {},
    private readonly sleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.intervalMs = options.intervalMs ?? 1000;
    this.stableChecks = options.stableChecks ?? 2;
    this.timeoutMs = options.timeoutMs ?? 6 * 60 * 60 * 1000;
  }

  /** Resolves true once the file is stable and not empty, false if it vanished or timed out. */
  async wait(path: string, signal?: AbortSignal): Promise<boolean> {
    let lastSize = -1;
    let sameCount = 0;
    let waited = 0;
    while (waited <= this.timeoutMs) {
      if (signal?.aborted) return false;
      const st = await this.statFile(path);
      if (!st || !st.isFile()) return false;
      if (st.size > 0 && st.size === lastSize) {
        sameCount += 1;
        if (sameCount >= this.stableChecks) return true;
      } else {
        sameCount = 0;
        lastSize = st.size;
      }
      await this.sleep(this.intervalMs);
      waited += this.intervalMs;
    }
    return false;
  }
}

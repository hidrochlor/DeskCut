/**
 * Runs heavy work (FFmpeg) one job at a time so the laptop stays responsive.
 * Lower priority numbers run first; equal priorities run in the order they were added.
 */

export interface QueueJob<T> {
  id: string;
  /** 0 = most urgent. */
  priority: number;
  run(signal: AbortSignal): Promise<T>;
}

interface Entry {
  job: QueueJob<unknown>;
  order: number;
  controller: AbortController;
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

export class JobQueue {
  private readonly waiting: Entry[] = [];
  private readonly running = new Map<string, Entry>();
  private order = 0;

  constructor(private readonly concurrency = 1) {}

  get pending(): number {
    return this.waiting.length + this.running.size;
  }

  add<T>(job: QueueJob<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({
        job: job as QueueJob<unknown>,
        order: this.order++,
        controller: new AbortController(),
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      this.waiting.sort((a, b) => a.job.priority - b.job.priority || a.order - b.order);
      this.next();
    });
  }

  /** Cancels a waiting or running job. Its promise rejects. */
  cancel(id: string): void {
    const index = this.waiting.findIndex((e) => e.job.id === id);
    if (index >= 0) {
      const [entry] = this.waiting.splice(index, 1);
      entry?.reject(new Error('Cancelled.'));
      return;
    }
    this.running.get(id)?.controller.abort();
  }

  cancelAll(): void {
    for (const entry of this.waiting.splice(0)) entry.reject(new Error('Cancelled.'));
    for (const entry of this.running.values()) entry.controller.abort();
  }

  private next(): void {
    while (this.running.size < this.concurrency && this.waiting.length > 0) {
      const entry = this.waiting.shift();
      if (!entry) return;
      this.running.set(entry.job.id, entry);
      entry.job
        .run(entry.controller.signal)
        .then(entry.resolve, entry.reject)
        .finally(() => {
          this.running.delete(entry.job.id);
          this.next();
        });
    }
  }
}

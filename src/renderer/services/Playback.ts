import { activeVersion } from '@shared/project/createProject';
import { versionDuration } from '@shared/timeline/timeline';
import type { Store } from '../core/Store';
import type { Actions } from '../state/actions';
import type { AppState } from '../state/AppState';

export interface Clock {
  now(): number;
  request(callback: () => void): number;
  cancel(handle: number): void;
}

const browserClock: Clock = {
  now: () => performance.now(),
  request: (cb) => requestAnimationFrame(() => cb()),
  cancel: (h) => cancelAnimationFrame(h),
};

/**
 * The master clock: moves the playhead while playing. The preview follows the playhead,
 * so picture and sound stay in step with one source of time.
 */
export class Playback {
  private handle: number | null = null;
  private anchorWall = 0;
  private anchorTime = 0;
  private stop: Array<() => void> = [];

  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
    private readonly clock: Clock = browserClock,
  ) {}

  start(): () => void {
    this.stop.push(
      this.store.select(
        (s) => s.editor.playing,
        (playing) => (playing ? this.begin() : this.halt()),
      ),
      this.store.select(
        (s) => s.editor.rate,
        () => this.reanchor(),
      ),
    );
    return () => {
      this.halt();
      for (const fn of this.stop.splice(0)) fn();
    };
  }

  toggle(): void {
    if (this.store.get().editor.playing) {
      this.actions.setPlaying(false);
      return;
    }
    const state = this.store.get();
    const end = versionDuration(activeVersion(state.project));
    if (end <= 0) return;
    if (state.editor.playheadSec >= end - 0.01) this.actions.setPlayhead(0);
    this.actions.setPlaying(true);
  }

  seek(seconds: number): void {
    this.actions.setPlayhead(seconds);
    this.reanchor();
  }

  private begin(): void {
    if (this.handle !== null) return;
    this.reanchor();
    const tick = (): void => {
      const state = this.store.get();
      const end = versionDuration(activeVersion(state.project));
      const t = this.anchorTime + ((this.clock.now() - this.anchorWall) / 1000) * state.editor.rate;
      if (t >= end) {
        this.actions.setPlayhead(end);
        this.actions.setPlaying(false);
        return;
      }
      this.actions.setPlayhead(t);
      this.handle = this.clock.request(tick);
    };
    this.handle = this.clock.request(tick);
  }

  private halt(): void {
    if (this.handle !== null) this.clock.cancel(this.handle);
    this.handle = null;
  }

  private reanchor(): void {
    this.anchorWall = this.clock.now();
    this.anchorTime = this.store.get().editor.playheadSec;
  }
}

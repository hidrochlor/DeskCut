import { needsPhotoCopy } from './fileTypes';
import type { PrepareJob, PrepareStep } from '../types/media';
import type { MediaItem } from '../types/project';

export type MediaJobs = Partial<Record<PrepareStep, PrepareJob>>;

export interface MediaStatusView {
  state: 'preparing' | 'ready' | 'failed';
  /** 0..1, for the progress bar while preparing. */
  progress: number;
  label: string;
}

/** Video formats the preview can play without an editing copy. */
const PLAYABLE = new Set(['h264', 'vp8', 'vp9', 'av1']);

/** Which generated files a media item needs before it counts as ready to edit. */
export function requiredSteps(item: MediaItem): PrepareStep[] {
  const steps: PrepareStep[] = [];
  if (item.kind !== 'audio') steps.push('thumbnail');
  if (item.info?.hasAudio) steps.push('waveform');
  // Videos get a light editing copy; HEIC/HEIF photos a full-size JPG the preview can show.
  if (item.kind === 'video' || (item.kind === 'image' && needsPhotoCopy(item.path))) steps.push('proxy');
  return steps;
}

function hasOutput(item: MediaItem, step: PrepareStep): boolean {
  switch (step) {
    case 'thumbnail':
      return Boolean(item.thumbnailPath);
    case 'waveform':
      return Boolean(item.waveformPath);
    case 'proxy':
      return Boolean(item.proxyPath);
  }
}

/** One line of status for the Media panel, from the item and its running jobs. */
export function mediaStatus(item: MediaItem, jobs: MediaJobs = {}): MediaStatusView {
  const steps = requiredSteps(item);
  const failed = steps.map((s) => jobs[s]).find((j) => j?.state === 'failed');
  if (failed) return { state: 'failed', progress: 0, label: `Couldn't prepare (${failed.step})` };

  const missing = steps.filter((s) => !hasOutput(item, s));
  if (missing.length === 0) return { state: 'ready', progress: 1, label: 'Ready to edit' };

  // The slowest step (the editing copy) drives the bar when it is part of the work.
  const lead = missing.includes('proxy') ? 'proxy' : missing[0];
  const job = lead ? jobs[lead] : undefined;
  const running = job?.state === 'running';
  const progress = running ? job.progress : 0;
  const percent = `${Math.round(progress * 100)}%`;
  let label = !running ? 'Queued' : lead === 'proxy' ? `Preparing ${percent}` : 'Preparing';
  // The preview can play these originals, so say that editing needn't wait for the copy.
  if (lead === 'proxy' && item.kind === 'video' && PLAYABLE.has(item.info?.videoCodec ?? '')) {
    label = running ? `Editable · optimising ${percent}` : 'Editable · waiting';
  }
  return { state: 'preparing', progress, label };
}

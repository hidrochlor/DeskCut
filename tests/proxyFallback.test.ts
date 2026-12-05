// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { MediaEvent } from '@shared/ipc';
import type { MediaItem } from '@shared/types/project';
import type * as RunProcess from '../src/main/ffmpeg/runProcess';
import { JobQueue } from '../src/main/jobs/JobQueue';
import { MediaCache } from '../src/main/media/MediaCache';
import { MediaService } from '../src/main/media/MediaService';

const encoders: string[] = [];

// A stand-in FFmpeg whose video chip always refuses.
vi.mock('../src/main/ffmpeg/runProcess', async (original) => ({
  ...(await original<typeof RunProcess>()),
  runProcess: async (_program: string, args: string[]) => {
    const output = args.at(-1)!;
    if (!output.endsWith('.tmp.mp4')) return;
    const encoder = args[args.indexOf('-c:v') + 1]!;
    encoders.push(encoder);
    if (encoder === 'h264_qsv') throw new Error('No Quick Sync here.');
    writeFileSync(output, 'proxy');
  },
}));

describe('editing copy without a usable video chip', () => {
  it('is made on the processor instead', async () => {
    const events: MediaEvent[] = [];
    const folder = mkdtempSync(join(tmpdir(), 'dc-fallback-'));
    const clip = join(folder, 'clip.mp4');
    writeFileSync(clip, 'video');
    const service = new MediaService({
      ffmpeg: { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' },
      cache: new MediaCache(folder),
      queue: new JobQueue(),
      emit: (e) => events.push(e),
      allowPath: () => {},
    });
    const item: MediaItem = {
      id: 'm1',
      path: 'clip.mp4',
      kind: 'video',
      name: 'clip.mp4',
      fingerprint: 'abcd1234',
      thumbnailPath: 'already-made',
      info: {
        durationSec: 10,
        hasVideo: true,
        hasAudio: false,
        variableFrameRate: false,
        rotation: 0,
        videoCodec: 'h264',
      },
    };
    await service.relink(item, clip);
    await vi.waitFor(() =>
      expect(events.some((e) => e.type === 'job' && e.job.step === 'proxy' && e.job.state === 'done')).toBe(
        true,
      ),
    );
    expect(encoders).toEqual(['h264_qsv', 'libx264']);
  });
});

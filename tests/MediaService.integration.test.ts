// @vitest-environment node
/**
 * End-to-end import with the real bundled FFmpeg: makes a short test clip,
 * imports it, and checks the thumbnail, waveform and editing copy appear.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MediaEvent } from '@shared/ipc';
import { FfmpegLocator } from '../src/main/ffmpeg/FfmpegLocator';
import { runProcess } from '../src/main/ffmpeg/runProcess';
import { JobQueue } from '../src/main/jobs/JobQueue';
import { MediaCache } from '../src/main/media/MediaCache';
import { MediaService } from '../src/main/media/MediaService';
import { probeFile } from '../src/main/media/probe';

const paths = new FfmpegLocator().locate();

async function ffmpegWorks(): Promise<boolean> {
  try {
    await runProcess(paths.ffmpeg, ['-version']);
    await runProcess(paths.ffprobe, ['-version']);
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!(await ffmpegWorks()))('MediaService with real FFmpeg', () => {
  it('imports a clip and prepares thumbnail, waveform and editing copy', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskcut-media-'));
    const clip = join(dir, 'test clip.mp4');
    await runProcess(paths.ffmpeg, [
      '-hide_banner',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30:duration=2',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-shortest',
      clip,
    ]);
    writeFileSync(join(dir, 'notes.txt'), 'not media');

    const events: MediaEvent[] = [];
    const allowed: string[] = [];
    const service = new MediaService({
      ffmpeg: paths,
      cache: new MediaCache(join(dir, 'cache')),
      queue: new JobQueue(1),
      emit: (e) => events.push(e),
      allowPath: (p) => allowed.push(p),
    });

    const added = await service.importPaths([clip, join(dir, 'notes.txt'), clip], 'import');
    expect(added).toHaveLength(1);
    expect(events.find((e) => e.type === 'skipped')).toMatchObject({ reason: 'Not a supported file type.' });
    expect(allowed).toEqual([clip]);

    const item = added[0]!;
    expect(item).toMatchObject({
      kind: 'video',
      name: 'test clip.mp4',
      info: { width: 1280, height: 720, hasAudio: true },
    });

    await expect
      .poll(() => events.filter((e) => e.type === 'job' && e.job.state === 'done').length, {
        timeout: 60_000,
      })
      .toBe(3);
    expect(events.some((e) => e.type === 'job' && e.job.state === 'failed')).toBe(false);

    const patch = Object.assign(
      {},
      ...events.filter((e) => e.type === 'updated').map((e) => (e.type === 'updated' ? e.patch : {})),
    );
    expect(existsSync(patch.thumbnailPath)).toBe(true);
    expect(existsSync(patch.waveformPath)).toBe(true);
    expect(existsSync(patch.proxyPath)).toBe(true);

    const waveform = JSON.parse(readFileSync(patch.waveformPath, 'utf8')) as {
      version: number;
      peaksPerSecond: number;
      data: string;
    };
    expect(waveform.version).toBe(1);
    expect(Buffer.from(waveform.data, 'base64').length).toBeGreaterThanOrEqual(95);

    const proxy = await probeFile(paths.ffprobe, patch.proxyPath);
    expect(proxy).toMatchObject({ width: 960, height: 540, hasAudio: true, variableFrameRate: false });

    // A second import of the same unchanged file reuses the cache: no new jobs.
    const again = new MediaService({
      ffmpeg: paths,
      cache: new MediaCache(join(dir, 'cache')),
      queue: new JobQueue(1),
      emit: () => undefined,
      allowPath: () => undefined,
    });
    const [reused] = await again.importPaths([clip], 'import');
    expect(reused?.proxyPath).toBe(patch.proxyPath);
  }, 90_000);
});

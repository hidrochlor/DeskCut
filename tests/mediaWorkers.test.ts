// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FfmpegProgressParser, ProgramMissingError, runProcess } from '../src/main/ffmpeg/runProcess';
import { JobQueue as Queue } from '../src/main/jobs/JobQueue';
import { MediaCache } from '../src/main/media/MediaCache';
import { MediaService } from '../src/main/media/MediaService';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JobQueue } from '../src/main/jobs/JobQueue';
import { StableFileWaiter, type FileStat } from '../src/main/folders/StableFileWaiter';
import { canTryQuickSync, photoCopyArgs, proxyArgs, proxyFps, proxySize } from '../src/main/media/ffmpegArgs';
import { PeakAccumulator } from '../src/main/media/PeakAccumulator';

describe('editing copy settings', () => {
  it('keeps the shape with a 540 px short side', () => {
    expect(proxySize({ width: 1920, height: 1080 })).toEqual({ width: 960, height: 540 });
    expect(proxySize({ width: 1080, height: 1920 })).toEqual({ width: 540, height: 960 });
    expect(proxySize({ width: 2400, height: 1080 })).toEqual({ width: 1200, height: 540 });
  });

  it('never makes small files bigger', () => {
    expect(proxySize({ width: 640, height: 360 })).toEqual({ width: 640, height: 360 });
  });

  it('uses a constant, rounded frame rate capped at 60', () => {
    expect(proxyFps({ fps: 29.97 })).toBe(30);
    expect(proxyFps({ fps: 56.3 })).toBe(56);
    expect(proxyFps({ fps: 120 })).toBe(60);
    expect(proxyFps({})).toBe(30);
  });

  it('passes the file name as one argument, even with spaces', () => {
    const args = proxyArgs('C:\\My Videos\\clip 1.mp4', 'out.mp4', {
      durationSec: 10,
      hasVideo: true,
      hasAudio: true,
      variableFrameRate: true,
      rotation: 0,
      width: 1920,
      height: 1080,
      fps: 60,
    });
    expect(args).toContain('C:\\My Videos\\clip 1.mp4');
    expect(args).toContain('scale=960:540:flags=bicubic,fps=60');
    expect(args.at(-1)).toBe('out.mp4');
  });
});

describe('editing copy on the video chip', () => {
  const info = {
    durationSec: 10,
    hasVideo: true,
    hasAudio: true,
    variableFrameRate: true,
    rotation: 0 as const,
    width: 2340,
    height: 1080,
    fps: 31.23,
    videoCodec: 'h264',
  };

  it('is tried only for upright H.264 and HEVC files', () => {
    expect(canTryQuickSync(info)).toBe(true);
    expect(canTryQuickSync({ ...info, videoCodec: 'hevc' })).toBe(true);
    expect(canTryQuickSync({ ...info, videoCodec: 'vp9' })).toBe(false);
    expect(canTryQuickSync({ ...info, rotation: 90 })).toBe(false);
  });

  it('evens out frame timing the same way, then resizes and encodes on the chip', () => {
    const args = proxyArgs('in.mp4', 'out.mp4', info, 'quicksync');
    expect(args.indexOf('-hwaccel')).toBeLessThan(args.indexOf('-i'));
    expect(args).toContain('fps=31,vpp_qsv=w=1170:h=540:format=nv12');
    expect(args).toContain('h264_qsv');
    expect(args).not.toContain('libx264');
  });
});

describe('photo copy', () => {
  it('writes one high-quality JPG frame, at most 4096 px on its long side', () => {
    const args = photoCopyArgs('C:/My Photos/IMG 1.heic', 'out.jpg');
    expect(args[args.indexOf('-i') + 1]).toBe('C:/My Photos/IMG 1.heic');
    expect(args.join(' ')).toContain('-frames:v 1');
    expect(args.join(' ')).toContain('-q:v 2');
    expect(args.join(' ')).toContain('min(iw,4096)');
    expect(args.at(-1)).toBe('out.jpg');
  });
});

describe('FfmpegProgressParser', () => {
  it('turns progress lines into a fraction, even across chunk boundaries', () => {
    const seen: number[] = [];
    const parser = new FfmpegProgressParser(10, (f) => seen.push(f));
    parser.push(Buffer.from('frame=10\nout_time_us=2500'));
    parser.push(Buffer.from('000\nprogress=continue\nprogress=end\n'));
    expect(seen).toEqual([0.25, 1]);
  });
});

describe('PeakAccumulator', () => {
  it('keeps the loudest sample of each bucket', () => {
    const acc = new PeakAccumulator(8, 2); // 4 samples per bucket
    const samples = Int16Array.from([0, 16384, -32768, 0, 100, 0, 0, 0, 8192]);
    acc.push(Buffer.from(samples.buffer));
    expect(acc.finish()).toEqual([1, 100 / 32768, 0.25]);
  });

  it('handles a sample split across two chunks', () => {
    const acc = new PeakAccumulator(2, 1);
    const bytes = Buffer.from(Int16Array.from([16384, 0]).buffer);
    acc.push(bytes.subarray(0, 1));
    acc.push(bytes.subarray(1));
    expect(acc.finish()).toEqual([0.5]);
  });

  it('writes the versioned waveform format', () => {
    const acc = new PeakAccumulator(2, 1);
    acc.push(Buffer.from(Int16Array.from([32767, 0]).buffer));
    const data = acc.toWaveformData();
    expect(data.version).toBe(1);
    expect([...Buffer.from(data.data, 'base64')]).toEqual([255]);
  });
});

describe('JobQueue', () => {
  it('runs one at a time, most urgent first', async () => {
    const queue = new JobQueue(1);
    const order: string[] = [];
    const job = (id: string, priority: number) =>
      queue.add({ id, priority, run: async () => void order.push(id) });
    await Promise.all([job('first', 1), job('slow', 2), job('urgent', 0)]);
    expect(order).toEqual(['first', 'urgent', 'slow']);
  });

  it('a failing job does not stop the next one', async () => {
    const queue = new JobQueue(1);
    const failing = queue.add({ id: 'a', priority: 0, run: () => Promise.reject(new Error('boom')) });
    const next = queue.add({ id: 'b', priority: 0, run: async () => 'ok' });
    await expect(failing).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });

  it('cancels waiting and running jobs', async () => {
    const queue = new JobQueue(1);
    const running = queue.add({
      id: 'run',
      priority: 0,
      run: (signal) =>
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))),
    });
    const waiting = queue.add({ id: 'wait', priority: 0, run: async () => 'never' });
    queue.cancelAll();
    await expect(waiting).rejects.toThrow('Cancelled.');
    await expect(running).rejects.toThrow('aborted');
  });
});

describe('StableFileWaiter', () => {
  const sizes = (list: Array<number | null>) => {
    let i = 0;
    return async (): Promise<FileStat | null> => {
      const size = list[Math.min(i++, list.length - 1)];
      return size === null || size === undefined ? null : { size, isFile: () => true };
    };
  };
  const noSleep = () => Promise.resolve();

  it('waits until the size stops changing', async () => {
    const waiter = new StableFileWaiter(sizes([10, 50, 90, 90, 90]), { stableChecks: 2 }, noSleep);
    await expect(waiter.wait('x')).resolves.toBe(true);
  });

  it('gives up when the file disappears', async () => {
    const waiter = new StableFileWaiter(sizes([10, null]), {}, noSleep);
    await expect(waiter.wait('x')).resolves.toBe(false);
  });

  it('ignores empty files until they grow', async () => {
    const waiter = new StableFileWaiter(sizes([0, 0, 0, 0]), { timeoutMs: 3000, intervalMs: 1000 }, noSleep);
    await expect(waiter.wait('x')).resolves.toBe(false);
  });
});

describe('missing FFmpeg', () => {
  it('runProcess reports a missing program clearly', async () => {
    await expect(runProcess('deskcut-no-such-program', [])).rejects.toBeInstanceOf(ProgramMissingError);
  });

  it('import explains how to fix a missing FFmpeg', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskcut-missing-'));
    const file = join(dir, 'clip.mp4');
    writeFileSync(file, 'x');
    const events: Array<{ type: string; reason?: string }> = [];
    const service = new MediaService({
      ffmpeg: { ffmpeg: 'deskcut-no-such-ffmpeg', ffprobe: 'deskcut-no-such-ffprobe' },
      cache: new MediaCache(join(dir, 'cache')),
      queue: new Queue(1),
      emit: (e) => events.push(e),
      allowPath: () => undefined,
    });
    await service.importPaths([file], 'import');
    expect(events[0]).toMatchObject({ type: 'skipped', reason: expect.stringContaining('npm run setup') });
  });
});

// @vitest-environment node
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { applyChanges, readChanges } from '@shared/ai/edits';
import { SetCaptions } from '@shared/commands/captionCommands';
import { AddClip, TrimClip } from '@shared/commands/clipCommands';
import type { Command } from '@shared/commands/Command';
import { emptyHistory, execute, undo } from '@shared/commands/history';
import { SetRowFlag } from '@shared/commands/rowCommands';
import type { AiSnapshot, SpeechEvent } from '@shared/ipc';
import { activeVersion } from '@shared/project/createProject';
import {
  parseWhisperJson,
  phrasesForRow,
  phrasesFrom,
  speechRows,
  type Transcript,
  type Word,
} from '@shared/speech/transcript';
import type { Project } from '@shared/types/project';
import { AiTools } from '../src/main/bridge/AiTools';
import { FfmpegLocator } from '../src/main/ffmpeg/FfmpegLocator';
import { runProcess } from '../src/main/ffmpeg/runProcess';
import { MediaCache } from '../src/main/media/MediaCache';
import { InstallError, SpeechEngine, type ModelFile } from '../src/main/speech/SpeechEngine';
import { SpeechError, SpeechService } from '../src/main/speech/SpeechService';
import { projectWithMedia, rowId } from './helpers/project';

function run(project: Project, ...commands: Command[]): Project {
  let history = emptyHistory();
  for (const c of commands) ({ project, history } = execute(project, history, c));
  return project;
}

const w = (t0: number, t1: number, word: string): Word => ({ t0, t1, w: word });

describe('reading what the engine wrote', () => {
  it('turns one-word segments into words, joining split words and dropping non-speech', () => {
    const json = {
      result: { language: 'de' },
      transcription: [
        { offsets: { from: 0, to: 400 }, text: ' Hallo' },
        { offsets: { from: 400, to: 700 }, text: ' don' },
        { offsets: { from: 700, to: 900 }, text: "'t" },
        { offsets: { from: 1000, to: 1500 }, text: ' [BLANK_AUDIO]' },
        { offsets: { from: 1600, to: 2000 }, text: ' (music)' },
        { offsets: { from: 2000, to: 2400 }, text: ' Welt.' },
        { offsets: { from: 'x', to: 1 }, text: ' broken' },
        { offsets: { from: 2500, to: 2600 }, text: '  ' },
      ],
    };
    expect(parseWhisperJson(json)).toEqual({
      language: 'de',
      words: [w(0, 0.4, 'Hallo'), w(0.4, 0.9, "don't"), w(2, 2.4, 'Welt.')],
    });
    expect(parseWhisperJson('nonsense')).toEqual({ language: 'auto', words: [] });
  });

  it('groups words into short caption lines', () => {
    const words = [
      w(0, 0.3, 'So'),
      w(0.3, 0.6, 'this'),
      w(0.6, 0.9, 'works.'),
      w(1.0, 1.2, 'Next'),
      w(1.2, 1.4, 'line'),
      w(2.5, 2.8, 'after'),
      w(2.8, 3.0, 'a'),
      w(3.0, 3.3, 'pause'),
      ...Array.from({ length: 8 }, (_, i) => w(3.4 + i * 0.2, 3.55 + i * 0.2, `w${i}`)),
    ];
    expect(phrasesFrom(words).map((p) => p.text)).toEqual([
      'So this works.',
      'Next line',
      'after a pause w0 w1 w2',
      'w3 w4 w5 w6 w7',
    ]);
  });
});

describe('captions on the timeline', () => {
  const transcript: Transcript = {
    schemaVersion: 1,
    language: 'en',
    model: 'base',
    words: [w(0.5, 1, 'one'), w(1, 1.5, 'two.'), w(4, 4.5, 'three'), w(4.5, 5, 'four.'), w(8, 8.5, 'five.')],
  };
  const p0 = projectWithMedia();
  const v0 = activeVersion(p0);
  const video = rowId(v0, 'Video 1');
  const add = new AddClip(video, 'm-video', 10);

  it('follow each clip: shifted to where it sits, only the part of the file it uses', () => {
    // Clip at 10 s, trimmed to use 3–9 s of the file.
    const p = run(p0, add, new TrimClip(add.clipId, 'start', 13), new TrimClip(add.clipId, 'end', 19));
    const row = activeVersion(p).rows.find((r) => r.id === video)!;
    const clip = row.clips[0]!;
    expect(clip).toMatchObject({ startSec: 13, inSec: 3, outSec: 9 });
    expect(phrasesForRow(row, () => transcript)).toEqual([
      { start: 14, end: 15, text: 'three four.' },
      { start: 18, end: 18.5, text: 'five.' },
    ]);
    expect(phrasesForRow(row, () => null)).toEqual([]);
    expect(speechRows(activeVersion(p), p.media).map((r) => r.name)).toEqual(['Video 1']);
  });

  it('go on their own row on top, are replaced when made again, and undo in one step', () => {
    let history = emptyHistory();
    let p = run(p0, add);
    const first = new SetCaptions(video, [{ start: 10.5, end: 11.5, text: 'one two.' }]);
    ({ project: p, history } = execute(p, history, first));
    let rows = activeVersion(p).rows;
    expect(rows[0]).toMatchObject({ kind: 'text', name: 'Captions', captionsFrom: video, id: first.rowId });
    expect(rows[0]!.clips[0]).toMatchObject({
      startSec: 10.5,
      outSec: 1,
      text: 'one two.',
      textKind: 'caption',
    });
    ({ project: p, history } = execute(
      p,
      history,
      new SetCaptions(video, [
        { start: 14, end: 15, text: 'three four.' },
        { start: 18, end: 18.5, text: 'five.' },
      ]),
    ));
    rows = activeVersion(p).rows;
    expect(rows.filter((r) => r.captionsFrom === video)).toHaveLength(1);
    expect(rows[0]!.clips.map((c) => c.text)).toEqual(['three four.', 'five.']);
    ({ project: p } = undo(p, history));
    expect(activeVersion(p).rows[0]!.clips.map((c) => c.text)).toEqual(['one two.']);

    const locked = run(p, new SetRowFlag(first.rowId, 'locked', true));
    expect(() => run(locked, new SetCaptions(video, []))).toThrow(/locked/);
  });

  it('come from the AI as set_captions lines', () => {
    const p = run(p0, add);
    const v = activeVersion(p);
    const read = readChanges([
      {
        title: 'Captions',
        ops: [{ op: 'set_captions', from: 'Video 1', phrases: [{ start: 10, end: 11, text: 'Hi' }] }],
      },
      {
        title: 'Bad',
        ops: [{ op: 'set_captions', from: 'Video 1', phrases: [{ start: 2, end: 1, text: 'x' }] }],
      },
    ]);
    expect(read.invalid.map((i) => i.title)).toEqual(['Bad']);
    const out = applyChanges(p, v, read.changes);
    expect(out.rows[0]!.clips[0]!.text).toBe('Hi');
  });
});

/* The one-time download */

function engineZip(): Uint8Array {
  return zipSync({
    'Release/whisper-cli.exe': new TextEncoder().encode('program'),
    'Release/whisper.dll': new Uint8Array([1, 2]),
    'Release/ggml-cpu-haswell.dll': new Uint8Array([3]),
    'Release/test-vad.exe': new Uint8Array([4]),
    'Release/wchess.exe': new Uint8Array([5]),
  });
}

function server(files: Record<string, Uint8Array>) {
  const asked: string[] = [];
  const fetch = async (url: string): Promise<Response> => {
    asked.push(url);
    const body = files[url];
    if (!body) return new Response('Not found', { status: 404 });
    return new Response(new Blob([body as Uint8Array<ArrayBuffer>]), {
      headers: { 'content-length': String(body.byteLength) },
    });
  };
  return { fetch, asked };
}

const hex = (kind: 'sha1' | 'sha256', data: Uint8Array): string =>
  createHash(kind).update(data).digest('hex');

describe('downloading the speech engine', () => {
  const zip = engineZip();
  const model = new Uint8Array(3_000_000).fill(7);
  const build = {
    url: 'https://example.test/engine.zip',
    sha256: hex('sha256', zip),
    keep: /^Release\/(whisper-cli\.exe|whisper\.dll|ggml(-base|-cpu-[a-z0-9]+)?\.dll)$/,
    program: 'whisper-cli.exe',
  };
  const models = (sha1: string): Record<'base' | 'small', ModelFile> => ({
    base: { id: 'base', url: 'https://example.test/base.bin', sha1, bytes: model.byteLength },
    small: { id: 'small', url: 'https://example.test/small.bin', sha1: 'x', bytes: 1 },
  });

  it('downloads, checks and unpacks only what it needs; progress on the way', async () => {
    const root = mkdtempSync(join(tmpdir(), 'deskcut-speech-'));
    const { fetch, asked } = server({ [build.url]: zip, 'https://example.test/base.bin': model });
    const engine = new SpeechEngine({ root, fetch, build, models: models(hex('sha1', model)) });
    expect(engine.status()).toEqual({ engine: 'missing', models: { base: false, small: false } });
    const stages = new Set<string>();
    const status = await engine.install('base', (p) => stages.add(p.stage));
    expect(status).toEqual({ engine: 'ready', models: { base: true, small: false } });
    expect([...stages]).toEqual(['engine', 'checking', 'model']);
    const folder = readdirSync(root).find((f) => f.startsWith('whisper-'))!;
    expect(readdirSync(join(root, folder)).sort()).toEqual([
      'ggml-cpu-haswell.dll',
      'whisper-cli.exe',
      'whisper.dll',
    ]);
    expect(readFileSync(engine.modelPath('base')!)).toEqual(Buffer.from(model));
    expect(existsSync(join(root, 'engine.zip'))).toBe(false);
    // Nothing is downloaded twice.
    await engine.install('base', () => undefined);
    expect(asked).toHaveLength(2);
  });

  it('refuses damaged downloads and keeps nothing of them', async () => {
    const root = mkdtempSync(join(tmpdir(), 'deskcut-speech-'));
    const { fetch } = server({ [build.url]: zip, 'https://example.test/base.bin': model });
    const engine = new SpeechEngine({
      root,
      fetch,
      build: { ...build, sha256: 'bad' },
      models: models('bad'),
    });
    await expect(engine.install('base', () => undefined)).rejects.toThrow(InstallError);
    expect(engine.status().engine).toBe('missing');

    const good = new SpeechEngine({ root, fetch, build, models: models('bad') });
    await expect(good.install('base', () => undefined)).rejects.toThrow(/damaged/);
    expect(good.status()).toEqual({ engine: 'ready', models: { base: false, small: false } });
    expect(readdirSync(join(root, 'models'))).toEqual([]);
  });

  it('says so on computers without a build, and when the server fails', async () => {
    const none = new SpeechEngine({
      root: mkdtempSync(join(tmpdir(), 'dc-')),
      fetch: server({}).fetch,
      platform: 'linux',
    });
    expect(none.status().engine).toBe('unsupported');
    await expect(none.install('base', () => undefined)).rejects.toThrow(/not available/);
    const failing = new SpeechEngine({
      root: mkdtempSync(join(tmpdir(), 'dc-')),
      fetch: server({}).fetch,
      build,
    });
    await expect(failing.install('base', () => undefined)).rejects.toThrow(/404/);
  });
});

/* Writing down a real file, with a stand-in for whisper-cli */

const ffmpeg = new FfmpegLocator().locate();
const ffmpegWorks = await runProcess(ffmpeg.ffmpeg, ['-version']).then(
  () => true,
  () => false,
);

/** Acts like whisper-cli: checks its input, prints progress, writes one-word segments. */
function fakeWhisper(dir: string): string {
  const path = join(dir, 'fake-whisper.mjs');
  writeFileSync(
    path,
    `#!${process.execPath}
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const get = (f) => args[args.indexOf(f) + 1];
appendFileSync(${JSON.stringify(join(dir, 'calls.log'))}, JSON.stringify(args) + '\\n');
const wav = readFileSync(get('-f'));
if (wav.toString('ascii', 0, 4) !== 'RIFF' || !existsSync(get('-m'))) process.exit(3);
for (const p of [10, 55, 100]) process.stderr.write('whisper_print_progress_callback: progress = ' + p + '%\\n');
writeFileSync(get('-of') + '.json', JSON.stringify({
  result: { language: 'en' },
  transcription: [
    { offsets: { from: 100, to: 400 }, text: ' Hello' },
    { offsets: { from: 400, to: 800 }, text: ' there.' },
  ],
}));
`,
  );
  chmodSync(path, 0o755);
  return path;
}

describe.skipIf(!ffmpegWorks || process.platform === 'win32')('writing down speech', () => {
  it('extracts the sound, runs the engine, caches the words', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deskcut-stt-'));
    const audio = join(dir, 'talk.m4a');
    await runProcess(ffmpeg.ffmpeg, [
      '-hide_banner',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=300:duration=1',
      audio,
    ]);
    writeFileSync(join(dir, 'model.bin'), 'model');
    const engine = {
      program: () => fakeWhisper(dir),
      modelPath: () => join(dir, 'model.bin'),
      status: () => ({ engine: 'ready' as const, models: { base: true, small: false } }),
    } as unknown as SpeechEngine;
    const events: SpeechEvent[] = [];
    const service = new SpeechService({
      engine,
      ffmpeg,
      cache: new MediaCache(join(dir, 'cache')),
      emit: (e) => events.push(e),
      isAllowed: (p) => p === audio,
    });
    const source = { path: audio, fingerprint: 'abcd1234' };
    const t = await service.transcribe(source, 'base', 'auto');
    expect(t).toEqual({
      schemaVersion: 1,
      language: 'en',
      model: 'base',
      words: [w(0.1, 0.4, 'Hello'), w(0.4, 0.8, 'there.')],
    });
    // Lines can arrive together; it starts at 0 and ends at 99 (100 is "done").
    const percents = events
      .filter((e) => e.type === 'progress')
      .map((e) => (e as { percent: number }).percent);
    expect(percents[0]).toBe(0);
    expect(percents.at(-1)).toBe(99);
    expect(events.at(-1)).toEqual({ type: 'done', fingerprint: 'abcd1234' });
    const args = JSON.parse(readFileSync(join(dir, 'calls.log'), 'utf8').trim()) as string[];
    expect(args).toEqual(expect.arrayContaining(['-l', 'auto', '-oj', '-ml', '1', '-sow']));

    // Cached: the engine isn't run again.
    expect(service.cached('abcd1234', 'base', 'auto')).toEqual(t);
    await service.transcribe(source, 'base', 'auto');
    expect(readFileSync(join(dir, 'calls.log'), 'utf8').trim().split('\n')).toHaveLength(1);

    await expect(
      service.transcribe({ path: join(dir, 'other.wav'), fingerprint: 'zzzz9999' }, 'base', 'auto'),
    ).rejects.toThrow(SpeechError);
    await expect(service.transcribe(source, 'base', 'klingon')).rejects.toThrow(/language/);
  });
});

/* The AI side */

describe('the AI and speech', () => {
  const p0 = projectWithMedia();
  const add = new AddClip(rowId(activeVersion(p0), 'Video 1'), 'm-video', 0);
  const base = run(p0, add);
  const project: Project = { ...base, media: base.media.map((m) => ({ ...m, fingerprint: `fp-${m.id}` })) };
  const transcript: Transcript = {
    schemaVersion: 1,
    language: 'en',
    model: 'base',
    words: [w(1, 1.4, 'Welcome'), w(1.4, 1.8, 'back.'), w(5, 5.5, 'Pricing'), w(5.5, 6, 'now.')],
  };

  function tools(opts: { ready: boolean; cached: boolean }) {
    const started: string[] = [];
    const proposals: unknown[] = [];
    const speech = {
      cached: () => (opts.cached ? transcript : null),
      status: () => ({
        engine: opts.ready ? 'ready' : 'missing',
        models: { base: opts.ready, small: false },
      }),
      transcribe: (s: { fingerprint: string }) => {
        started.push(s.fingerprint);
        return Promise.resolve(transcript);
      },
    } as unknown as SpeechService;
    const snapshot: AiSnapshot = {
      project: { ...project, board: { steps: [{ title: 'Plan', state: 'next' as const }] } },
      folder: null,
      missing: [],
    };
    const t = new AiTools({
      ffmpeg: 'ffmpeg',
      tempDir: tmpdir(),
      snapshot: () => snapshot,
      log: () => undefined,
      propose: (p) => proposals.push(p),
      speech,
    });
    return { t, started, proposals };
  }
  const json = (r: { content: Array<{ type: string; text?: string }> }): Record<string, unknown> =>
    JSON.parse(r.content[0]!.text ?? '{}');

  it("reads what's said as lines on the timeline", async () => {
    const out = json(await tools({ ready: true, cached: true }).t.call('get_transcript', { from: 4 }));
    expect(out['rows']).toEqual([
      expect.objectContaining({
        row: 'Video 1',
        lines: [{ start: 5, end: 6, at: '0:05', text: 'Pricing now.' }],
      }),
    ]);
    expect(out['notWrittenDownYet']).toBeUndefined();
  });

  it('starts writing down when it can, and says what the user must do when it cannot', async () => {
    const ready = tools({ ready: true, cached: false });
    const out = json(await ready.t.call('get_transcript'));
    expect(out['notWrittenDownYet']).toEqual(['game.mp4']);
    expect(String(out['status'])).toMatch(/call get_transcript again/i);
    expect(ready.started).toEqual(['fp-m-video']);

    const missing = json(await tools({ ready: false, cached: false }).t.call('get_transcript'));
    expect(String(missing['status'])).toMatch(/Auto captions/);
  });

  it('turns add_captions into caption lines for Review', async () => {
    const { t, proposals } = tools({ ready: true, cached: true });
    const out = json(
      await t.call('propose_edits', {
        summary: 'Captions',
        changes: [{ title: 'Add captions', ops: [{ op: 'add_captions' }] }],
      }),
    );
    expect(out['rejected']).toEqual([]);
    const change = (proposals[0] as { changes: Array<{ ops: unknown[] }> }).changes[0]!;
    expect(change.ops[0]).toMatchObject({
      op: 'set_captions',
      phrases: [
        { start: 1, end: 1.8, text: 'Welcome back.' },
        { start: 5, end: 6, text: 'Pricing now.' },
      ],
    });

    const notYet = json(
      await tools({ ready: false, cached: false }).t.call('propose_edits', {
        summary: 'Captions',
        changes: [{ title: 'Add captions', ops: [{ op: 'add_captions' }] }],
      }),
    );
    expect(notYet['rejected']).toEqual([
      { title: 'Add captions', reason: expect.stringMatching(/Auto captions/) },
    ]);
  });
});

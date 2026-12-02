import { spawn } from 'node:child_process';

export interface RunOptions {
  /** Called with each chunk of standard output (raw bytes). */
  onStdout?: (chunk: Buffer) => void;
  /** Stops the program. The promise then rejects with a CancelledError. */
  signal?: AbortSignal;
  /** Keep the full standard output in the result (for small outputs like ffprobe JSON). */
  collectStdout?: boolean;
  /** Called with each chunk of error output as text (FFmpeg writes filter results there). */
  onStderr?: (text: string) => void;
}

export interface RunResult {
  stdout: string;
  stderr: string;
}

export class ProcessError extends Error {
  override name = 'ProcessError';
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(message);
  }
}

/** The program isn't on this computer (e.g. FFmpeg never finished downloading). */
export class ProgramMissingError extends Error {
  override name = 'ProgramMissingError';
  constructor(readonly command: string) {
    super(`Program not found: ${command}`);
  }
}

export class CancelledError extends Error {
  override name = 'CancelledError';
}

const STDERR_LIMIT = 16_000;

/**
 * Runs a program with an argument list. No shell is involved, so file names with spaces
 * or special characters are passed exactly as they are.
 */
export function runProcess(
  command: string,
  args: readonly string[],
  options: RunOptions = {},
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new CancelledError('Cancelled before start.'));
      return;
    }
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const stdoutChunks: Buffer[] = [];
    let stderr = '';

    const onAbort = (): void => {
      child.kill('SIGKILL');
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      options.onStdout?.(chunk);
      if (options.collectStdout) stdoutChunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      options.onStderr?.(text);
      stderr = (stderr + text).slice(-STDERR_LIMIT);
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      options.signal?.removeEventListener('abort', onAbort);
      if (error.code === 'ENOENT') {
        reject(new ProgramMissingError(command));
        return;
      }
      reject(new ProcessError(`Could not start ${command}: ${error.message}`, null, stderr));
    });

    child.on('close', (code) => {
      options.signal?.removeEventListener('abort', onAbort);
      if (options.signal?.aborted) {
        reject(new CancelledError('Cancelled.'));
      } else if (code === 0) {
        resolve({ stdout: Buffer.concat(stdoutChunks).toString('utf8'), stderr });
      } else {
        const lastLine = stderr.trim().split('\n').pop() ?? '';
        reject(new ProcessError(`${command} exited with code ${code}: ${lastLine}`, code, stderr));
      }
    });
  });
}

/**
 * Reads FFmpeg's `-progress pipe:1` output and reports 0..1 against a known duration.
 * Lines look like `out_time_us=1234567`.
 */
export class FfmpegProgressParser {
  private buffer = '';

  constructor(
    private readonly durationSec: number,
    private readonly onProgress: (fraction: number) => void,
  ) {}

  push(chunk: Buffer): void {
    this.buffer += chunk.toString('utf8');
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    for (const line of lines) {
      const [key, value] = line.trim().split('=');
      if ((key === 'out_time_us' || key === 'out_time_ms') && value && this.durationSec > 0) {
        const micros = Number(value); // FFmpeg reports microseconds under both names
        if (Number.isFinite(micros)) this.onProgress(clamp01(micros / 1e6 / this.durationSec));
      } else if (key === 'progress' && value === 'end') {
        this.onProgress(1);
      }
    }
  }
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

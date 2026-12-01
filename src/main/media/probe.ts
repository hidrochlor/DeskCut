import type { MediaInfo } from '@shared/types/media';
import { runProcess } from '../ffmpeg/runProcess';

/** The parts of ffprobe's JSON output DeskCut reads. Everything is optional: files vary a lot. */
interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  duration?: string;
  tags?: Record<string, string>;
  side_data_list?: Array<{ rotation?: number }>;
  disposition?: { attached_pic?: number };
}

export interface ProbeOutput {
  streams?: ProbeStream[];
  format?: { duration?: string; format_name?: string };
}

export async function probeFile(ffprobe: string, path: string, signal?: AbortSignal): Promise<MediaInfo> {
  const { stdout } = await runProcess(
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path],
    { collectStdout: true, ...(signal ? { signal } : {}) },
  );
  return parseProbe(JSON.parse(stdout) as ProbeOutput);
}

/** Turns ffprobe JSON into MediaInfo. Pure, so it's tested with saved samples. */
export function parseProbe(output: ProbeOutput): MediaInfo {
  const streams = output.streams ?? [];
  // Cover art in music files shows up as a video stream; it isn't video.
  const video = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
  const audio = streams.find((s) => s.codec_type === 'audio');

  const durationSec = firstNumber(output.format?.duration, video?.duration, audio?.duration) ?? 0;
  const rotation = video ? readRotation(video) : 0;
  const swap = rotation === 90 || rotation === 270;

  const info: MediaInfo = {
    durationSec,
    hasVideo: Boolean(video),
    hasAudio: Boolean(audio),
    variableFrameRate: false,
    rotation,
  };

  if (video) {
    if (video.width && video.height) {
      info.width = swap ? video.height : video.width;
      info.height = swap ? video.width : video.height;
    }
    const avg = parseRate(video.avg_frame_rate);
    const nominal = parseRate(video.r_frame_rate);
    const fps = avg ?? nominal;
    if (fps) info.fps = Math.round(fps * 100) / 100;
    // Uneven frame timing: the average rate differs clearly from the declared rate.
    info.variableFrameRate = Boolean(avg && nominal && Math.abs(avg - nominal) / nominal > 0.02);
    if (video.codec_name) info.videoCodec = video.codec_name;
  }
  if (audio?.codec_name) info.audioCodec = audio.codec_name;
  return info;
}

/** "30000/1001" → 29.97; "0/0" → null */
export function parseRate(rate: string | undefined): number | null {
  if (!rate) return null;
  const [num, den] = rate.split('/').map(Number);
  if (num === undefined || !Number.isFinite(num) || num <= 0) return null;
  const value = den ? num / den : num;
  return Number.isFinite(value) && value > 0 ? value : null;
}

function readRotation(stream: ProbeStream): MediaInfo['rotation'] {
  const raw =
    stream.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation ??
    Number(stream.tags?.['rotate'] ?? 0);
  const normalised = (((Math.round(raw / 90) * 90) % 360) + 360) % 360;
  return normalised === 90 || normalised === 180 || normalised === 270 ? normalised : 0;
}

function firstNumber(...values: Array<string | undefined>): number | null {
  for (const v of values) {
    const n = Number(v);
    if (v !== undefined && Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseProbe, parseRate } from '../src/main/media/probe';

describe('parseProbe', () => {
  it('reads a rotated phone recording with uneven frame timing', () => {
    const info = parseProbe({
      format: { duration: '295.4' },
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          r_frame_rate: '60/1',
          avg_frame_rate: '5317200/94519',
          side_data_list: [{ rotation: -90 }],
        },
        { codec_type: 'audio', codec_name: 'aac' },
      ],
    });
    expect(info).toMatchObject({
      durationSec: 295.4,
      hasVideo: true,
      hasAudio: true,
      width: 1080,
      height: 1920,
      rotation: 270,
      variableFrameRate: true,
      videoCodec: 'h264',
      audioCodec: 'aac',
    });
    expect(info.fps).toBeCloseTo(56.26, 1);
  });

  it('treats cover art in a music file as audio only', () => {
    const info = parseProbe({
      format: { duration: '180' },
      streams: [
        { codec_type: 'audio', codec_name: 'mp3' },
        {
          codec_type: 'video',
          codec_name: 'mjpeg',
          width: 500,
          height: 500,
          disposition: { attached_pic: 1 },
        },
      ],
    });
    expect(info.hasVideo).toBe(false);
    expect(info.hasAudio).toBe(true);
  });

  it('reads old-style rotation tags and constant frame rates', () => {
    const info = parseProbe({
      format: { duration: '10' },
      streams: [
        {
          codec_type: 'video',
          width: 1280,
          height: 720,
          r_frame_rate: '30000/1001',
          avg_frame_rate: '30000/1001',
          tags: { rotate: '90' },
        },
      ],
    });
    expect(info.rotation).toBe(90);
    expect(info.width).toBe(720);
    expect(info.variableFrameRate).toBe(false);
    expect(info.fps).toBe(29.97);
  });

  it('copes with nearly empty output', () => {
    expect(parseProbe({})).toEqual({
      durationSec: 0,
      hasVideo: false,
      hasAudio: false,
      variableFrameRate: false,
      rotation: 0,
    });
  });
});

describe('parseRate', () => {
  it('parses fractions and rejects nonsense', () => {
    expect(parseRate('30000/1001')).toBeCloseTo(29.97, 2);
    expect(parseRate('25')).toBe(25);
    expect(parseRate('0/0')).toBeNull();
    expect(parseRate(undefined)).toBeNull();
  });
});

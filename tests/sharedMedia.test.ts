import { describe, expect, it } from 'vitest';
import { isSupportedFile, kindFromExtension, needsPhotoCopy } from '@shared/media/fileTypes';
import { mediaStatus, requiredSteps } from '@shared/media/mediaStatus';
import { mediaUrl, pathFromMediaUrl } from '@shared/media/mediaUrl';
import type { MediaItem } from '@shared/types/project';

const video: MediaItem = {
  id: 'm1',
  path: '/v.mp4',
  kind: 'video',
  info: { durationSec: 10, hasVideo: true, hasAudio: true, variableFrameRate: false, rotation: 0 },
};

describe('file types', () => {
  it('recognises media by extension, any case', () => {
    expect(kindFromExtension('C:\\Rec\\Clip.MP4')).toBe('video');
    expect(kindFromExtension('/a/b/song.flac')).toBe('audio');
    expect(kindFromExtension('shot.jpeg')).toBe('image');
    expect(kindFromExtension('IMG_0001.HEIC')).toBe('image');
    expect(kindFromExtension('photo.heif')).toBe('image');
    expect(needsPhotoCopy('IMG_0001.HEIC')).toBe(true);
    expect(needsPhotoCopy('shot.jpg')).toBe(false);
    expect(isSupportedFile('notes.txt')).toBe(false);
    expect(isSupportedFile('no-extension')).toBe(false);
  });
});

describe('media URLs', () => {
  it('round-trips Windows and Unix paths, spaces and symbols included', () => {
    for (const path of ['C:\\Users\\Me\\My Videos\\clip #1.mp4', '/home/me/a&b ?.png']) {
      expect(pathFromMediaUrl(mediaUrl(path))).toBe(path);
    }
  });

  it('rejects other URLs', () => {
    expect(pathFromMediaUrl('https://example.com/x')).toBeNull();
    expect(pathFromMediaUrl('not a url')).toBeNull();
  });
});

describe('mediaStatus', () => {
  it('a video needs a thumbnail, a waveform and an editing copy', () => {
    expect(requiredSteps(video)).toEqual(['thumbnail', 'waveform', 'proxy']);
    expect(requiredSteps({ ...video, kind: 'image', info: { ...video.info!, hasAudio: false } })).toEqual([
      'thumbnail',
    ]);
    expect(requiredSteps({ ...video, kind: 'audio' })).toEqual(['waveform']);
  });

  it('a HEIC/HEIF photo also needs a JPG copy the preview can show', () => {
    const photo: MediaItem = {
      ...video,
      kind: 'image',
      path: 'C:/Phone/IMG_0001.HEIC',
      info: { ...video.info!, hasAudio: false },
    };
    expect(requiredSteps(photo)).toEqual(['thumbnail', 'proxy']);
    expect(requiredSteps({ ...photo, path: '/p/shot.heif' })).toEqual(['thumbnail', 'proxy']);
    expect(requiredSteps({ ...photo, path: '/p/shot.jpg' })).toEqual(['thumbnail']);
  });

  it('shows the editing copy progress while preparing', () => {
    const status = mediaStatus(
      { ...video, thumbnailPath: 't', waveformPath: 'w' },
      {
        proxy: { mediaId: 'm1', step: 'proxy', state: 'running', progress: 0.64 },
      },
    );
    expect(status).toEqual({ state: 'preparing', progress: 0.64, label: 'Preparing 64%' });
  });

  it('says Queued while waiting for its turn', () => {
    expect(mediaStatus(video).label).toBe('Queued');
  });

  it('says a playable video can be edited while its copy is still being made', () => {
    const phone: MediaItem = { ...video, info: { ...video.info!, videoCodec: 'h264' } };
    expect(mediaStatus(phone).label).toBe('Editable · waiting');
    expect(
      mediaStatus(phone, { proxy: { mediaId: 'm1', step: 'proxy', state: 'running', progress: 0.07 } }).label,
    ).toBe('Editable · optimising 7%');
  });

  it('is ready when every output exists, and failed when a step failed', () => {
    expect(mediaStatus({ ...video, thumbnailPath: 't', waveformPath: 'w', proxyPath: 'p' }).state).toBe(
      'ready',
    );
    expect(
      mediaStatus(video, {
        waveform: { mediaId: 'm1', step: 'waveform', state: 'failed', progress: 0, error: 'x' },
      }).state,
    ).toBe('failed');
  });
});

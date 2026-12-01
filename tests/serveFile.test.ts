import { describe, expect, it } from 'vitest';
import { contentTypeFor, planRange } from '../src/main/protocol/serveFile';

describe('planRange', () => {
  it('sends the whole file without a range header', () => {
    expect(planRange(1000, null)).toEqual({ status: 200, start: 0, end: 999 });
  });

  it('handles open, closed and suffix ranges', () => {
    expect(planRange(1000, 'bytes=100-')).toEqual({ status: 206, start: 100, end: 999 });
    expect(planRange(1000, 'bytes=0-1')).toEqual({ status: 206, start: 0, end: 1 });
    expect(planRange(1000, 'bytes=900-5000')).toEqual({ status: 206, start: 900, end: 999 });
    expect(planRange(1000, 'bytes=-100')).toEqual({ status: 206, start: 900, end: 999 });
  });

  it('refuses ranges past the end and ignores ones it cannot read', () => {
    expect(planRange(1000, 'bytes=1000-').status).toBe(416);
    expect(planRange(1000, 'bytes=5-2').status).toBe(416);
    expect(planRange(1000, 'items=0-5').status).toBe(200);
  });

  it('knows common media types', () => {
    expect(contentTypeFor('C:\\clips\\a.MP4')).toBe('video/mp4');
    expect(contentTypeFor('/x/wave.json')).toBe('application/json');
    expect(contentTypeFor('/x/file.xyz')).toBe('application/octet-stream');
  });
});

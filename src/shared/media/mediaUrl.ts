/**
 * Local files are shown in the UI through a private protocol, never as file:// links.
 * The main process only serves files it imported or generated (see main/protocol/mediaProtocol.ts).
 */
export const MEDIA_SCHEME = 'deskcut-media';

export function mediaUrl(absolutePath: string): string {
  return `${MEDIA_SCHEME}://file/${encodeURIComponent(absolutePath)}`;
}

/** Reverse of mediaUrl; null if the URL isn't one of ours. */
export function pathFromMediaUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${MEDIA_SCHEME}:` || parsed.hostname !== 'file') return null;
  const encoded = parsed.pathname.replace(/^\//, '');
  try {
    return decodeURIComponent(encoded) || null;
  } catch {
    return null;
  }
}

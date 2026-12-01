import { protocol } from 'electron';
import { MEDIA_SCHEME, pathFromMediaUrl } from '@shared/media/mediaUrl';
import type { MediaAccess } from './MediaAccess';
import { fileResponse } from './serveFile';

/** Must run before the app is ready. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
  ]);
}

/** Serves deskcut-media://file/<path> for allowed files only, with byte ranges so video seeking works. */
export function handleMediaProtocol(access: MediaAccess): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const path = pathFromMediaUrl(request.url);
    if (!path) return new Response('Not found', { status: 404 });
    if (!access.isAllowed(path)) return new Response('Forbidden', { status: 403 });
    try {
      return await fileResponse(path, request.headers.get('range'));
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

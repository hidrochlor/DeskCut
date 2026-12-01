import { pathToFileURL } from 'node:url';
import { net, protocol } from 'electron';
import { MEDIA_SCHEME, pathFromMediaUrl } from '@shared/media/mediaUrl';
import type { MediaAccess } from './MediaAccess';

/** Must run before the app is ready. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
    },
  ]);
}

/** Serves deskcut-media://file/<path> for allowed files only; everything else gets 403/404. */
export function handleMediaProtocol(access: MediaAccess): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const path = pathFromMediaUrl(request.url);
    if (!path) return new Response('Not found', { status: 404 });
    if (!access.isAllowed(path)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(path).toString(), { headers: request.headers });
  });
}

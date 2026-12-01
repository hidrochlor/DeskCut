import { join } from 'node:path';
import { app, BrowserWindow, shell } from 'electron';
import { FfmpegLocator } from './ffmpeg/FfmpegLocator';
import { FolderWatcher } from './folders/FolderWatcher';
import { applyWatchFolder, broadcastMediaEvent, registerIpc } from './ipc/registerIpc';
import { JobQueue } from './jobs/JobQueue';
import { MediaCache } from './media/MediaCache';
import { MediaService } from './media/MediaService';
import { MediaAccess } from './protocol/MediaAccess';
import { handleMediaProtocol, registerMediaScheme } from './protocol/mediaProtocol';
import { SettingsStore } from './settings/SettingsStore';

/** Mirrors --dc-color-frame and --dc-topbar-height in src/renderer/styles/tokens.css. */
const FRAME_COLOR = '#0F0F12';
const CONTROLS_COLOR = '#9C9CA6';
const TOPBAR_HEIGHT = 52;

registerMediaScheme();

function createMainWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    title: 'DeskCut',
    backgroundColor: FRAME_COLOR,
    // Our own top bar replaces the system one; the window buttons stay, drawn over it.
    titleBarStyle: 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 14, y: 18 } }
      : { titleBarOverlay: { color: FRAME_COLOR, symbolColor: CONTROLS_COLOR, height: TOPBAR_HEIGHT } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  win.once('ready-to-show', () => win.show());

  // Links open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // Dropping a file must never navigate the window away from the app.
  win.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== new URL(win.webContents.getURL()).origin) event.preventDefault();
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return win;
}

void app.whenReady().then(() => {
  const userData = app.getPath('userData');
  const cache = new MediaCache(join(userData, 'media-cache'));
  const access = new MediaAccess(cache);
  const settings = new SettingsStore(join(userData, 'settings.json'));
  const media = new MediaService({
    ffmpeg: new FfmpegLocator().locate(),
    cache,
    queue: new JobQueue(1),
    emit: broadcastMediaEvent,
    allowPath: (path) => access.allow(path),
  });
  const watcher = new FolderWatcher((path) => void media.importPaths([path], 'watch'));

  handleMediaProtocol(access);
  registerIpc({ media, settings, watcher });
  applyWatchFolder(watcher, settings.get());

  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
  app.on('before-quit', () => {
    watcher.stop();
    media.cancelAll();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AiSnapshot } from '@shared/ipc';
import { app, BrowserWindow, ipcMain, net, safeStorage, shell } from 'electron';
import { IpcChannel } from '@shared/ipc';
import { FfmpegLocator } from './ffmpeg/FfmpegLocator';
import { FolderWatcher } from './folders/FolderWatcher';
import { AiLink } from './bridge/AiLink';
import { AiTools, readPeaks } from './bridge/AiTools';
import { BridgeServer } from './bridge/BridgeServer';
import { ExportService } from './export/ExportService';
import { broadcastAiEvent, registerAiIpc } from './ipc/registerAiIpc';
import { applyWatchFolder, broadcastExportEvent, broadcastMediaEvent, registerIpc } from './ipc/registerIpc';
import { JobQueue } from './jobs/JobQueue';
import { MediaCache } from './media/MediaCache';
import { MediaService } from './media/MediaService';
import { ProjectService } from './projects/ProjectService';
import { MediaAccess } from './protocol/MediaAccess';
import { handleMediaProtocol, registerMediaScheme } from './protocol/mediaProtocol';
import { SettingsStore } from './settings/SettingsStore';
import { TextCache } from './text/TextCache';
import { SpeechEngine } from './speech/SpeechEngine';
import { SpeechService } from './speech/SpeechService';
import { broadcastSpeechEvent, registerSpeechIpc } from './ipc/registerSpeechIpc';
import { AnthropicClient } from './chat/AnthropicClient';
import { ChatKeyStore } from './chat/ChatKeyStore';
import { ChatService } from './chat/ChatService';
import { registerChatIpc } from './ipc/registerChatIpc';
import { DEFAULT_KIT, styleOf } from '@shared/style/brandKit';
import { textImageKey, textSpec } from '@shared/style/textImage';
import type { AspectRatio, Clip, Project } from '@shared/types/project';

/** Mirrors --dc-color-frame and --dc-topbar-height + 2 × --dc-gap in src/renderer/styles/tokens.css. */
const FRAME_COLOR = '#0F0F12';
const CONTROLS_COLOR = '#9C9CA6';
const TOPBAR_HEIGHT = 40;
/** How long the UI gets to save before the window closes anyway. */
const CLOSE_TIMEOUT_MS = 4000;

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
      ? { trafficLightPosition: { x: 14, y: 14 } }
      : { titleBarOverlay: { color: FRAME_COLOR, symbolColor: CONTROLS_COLOR, height: TOPBAR_HEIGHT } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  win.once('ready-to-show', () => win.show());

  // Give the UI a moment to save the project before the window goes away.
  let mayClose = false;
  let asked = false;
  win.on('close', (event) => {
    if (mayClose) return;
    event.preventDefault();
    if (asked) return;
    asked = true;
    const close = (): void => {
      mayClose = true;
      ipcMain.removeListener(IpcChannel.appReadyToClose, onReady);
      if (!win.isDestroyed()) win.close();
    };
    const onReady = (e: Electron.IpcMainEvent): void => {
      if (e.sender === win.webContents) close();
    };
    ipcMain.on(IpcChannel.appReadyToClose, onReady);
    setTimeout(close, CLOSE_TIMEOUT_MS);
    win.webContents.send(IpcChannel.appBeforeClose);
  });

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
  const settings = new SettingsStore(join(userData, 'settings.json'), {
    projectsFolder: join(app.getPath('videos'), 'DeskCut'),
  });
  const ffmpeg = new FfmpegLocator().locate();
  const media = new MediaService({
    ffmpeg,
    cache,
    queue: new JobQueue(1),
    emit: broadcastMediaEvent,
    allowPath: (path) => access.allow(path),
  });
  const watcher = new FolderWatcher((path) => void media.importPaths([path], 'watch'));

  const projects = new ProjectService({
    root: () => settings.get().projectsFolder ?? join(app.getPath('videos'), 'DeskCut'),
    media,
    settings,
  });

  handleMediaProtocol(access);
  // Text clips are drawn by the app (it has the fonts) and saved here as pictures.
  const text = new TextCache(join(cache.root, 'text'));
  const textImage = (clip: Clip, project: Project, aspect: AspectRatio): string | null =>
    text.path(
      textImageKey(
        textSpec(
          clip,
          styleOf(settings.get().brandKit ?? DEFAULT_KIT, project.style),
          project.settings,
          aspect,
        ),
      ),
    );
  const exporter = new ExportService({
    ffmpeg,
    emit: broadcastExportEvent,
    textImage,
    peaksFor: (item) =>
      item.waveformPath && cache.contains(item.waveformPath) ? readPeaks(item.waveformPath) : null,
  });
  registerIpc({ media, settings, watcher, projects, exporter, text });

  // Speech-to-text (whisper.cpp): downloaded on first use into the app data folder.
  const speech = new SpeechService({
    engine: new SpeechEngine({
      root: join(userData, 'speech'),
      fetch: (url, init) => net.fetch(url, init),
      program: process.env['DESKCUT_WHISPER'] ?? null,
    }),
    ffmpeg,
    cache,
    emit: broadcastSpeechEvent,
    isAllowed: (path) => access.isAllowed(path),
  });
  registerSpeechIpc(speech, settings);

  // AI apps (MCP): the bridge the MCP program talks to, the tools it runs, the Connect screen.
  let snapshot: AiSnapshot = { project: null, folder: null, missing: [] };
  const link = new AiLink(broadcastAiEvent);
  const tools = new AiTools({
    ffmpeg: ffmpeg.ffmpeg,
    tempDir: tmpdir(),
    snapshot: () => snapshot,
    // While the in-app chat runs a tool, its lines show in the chat instead of the MCP activity list.
    log: (text) => {
      if (!chat.noteLog(text)) link.log(text);
    },
    propose: (proposal) => {
      broadcastAiEvent({ type: 'proposal', proposal });
      chat.noteProposal(proposal);
    },
    brandKit: () => settings.get().brandKit ?? DEFAULT_KIT,
    globalRecipes: () => settings.get().recipes ?? [],
    saveRecipe: (recipe, scope) => broadcastAiEvent({ type: 'recipe', recipe, scope }),
    setBoard: (board) => broadcastAiEvent({ type: 'board', board }),
    proposeKit: (kit) => broadcastAiEvent({ type: 'kit', kit }),
    textImage,
    speech,
    speechSettings: () => settings.get().speech ?? { model: 'base', language: 'auto' },
  });
  // In-app chat (P10): the creator's own key, encrypted by the OS, and the same tools as MCP.
  const chatKeys = new ChatKeyStore(join(userData, 'chat-key.json'), {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (text) => safeStorage.encryptString(text),
    decrypt: (data) => safeStorage.decryptString(data),
  });
  const chatClients = { anthropic: new AnthropicClient((url, init) => net.fetch(url, init)) };
  const chat = new ChatService({
    keys: chatKeys,
    clients: chatClients,
    tools,
    emit: (event) => broadcastAiEvent({ type: 'chat', event }),
  });
  registerChatIpc({ keys: chatKeys, chat, clients: chatClients });

  const bridgeFile = join(userData, 'bridge.json');
  const bridge = new BridgeServer(
    () => settings.aiKey(),
    async ({ method, params = {} }) => {
      link.seen(typeof params['client'] === 'string' ? params['client'] : null);
      switch (method) {
        case 'hello':
          return { ok: true };
        case 'call_tool':
          return tools.call(
            String(params['name']),
            (params['arguments'] ?? {}) as Record<string, unknown>,
            typeof params['client'] === 'string' ? params['client'] : null,
          );
        case 'read_resource':
          return tools.read(String(params['uri']));
        default:
          throw new Error(`Unknown request: ${method}`);
      }
    },
    bridgeFile,
  );
  registerAiIpc({
    link,
    launch: () => ({
      command: process.execPath,
      script: join(__dirname, 'mcp.js'),
      bridgeFile,
      key: settings.aiKey(),
    }),
    newKey: () => settings.newAiKey(),
    setSnapshot: (next) => (snapshot = next),
  });
  bridge
    .start()
    .then(() => link.start())
    .catch((error: unknown) => {
      console.error('AI bridge could not start', error);
      link.setServing(false);
    });
  applyWatchFolder(watcher, settings.get());

  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
  app.on('before-quit', () => {
    watcher.stop();
    media.cancelAll();
    exporter.cancel();
    speech.cancelAll();
    bridge.stop();
    link.stop();
    chat.reset();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

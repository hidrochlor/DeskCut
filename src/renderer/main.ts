import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';
import '@fontsource/bitter/500.css';
import '@fontsource/bitter/600.css';
import '@fontsource/bitter/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/space-grotesk/700.css';
import './styles/tokens.css';
import './styles/base.css';
import { startShortcuts } from './services/Shortcuts';
import { Tooltips } from './services/Tooltips';
import { Shell } from './shell/Shell';
import { createAppContext } from './state/AppContext';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app element in index.html');

const api = window.deskcut;
const ctx = createAppContext({ debug: import.meta.env.DEV, ...(api ? { api } : {}) });
ctx.media.start();
ctx.playback.start();
ctx.session.start();
ctx.exporter.start();
ctx.ai.start();
ctx.text.follow(ctx.store, ctx.style);
ctx.speech.start();
startShortcuts(ctx);
new Tooltips().start();
new Shell(ctx).mount(root);
void ctx.session.showStartScreen();

// Only inside Electron; the UI also runs in a plain browser for quick design checks.
api?.app
  .getInfo()
  .then((info) => ctx.actions.setAppInfo(info))
  .catch((error: unknown) => console.error('Could not read app info', error));

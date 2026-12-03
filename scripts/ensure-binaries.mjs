// Makes sure Electron and FFmpeg have downloaded their programs.
// Electron and ffmpeg-static download during `npm install` through install scripts. npm 12+
// skips those unless they're listed under "allowScripts" in package.json, and a network hiccup
// can skip them too. This runs before `npm run dev` / `npm start` and fixes it.
//
// On Windows it also fetches FFmpeg 7.1 into vendor/ffmpeg (ffmpeg-static stops at 6.1, which
// can't read the tiled HEIC photos phones take). The download is pinned by checksum.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const require = createRequire(import.meta.url);

function packageDir(name) {
  try {
    return dirname(require.resolve(`${name}/package.json`));
  } catch {
    return null;
  }
}

const checks = [
  {
    name: 'electron',
    ok: (dir) => {
      const pathFile = join(dir, 'path.txt');
      return existsSync(pathFile) && existsSync(join(dir, 'dist', readFileSync(pathFile, 'utf8').trim()));
    },
  },
  {
    name: 'ffmpeg-static',
    ok: () => {
      const binary = require('ffmpeg-static');
      return typeof binary === 'string' && existsSync(binary);
    },
  },
];

let failed = false;
for (const check of checks) {
  const dir = packageDir(check.name);
  if (!dir) {
    console.error(`[setup] ${check.name} is not installed. Run "npm install" first.`);
    failed = true;
    continue;
  }
  if (check.ok(dir)) continue;
  console.log(`[setup] ${check.name}: program not downloaded yet, downloading now…`);
  const result = spawnSync(process.execPath, [join(dir, 'install.js')], { stdio: 'inherit', cwd: dir });
  if (result.status !== 0 || !check.ok(dir)) {
    console.error(
      `[setup] Could not download ${check.name}. Check your internet connection and run "npm run setup".`,
    );
    failed = true;
  }
}
if (!failed && !(await ensureVendorFfmpeg())) failed = true;
process.exit(failed ? 1 : 0);

/** FFmpeg 7.1.1 "essentials" for Windows (gyan.dev, published on GitHub), checked by SHA-256. */
async function ensureVendorFfmpeg() {
  if (process.platform !== 'win32') return true;
  const BUILD = {
    url: 'https://github.com/GyanD/codexffmpeg/releases/download/7.1.1/ffmpeg-7.1.1-essentials_build.zip',
    sha256: '04861d3339c5ebe38b56c19a15cf2c0cc97f5de4fa8910e4d47e5e6404e4a2d4',
    folder: 'ffmpeg-7.1.1-essentials_build',
  };
  const target = join(dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'ffmpeg');
  const wanted = ['bin/ffmpeg.exe', 'bin/ffprobe.exe', 'LICENSE'];
  const name = (file) => file.split('/').pop();
  const stamp = join(target, 'VERSION');
  if (
    existsSync(stamp) &&
    readFileSync(stamp, 'utf8').trim() === BUILD.sha256 &&
    wanted.every((f) => existsSync(join(target, name(f))))
  ) {
    return true;
  }
  console.log('[setup] Downloading FFmpeg 7.1.1 (about 90 MB, once)…');
  try {
    const response = await fetch(BUILD.url);
    if (!response.ok) throw new Error(`download failed (${response.status})`);
    const zip = new Uint8Array(await response.arrayBuffer());
    const sum = createHash('sha256').update(zip).digest('hex');
    if (sum !== BUILD.sha256) throw new Error('the download does not match its checksum');
    const files = unzipSync(zip, { filter: (f) => wanted.some((w) => f.name === `${BUILD.folder}/${w}`) });
    mkdirSync(target, { recursive: true });
    for (const w of wanted) {
      const data = files[`${BUILD.folder}/${w}`];
      if (!data) throw new Error(`${w} is missing from the download`);
      const out = join(target, name(w));
      writeFileSync(`${out}.tmp`, data);
      renameSync(`${out}.tmp`, out);
    }
    writeFileSync(stamp, BUILD.sha256);
    return true;
  } catch (error) {
    console.error(`[setup] Could not get FFmpeg 7.1.1: ${error instanceof Error ? error.message : error}.`);
    console.error(
      '[setup] DeskCut falls back to the older FFmpeg; HEIC photos won’t import until this works.',
    );
    return true;
  }
}

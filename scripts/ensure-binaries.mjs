// Makes sure Electron and FFmpeg have downloaded their programs.
// Both download during `npm install` through install scripts. npm 12+ skips those
// unless they're listed under "allowScripts" in package.json, and a network hiccup
// can skip them too. This runs before `npm run dev` / `npm start` and fixes it.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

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
process.exit(failed ? 1 : 0);

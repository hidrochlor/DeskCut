import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { AiAppTarget } from '@shared/ipc';

/** How an AI app should start DeskCut's MCP program. */
export interface McpLaunch {
  /** The DeskCut program itself, run in its plain Node.js mode. */
  command: string;
  /** The MCP program's script. */
  script: string;
  /** File where the running app writes its local address. */
  bridgeFile: string;
  key: string;
}

export interface McpEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export const SERVER_NAME = 'deskcut';

export function mcpEntry(launch: McpLaunch): McpEntry {
  return {
    command: launch.command,
    args: [launch.script],
    env: { ELECTRON_RUN_AS_NODE: '1', DESKCUT_BRIDGE: launch.bridgeFile, DESKCUT_KEY: launch.key },
  };
}

/** The block to paste into any MCP-capable app's settings. */
export function setupText(launch: McpLaunch): string {
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: mcpEntry(launch) } }, null, 2);
}

/** Known AI apps with a settings file we can add ourselves to. */
interface AppTarget {
  id: string;
  name: string;
  /** Possible settings files, most likely first. */
  configFiles: (appData: string) => string[];
}

const TARGETS: readonly AppTarget[] = [
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    configFiles: (appData) => [
      join(appData, 'Claude', 'claude_desktop_config.json'),
      // The Microsoft Store version keeps its files inside its package folder.
      ...storePackageFolders(appData, 'Claude_').map((p) =>
        join(p, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json'),
      ),
    ],
  },
];

/** %LOCALAPPDATA%\Packages\<prefix>* (Windows only; empty elsewhere). */
function storePackageFolders(appData: string, prefix: string): string[] {
  const packages = join(dirname(appData), 'Local', 'Packages');
  try {
    return readdirSync(packages)
      .filter((n) => n.startsWith(prefix))
      .map((n) => join(packages, n));
  } catch {
    return [];
  }
}

/** The settings file in use: the first whose folder exists, else the usual place. */
function configFile(target: AppTarget, appData: string): string {
  const files = target.configFiles(appData);
  return files.find((f) => existsSync(dirname(f))) ?? files[0]!;
}

function readJson(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw new Error(`${file} isn't a settings file DeskCut understands.`);
  return raw as Record<string, unknown>;
}

function entryIn(config: Record<string, unknown>): McpEntry | undefined {
  const servers = config['mcpServers'];
  if (typeof servers !== 'object' || servers === null) return undefined;
  return (servers as Record<string, McpEntry>)[SERVER_NAME];
}

export function listApps(appData: string, launch: McpLaunch): AiAppTarget[] {
  return TARGETS.map((t) => {
    const file = configFile(t, appData);
    let added: boolean;
    try {
      added = entryIn(readJson(file))?.env?.['DESKCUT_KEY'] === launch.key;
    } catch {
      added = false;
    }
    return { id: t.id, name: t.name, found: existsSync(dirname(file)), added };
  });
}

/**
 * Adds (or updates) DeskCut in an app's MCP settings. Everything else in the file is kept,
 * and the previous file is saved next to it with ".deskcut-backup".
 */
export function addToApp(appData: string, id: string, launch: McpLaunch): void {
  const target = TARGETS.find((t) => t.id === id);
  if (!target) throw new Error('Unknown AI app.');
  const file = configFile(target, appData);
  const config = readJson(file);
  const servers =
    typeof config['mcpServers'] === 'object' && config['mcpServers'] !== null
      ? (config['mcpServers'] as Record<string, unknown>)
      : {};
  const next = { ...config, mcpServers: { ...servers, [SERVER_NAME]: mcpEntry(launch) } };
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file)) copyFileSync(file, `${file}.deskcut-backup`);
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(next, null, 2));
  renameSync(temp, file);
}

/**
 * The contract between the UI (renderer) and the main process.
 *
 * Versioned: add new calls and bump API_VERSION; never change the shape of an existing call.
 */

export const API_VERSION = 1;

export const IpcChannel = {
  appInfo: 'app:info',
} as const;

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
}

export interface DeskCutApi {
  readonly apiVersion: number;
  app: {
    getInfo(): Promise<AppInfo>;
  };
}

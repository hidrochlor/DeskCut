import type { DeskCutApi } from '@shared/ipc';

declare global {
  interface Window {
    /** Present inside the Electron app; absent when the UI runs in a plain browser or tests. */
    deskcut?: DeskCutApi;
  }
}

export {};

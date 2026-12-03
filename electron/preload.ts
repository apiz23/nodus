import { contextBridge } from 'electron';

export interface NodusDesktopBridge {
  readonly isDesktop: true;
  readonly platform: NodeJS.Platform;
}

const desktopBridge: NodusDesktopBridge = Object.freeze({
  isDesktop: true,
  platform: process.platform,
});

contextBridge.exposeInMainWorld('nodusDesktop', desktopBridge);

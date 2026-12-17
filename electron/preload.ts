import { contextBridge, ipcRenderer } from 'electron';

export interface NodusDesktopBridge {
  readonly isDesktop: true;
  readonly platform: NodeJS.Platform;
  hideQuickCapture(): void;
  onQuickCaptureFocus(listener: () => void): () => void;
}

const desktopBridge: NodusDesktopBridge = {
  isDesktop: true,
  platform: process.platform,
  hideQuickCapture(): void {
    ipcRenderer.send('nodus:hide-quick-capture');
  },
  onQuickCaptureFocus(listener: () => void): () => void {
    const handler = (): void => listener();
    ipcRenderer.on('quick-capture:focus', handler);
    return () => {
      ipcRenderer.off('quick-capture:focus', handler);
    };
  },
};

contextBridge.exposeInMainWorld('nodusDesktop', desktopBridge);

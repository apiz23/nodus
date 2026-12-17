import electron, { type BrowserWindow, type BrowserWindowConstructorOptions, type WebContents } from 'electron';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installApplicationMenu, QUICK_CAPTURE_ACCELERATOR } from './menu.js';
import { startDesktopServer, type DesktopServerHandle } from './server.js';

const { app, BrowserWindow: ElectronBrowserWindow, dialog, globalShortcut, ipcMain, nativeTheme, shell } = electron;

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(here, '..');
const preloadPath = join(here, 'preload.cjs');
const winIconPath = join(appRoot, 'build', 'icon.ico');
const pngIconPath = join(appRoot, 'build', 'icon.png');
const iconPath = process.platform === 'win32' && existsSync(winIconPath) ? winIconPath : pngIconPath;

const LIGHT_SURFACE_BG = '#fbfaf7';
const DARK_SURFACE_BG = '#1c1b19';

const PREVIEW_API_PATHS = new Set([
  '/api/html-documents/content',
  '/api/attachments/open',
  '/api/assets/image',
]);

let serverHandle: DesktopServerHandle | null = null;
let appOrigin: string | null = null;
let appUrl: string | null = null;
let mainWindow: BrowserWindow | null = null;
let quickCaptureWindow: BrowserWindow | null = null;
let isShuttingDown = false;

function currentBackgroundColor(): string {
  return nativeTheme.shouldUseDarkColors ? DARK_SURFACE_BG : LIGHT_SURFACE_BG;
}

function isExternalSafeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function isAllowedInAppOrigin(rawUrl: string, expectedOrigin: string): boolean {
  try {
    return new URL(rawUrl).origin === expectedOrigin;
  } catch {
    return false;
  }
}

function isAllowedPreviewPopup(rawUrl: string, expectedOrigin: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'blob:') {
      return parsed.origin === expectedOrigin
        || parsed.pathname === expectedOrigin
        || parsed.pathname.startsWith(`${expectedOrigin}/`);
    }
    return parsed.origin === expectedOrigin && PREVIEW_API_PATHS.has(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Applies navigation, popup, and webview containment to every webContents:
 * the main window, the sandboxed HTML preview popups it opens, and any future
 * child windows. Attaching these only to `createMainWindow` left popup windows
 * unguarded, so a vault HTML document could navigate its preview window to an
 * arbitrary external origin.
 */
function attachWebContentsGuards(contents: WebContents, expectedOrigin: string): void {
  // Never allow <webview> tags inside any renderer.
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  // Keep top-level navigation strictly inside the local Nodus origin.
  contents.on('will-navigate', (event, navigationUrl) => {
    if (isAllowedInAppOrigin(navigationUrl, expectedOrigin)) {
      return;
    }
    event.preventDefault();
    if (isExternalSafeUrl(navigationUrl)) {
      void shell.openExternal(navigationUrl);
    }
  });

  // Handle target="_blank" / window.open securely.
  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedPreviewPopup(url, expectedOrigin)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 980,
          height: 740,
          title: 'Nodus Preview',
          ...(existsSync(iconPath) ? { icon: iconPath } : {}),
          backgroundColor: currentBackgroundColor(),
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
            allowRunningInsecureContent: false,
          },
        },
      };
    }

    if (isExternalSafeUrl(url) && !isAllowedInAppOrigin(url, expectedOrigin)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

// Apply containment guards to the main window, HTML preview popups, and any
// child webContents created later. `appOrigin` is set before the first window
// loads, so every window is covered.
app.on('web-contents-created', (_event, contents) => {
  if (appOrigin !== null) {
    attachWebContentsGuards(contents, appOrigin);
  }
});

async function pickVaultFolder(): Promise<string | null> {
  const owner = ElectronBrowserWindow.getFocusedWindow() ?? mainWindow ?? undefined;
  const dialogOptions = {
    title: 'Select a Nodus vault folder',
    properties: ['openDirectory' as const, 'createDirectory' as const],
  };
  const result = owner
    ? await dialog.showOpenDialog(owner, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0] ?? null;
}

function createMainWindow(targetUrl: string): BrowserWindow {
  const options: BrowserWindowConstructorOptions = {
    width: 1320,
    height: 860,
    minWidth: 820,
    minHeight: 560,
    show: false,
    title: 'Nodus',
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    backgroundColor: currentBackgroundColor(),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: true,
    },
  };

  const win = new ElectronBrowserWindow(options);

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.show();
    }
  });

  // Navigation, popup, and webview containment is applied to every webContents
  // by the app-level `web-contents-created` handler, including preview popups.

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    console.error(`[nodus-desktop] Failed to load ${validatedURL}: ${errorDescription} (${errorCode})`);
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  void win.loadURL(targetUrl);
  return win;
}

async function resolveRuntimeTarget(): Promise<{ url: string; origin: string }> {
  const devUrl = process.env.NODUS_ELECTRON_DEV_URL?.trim();
  if (devUrl) {
    const parsed = new URL(devUrl);
    if (parsed.protocol !== 'http:' || (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost')) {
      throw new Error(`NODUS_ELECTRON_DEV_URL must point to a local loopback origin: ${devUrl}`);
    }
    return { url: parsed.toString(), origin: parsed.origin };
  }

  const configuredVaultValue = process.env.NODUS_VAULT?.trim() || undefined;
  const configuredVaultPath = configuredVaultValue ? resolve(configuredVaultValue) : undefined;
  const defaultVaultPath = join(app.getPath('documents'), 'Nodus');
  const distDir = join(appRoot, 'dist');

  serverHandle = await startDesktopServer({
    distDir,
    defaultVaultPath,
    configuredVaultPath,
    preferencesPath: process.env.NODUS_PREFERENCES_PATH,
    autoSeedStarter: process.env.NODUS_NO_AUTO_SEED !== '1',
    folderPicker: pickVaultFolder,
  });

  return { url: serverHandle.appUrl, origin: serverHandle.origin };
}

async function shutdownBackend(): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;
  if (serverHandle !== null) {
    const handle = serverHandle;
    serverHandle = null;
    await Promise.race([
      handle.stop().catch((error) => {
        console.error('[nodus-desktop] Error during backend shutdown:', error);
      }),
      new Promise<void>((resolveTimeout) => {
        const timer = setTimeout(resolveTimeout, 3_000);
        timer.unref();
      }),
    ]);
  }
}

function destroyQuickCaptureWindow(): void {
  if (quickCaptureWindow !== null && !quickCaptureWindow.isDestroyed()) {
    quickCaptureWindow.destroy();
  }
  quickCaptureWindow = null;
}

function createQuickCaptureWindow(): BrowserWindow | null {
  if (appOrigin === null) return null;
  const options: BrowserWindowConstructorOptions = {
    width: 680,
    height: 220,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Nodus Quick Capture',
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    backgroundColor: currentBackgroundColor(),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  };
  const win = new ElectronBrowserWindow(options);
  quickCaptureWindow = win;
  win.setAlwaysOnTop(true, 'floating');
  if (process.platform === 'darwin') {
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      win.show();
      win.focus();
      win.webContents.send('quick-capture:focus');
    }
  });
  win.on('blur', () => {
    if (!isShuttingDown && !win.isDestroyed()) win.hide();
  });
  win.on('closed', () => {
    if (quickCaptureWindow === win) quickCaptureWindow = null;
  });

  void win.loadURL(`${appOrigin}/capture`);
  return win;
}

function showQuickCapture(): void {
  if (appOrigin === null || isShuttingDown) return;
  if (quickCaptureWindow !== null && !quickCaptureWindow.isDestroyed()) {
    const win = quickCaptureWindow;
    if (win.isVisible() && win.isFocused()) {
      win.hide();
      return;
    }
    if (!win.isVisible()) win.show();
    win.focus();
    win.webContents.send('quick-capture:focus');
    return;
  }
  createQuickCaptureWindow();
}

function hideQuickCapture(): void {
  if (quickCaptureWindow !== null && !quickCaptureWindow.isDestroyed()) {
    quickCaptureWindow.hide();
  }
}

function handleProcessSignal(): void {
  for (const win of ElectronBrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.destroy();
  }
  void shutdownBackend().finally(() => {
    app.exit(0);
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.nodus.desktop');
  }
  app.setName('Nodus');

  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else if (appUrl && appOrigin) {
      mainWindow = createMainWindow(appUrl);
    }
  });

  app.on('before-quit', (event) => {
    if (serverHandle !== null && !isShuttingDown) {
      event.preventDefault();
      void shutdownBackend().finally(() => {
        app.quit();
      });
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (ElectronBrowserWindow.getAllWindows().length === 0 && appUrl && appOrigin) {
      mainWindow = createMainWindow(appUrl);
    }
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  ipcMain.on('nodus:hide-quick-capture', () => {
    hideQuickCapture();
  });

  process.once('SIGINT', handleProcessSignal);
  process.once('SIGTERM', handleProcessSignal);

  void app
    .whenReady()
    .then(async () => {
      if (process.platform === 'darwin' && existsSync(iconPath)) {
        app.dock?.setIcon(iconPath);
      }

      const target = await resolveRuntimeTarget();
      appUrl = target.url;
      appOrigin = target.origin;

      installApplicationMenu({
        onNewWindow: () => {
          if (appUrl && appOrigin) {
            createMainWindow(appUrl);
          }
        },
        getFocusedWindow: () => ElectronBrowserWindow.getFocusedWindow() ?? mainWindow,
        onQuickCapture: () => showQuickCapture(),
      });

      const captureShortcutRegistered = globalShortcut.register(QUICK_CAPTURE_ACCELERATOR, () => {
        showQuickCapture();
      });
      if (!captureShortcutRegistered) {
        console.warn(
          `[nodus-desktop] Global quick-capture shortcut ${QUICK_CAPTURE_ACCELERATOR} is taken by another app; use the File ▸ Quick Capture menu instead.`,
        );
      }

      mainWindow = createMainWindow(appUrl);

      if (process.env.NODUS_DESKTOP_LOG_READY === '1') {
        process.stdout.write(`NODUS_DESKTOP_READY ${appUrl}\n`);
      }
    })
    .catch(async (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[nodus-desktop] Startup failed:', error);
      await shutdownBackend();
      dialog.showErrorBox('Nodus failed to start', message);
      app.exit(1);
    });
}

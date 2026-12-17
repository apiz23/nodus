export interface NodusDesktopBridge {
  readonly isDesktop: true;
  readonly platform: string;
  /** Hide the frameless quick-capture window without destroying it. */
  hideQuickCapture?(): void;
  /** Subscribe to "the capture window was raised by the global shortcut". */
  onQuickCaptureFocus?(listener: () => void): () => void;
}

declare global {
  interface Window {
    readonly nodusDesktop?: NodusDesktopBridge;
  }
}

export const DESKTOP_SPLASH_SEEN_KEY = 'nodus.desktop.splashSeen';

/** True only when running inside the Nodus Electron desktop shell. */
export function isDesktopApp(): boolean {
  return typeof window !== 'undefined' && window.nodusDesktop?.isDesktop === true;
}

/**
 * Desktop shows the branded LogoSplash on first launch and opens straight into
 * the workspace on subsequent launches. Web always keeps its existing behavior.
 */
export function shouldShowStartupSplash(desktop = isDesktopApp()): boolean {
  if (!desktop) return true;
  try {
    return window.localStorage.getItem(DESKTOP_SPLASH_SEEN_KEY) !== '1';
  } catch {
    return true;
  }
}

export function markDesktopSplashSeen(desktop = isDesktopApp()): void {
  if (!desktop) return;
  try {
    window.localStorage.setItem(DESKTOP_SPLASH_SEEN_KEY, '1');
  } catch {
    // Ignore storage quota / disabled storage errors.
  }
}

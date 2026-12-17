import { lazy, StrictMode, Suspense, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TooltipProvider } from '@/components/ui/tooltip';
import { isDesktopApp, markDesktopSplashSeen, shouldShowStartupSplash } from './desktop';
import { ErrorBoundary } from './ErrorBoundary';
import { LogoSplash } from './LogoSplash';
import './index.css';

const App = lazy(() => import('./App'));
const LandingPage = lazy(() => import('./LandingPage'));
const QuickCapture = lazy(() => import('./QuickCaptureWindow').then((module) => ({ default: module.QuickCapture })));

const DESKTOP_SPLASH_HOLD_MS = 500;

function StartupSplashOverlay({ desktop }: { desktop: boolean }) {
  const [visible, setVisible] = useState(() => shouldShowStartupSplash(desktop));
  if (!visible) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[100]" aria-hidden="true">
      <LogoSplash
        holdMs={desktop ? DESKTOP_SPLASH_HOLD_MS : 2000}
        onDone={() => {
          markDesktopSplashSeen(desktop);
          setVisible(false);
        }}
      />
    </div>
  );
}

const root = document.getElementById('root');
if (root === null) throw new Error('Nodus UI root element was not found');

const desktop = isDesktopApp();
const path = window.location.pathname.replace(/\/+$/, '') || '/';
const isCapture = path === '/capture';
const isWorkspace = !isCapture && (desktop || path === '/app' || path === '/today');

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <TooltipProvider>
        <Suspense fallback={<div className="min-h-screen bg-background px-4 py-6 text-sm text-muted-foreground" role="status">Loading Nodus…</div>}>
          {isCapture ? <QuickCapture /> : isWorkspace ? <App /> : <LandingPage />}
        </Suspense>
        {isCapture ? null : <StartupSplashOverlay desktop={desktop} />}
      </TooltipProvider>
    </ErrorBoundary>
  </StrictMode>,
);

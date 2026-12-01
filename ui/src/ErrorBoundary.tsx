import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';

interface ErrorBoundaryProps {
  children: ReactNode;
  variant?: 'page' | 'panel';
  resetKey?: string | number | null;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error !== null && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error is captured in state for user recovery UI.
  }

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;

    const containerClass = this.props.variant === 'panel'
      ? 'flex min-h-0 flex-1 items-center justify-center bg-background p-6 text-foreground'
      : 'flex min-h-screen items-center justify-center bg-background p-6 text-foreground';

    return (
      <div className={containerClass} role="alert">
        <div className="w-full max-w-md space-y-4 rounded-lg border bg-card p-6 text-card-foreground shadow-sm">
          <div className="space-y-1">
            <h1 className="text-base font-semibold">Something went wrong</h1>
            <p className="text-sm text-muted-foreground">
              Nodus encountered an unexpected error. Your vault files on disk were not modified.
            </p>
          </div>
          {error.message && (
            <p className="rounded-md bg-muted px-3 py-2 font-mono text-xs text-muted-foreground break-words">
              {error.message}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="button" onClick={() => window.location.reload()}>
              Reload Nodus
            </Button>
            <Button type="button" variant="outline" onClick={() => this.setState({ error: null })}>
              Try again
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

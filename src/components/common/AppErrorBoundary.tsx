import React from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  scopeLabel?: string;
  onReset?: () => void;
  resetLabel?: string;
  fullScreen?: boolean;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Catches unexpected runtime/render errors in child views so a single
 * malformed record or transient view error never blanks out the portal.
 */
export class AppErrorBoundary extends React.Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: ''
  };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const message =
      error instanceof Error && error.message
        ? error.message
        : 'An unexpected rendering issue occurred.';
    return {
      hasError: true,
      errorMessage: message
    };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error(`[AppErrorBoundary:${this.props.scopeLabel || 'app'}] Caught error:`, error, info.componentStack);
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleResetNavigation = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
    if (this.props.onReset) {
      this.props.onReset();
    } else if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const containerClass = this.props.fullScreen
      ? 'min-h-screen bg-[#F4F8F5] flex items-center justify-center p-6'
      : 'bg-white border border-red-200 rounded-2xl p-8 text-center shadow-xs my-4';

    return (
      <div className={containerClass} role="alert">
        <div className="max-w-md mx-auto space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mx-auto border border-red-100">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-[#14382C]">
              Unable to render {this.props.scopeLabel || 'this view'}
            </h2>
            <p className="text-xs text-[#527568] leading-relaxed">
              A temporary display error was safely intercepted so your session stays active.
            </p>
            {this.state.errorMessage && (
              <p className="text-[11px] font-mono text-red-700 bg-red-50/80 border border-red-100 rounded-lg px-3 py-2 break-words">
                {this.state.errorMessage}
              </p>
            )}
          </div>
          <div className="flex items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#1B8B67] text-white hover:bg-[#167557] transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry View</span>
            </button>
            <button
              type="button"
              onClick={this.handleResetNavigation}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-[#D9E6DE] bg-white text-[#14382C] hover:bg-[#F4F8F6] transition-colors cursor-pointer"
            >
              <Home className="w-3.5 h-3.5" />
              <span>{this.props.resetLabel || 'Back to Dashboard'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}

import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred while running the app.',
    };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div
          dir="ltr"
          className="min-h-screen bg-[#F6F8F4] flex items-center justify-center p-6"
        >
          <div className="max-w-md w-full bg-white border border-[#DCE3D7] rounded-3xl p-6 text-center shadow-sm">
            <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-[#FEF2F2] text-[#B91C1C] flex items-center justify-center">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-bold text-[#142017] mb-2">
              Something went wrong
            </h1>
            <p className="text-sm text-[#4A594E] mb-6 leading-relaxed">
              Please reload the page to continue. If the issue persists, try signing in again.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#157A3D] text-white font-semibold flex items-center justify-center gap-2 hover:bg-[#106130] transition-colors"
            >
              <RotateCcw className="w-5 h-5" />
              <span>Reload App</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

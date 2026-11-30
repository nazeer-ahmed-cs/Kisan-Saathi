import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { pickLang, readStoredLanguage } from '../lib/i18n';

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
      message: error?.message || '',
    };
  }

  override render() {
    if (this.state.hasError) {
      const lang = readStoredLanguage();
      const isRtl = lang !== 'en';
      return (
        <div
          dir={isRtl ? 'rtl' : 'ltr'}
          className="min-h-screen bg-[#F6F8F4] flex items-center justify-center p-6"
        >
          <div className="max-w-md w-full bg-white border border-[#DCE3D7] rounded-3xl p-6 text-center shadow-sm">
            <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-[#FEF2F2] text-[#B91C1C] flex items-center justify-center">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-bold text-[#142017] mb-2">
              {pickLang(lang, 'کچھ غلط ہو گیا', 'Something went wrong')}
            </h1>
            {lang !== 'en' && (
              <p className="text-sm text-[#4A594E] mb-2 leading-relaxed">
                جاری رکھنے کے لیے براہ کرم صفحہ دوبارہ لوڈ کریں۔
              </p>
            )}
            {lang !== 'ur' && (
              <p dir="ltr" className="text-xs text-[#6E7D72] mb-6 leading-relaxed">
                Please reload the page to continue. If the issue persists, sign in again.
              </p>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[52px] px-5 py-3 rounded-2xl bg-[#157A3D] text-white font-bold flex items-center justify-center gap-2 hover:bg-[#106130] transition-colors mt-4"
            >
              <RotateCcw className="w-5 h-5" />
              <span>{pickLang(lang, 'دوبارہ لوڈ کریں', 'Reload App')}</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
